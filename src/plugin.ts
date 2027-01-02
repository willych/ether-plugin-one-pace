// One Pace catalogue for Ether.
//
// A content plugin with one pull-synced library: the One Pace show, its arcs
// as seasons (arc 0 is Specials), and their episodes. Metadata comes from the
// OnePacerr API (https://onepacerr.com/api/v1/docs). Episodes play from
// releases the owner's own indexers find (Usenet or torrents), through
// Ether's usual pipeline; the plugin ships no torrent hashes or links.
//
// The plugin's only outbound requests go to onepacerr.com. New arcs and
// episodes reach the library from its API on the catalogue schedule.
//
// Bundle torrents hold a whole arc, so each episode needs its file name. The
// API gives each file's CRC32 (which One Pace puts in its file names) and its
// torrent's name, but not the file's name. A file list shipped with the
// plugin (data/filelists.json, keyed by torrent name) names the files of
// torrents known at release; for anything else, Ether's `release_files`
// query lists the release and the file is matched on the API's CRC32.
//
// Each poster set's file list also ships with the plugin (data/posters.json).
// Both are refreshed before a release with scripts/update-data.mjs.

import BUNDLED_FILES from "../data/filelists.json" with { type: "json" };
import BUNDLED_POSTERS from "../data/posters.json" with { type: "json" };

declare const ether: any;

type BundledFiles = { at?: string; files: Record<string, string[][]> };
type BundledPosters = { at?: string; posters: Partial<Record<string, Array<{ name: string; sha?: string }>>> };
let bundledFiles = BUNDLED_FILES as unknown as BundledFiles;
let bundledPosters = BUNDLED_POSTERS as unknown as BundledPosters;

/** For tests: replaces the bundled lists. */
export function setBundledData(files: BundledFiles, posters: BundledPosters): void {
  bundledFiles = files;
  bundledPosters = posters;
}

type Req = { method?: string; path: string; body?: unknown; settings?: Record<string, unknown> };
type Res = { status: number; body: unknown; headers?: Record<string, string> };

const API = "https://onepacerr.com/api/v1";
// Poster sets from OnePacerr (https://github.com/eltharynd/OnePacerr/tree/main/posters):
// posters/<set>/poster.png for the show and SeasonNN.png (or .jpg) per arc,
// numbered like the API's arcs.
const POSTER_SETS = ["official", "piratezekk", "mizzoufan523"] as const;
type PosterSet = (typeof POSTER_SETS)[number];
const DEFAULT_POSTER_SET: PosterSet = "piratezekk";
// Ether only takes artwork as TMDB paths or public http(s) links, which Ether
// fetches itself, so the images can't ship inside the plugin. Posters link
// straight to copies of OnePacerr's poster sets (MIT) kept on this plugin's
// own `posters` branch on GitHub (raw.githubusercontent.com), so a poster
// renamed or removed upstream doesn't break a link. The plugin itself never
// contacts GitHub.
// `v` is the file's Git blob id, so a poster changed on GitHub gets a new
// link (GitHub ignores the query).
//
// `g` is the link generation. Plex apps cache posters by URL, including ones
// that failed to load, and Ether's Plex poster URL with overlays or a poster
// source on is derived from this link. Bumping it gives every poster a new
// Plex URL, so apps fetch it again instead of showing a cached blank. 2: posters
// were blank in Plex grids with Ether 0.3.21 and earlier.
const POSTER_GENERATION = 2;
const POSTER_PATH = (set: PosterSet, name: string) => `raw.githubusercontent.com/willych/ether-plugin-one-pace/posters/${set}/${encodeURIComponent(name)}`;
const posterVersion = (sha?: string) => (sha && /^[0-9a-f]{7,40}$/.test(sha) ? `v=${sha.slice(0, 12)}&` : "");
const POSTER_FILE = (set: PosterSet, name: string, sha?: string) => `https://${POSTER_PATH(set, name)}?${posterVersion(sha)}g=${POSTER_GENERATION}`;

// mizzoufan523 has no show poster; the official one stands in.
function fallbackShowPoster(): string {
  const f = (bundledPosters?.posters?.official || []).find((x) => /^poster\./i.test(x.name));
  return POSTER_FILE("official", f?.name || "poster.png", f?.sha);
}
const UA = "ether-plugin-one-pace/1.0 (+https://github.com/eltharynd/one-pace-api)";

const KIND = "onepace";
const SHOW_ID = "one-pace";
const VARIANTS = ["standard", "extended", "alternate"] as const;
type Variant = (typeof VARIANTS)[number];

// Every outbound request (metadata, Usenet searches, release file lists) is
// made at most once a day. The one
// exception: while the plugin has no data at all from a URL, a failed
// request may be retried after an hour, so a first sync that hits an outage
// does not leave the library empty for a day.
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RETRY_MS = 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// The settings of the request being handled, for code that has no request.
let currentSettings: Record<string, unknown> | undefined;

/**
 * When the catalogue (metadata from onepacerr.com) is fetched again: "Update
 * catalogue" every 12 hours, daily or weekly, at "Update time" (an hour in
 * UTC, or any time; plugins run on a UTC clock). Returns the earliest time after a fetch at `at`
 * when the next one is due. With a set hour, the next fetch is the first slot
 * (that hour, and for 12 hours also 12 hours later) at least half a period on
 * (12 hours for weekly), so changing the hour never brings on two fetches
 * within half a period.
 */
function nextCatalogueUpdate(at: number): number {
  const s = currentSettings || {};
  const mode = text(s.updateEvery);
  // Hourly or faster, changes are found by asking OnePacerr (quickCheckEvery);
  // the whole set is still read again once a week, in case that answer is wrong.
  if (quickCheckEvery()) return at + 7 * DAY_MS;
  const every = mode === "weekly" ? 7 * DAY_MS : mode === "12h" ? 12 * HOUR_MS : DAY_MS;
  const h = text(s.updateHour);
  if (!/^\d{1,2}$/.test(h) || Number(h) > 23) return at + every;
  const hour = Number(h);
  const slots = mode === "12h" ? [hour % 12, (hour % 12) + 12] : [hour];
  const earliest = at + every - Math.min(12 * HOUR_MS, every / 2);
  const day0 = Math.floor(earliest / DAY_MS) * DAY_MS;
  for (let day = 0; day < 10; day++) {
    for (const slot of slots) {
      const t = day0 + day * DAY_MS + slot * HOUR_MS;
      if (t > earliest) return t;
    }
  }
  return at + every;
}

/** Whether catalogue data fetched at `at` is still current. */
function catalogueFresh(at: number): boolean {
  return Date.now() < nextCatalogueUpdate(at);
}

const STATUS: Record<string, string> = { complete: "Complete", tbr: "To be redone", wip: "In progress" };
const VARIANT_LABEL: Record<Variant, string> = { standard: "Standard", extended: "Extended cut", alternate: "Alternate" };

// ---------- API shapes ----------

type ApiFile = {
  CRC32?: string;
  CRC32_inFileName?: string;
  hash?: string;
  magnetURI?: string;
  duration?: number;
  partOfBundle?: boolean;
  outdated?: boolean;
};
type ApiEpisode = {
  arc: number;
  episode: number;
  title?: string;
  description?: string;
  mangaChapters?: string;
  animeEpisodes?: string;
  released?: string;
  files?: Partial<Record<Variant, ApiFile>> & { archived?: ApiFile[] };
};
type ApiArc = {
  arc: number;
  saga?: string;
  title?: string;
  description?: string;
  status?: string;
  mangaChapters?: string;
  animeEpisodes?: string;
  paceMinutes?: number;
  animeMinutes?: number;
  savedPercentage?: number;
  audioLanguages?: string[];
  subLanguages?: string[];
  resolution?: string;
  episodes?: ApiEpisode[];
};
type ApiMetadata = {
  lastUpdate?: string;
  title?: string;
  description?: string;
  genre?: string[];
  mpaa?: string;
  arcs?: ApiArc[];
};
/** A file inside a torrent: its basename and, when known, its CRC32. */
type NamedFile = { name: string; crc?: string };

// ---------- Stored shapes (KV) ----------

type StoredFile = {
  variant: Variant;
  crc32: string;
  // The name of the torrent One Pace released the file in, and its info hash
  // from the API: used only to recognise that torrent among the owner's
  // indexer results, never to play it.
  release?: string;
  infoHash?: string;
  bundle: boolean;
  durationSec?: number;
  file?: string;
};
type StoredEpisode = {
  episode: number;
  title: string;
  summary: string;
  mangaChapters: string;
  animeEpisodes: string;
  released?: number;
  files: StoredFile[];
};
type StoredArc = {
  arc: number;
  saga: string;
  title: string;
  summary: string;
  status: string;
  mangaChapters: string;
  animeEpisodes: string;
  resolution: string;
  audioLanguages: string[];
  subtitleLanguages: string[];
  episodeCount: number;
  released?: number;
};
type StoredShow = {
  format?: number;
  lastUpdate: string;
  checkedAt: number;
  title: string;
  summary: string;
  genres: string[];
  contentRating: string;
  arcs: StoredArc[];
};

// ---------- small helpers ----------

const ok = (body: unknown): Res => ({ status: 200, body });
const fail = (status: number, code: string, message: string): Res => ({ status, body: { error: { code, message } } });

function bodyOf(req: Req): any {
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body || "{}");
    } catch {
      return {};
    }
  }
  return req.body || {};
}

function settings(req: Req): Record<string, unknown> {
  if (req.settings && typeof req.settings === "object") return req.settings;
  try {
    return ether.settings.get() || {};
  } catch {
    return {};
  }
}

function kvGet<T>(key: string): T | undefined {
  try {
    const raw = ether.kv.get(key);
    if (raw === null || raw === undefined || raw === "") return undefined;
    return (typeof raw === "string" ? JSON.parse(raw) : raw) as T;
  } catch {
    return undefined;
  }
}

function kvPut(key: string, value: unknown): void {
  ether.kv.put(key, JSON.stringify(value));
}

type HttpResult = { status: number; body: string };

/**
 * One GET. Throws when Ether's host refuses or cannot make the request (no
 * network grant yet, a call made while Ether checks the plugin on install,
 * DNS or connection failure); returns the status otherwise.
 */
function httpGet(url: string, accept: string): HttpResult {
  const res = ether.http.fetch({ url, headers: { "User-Agent": UA, Accept: accept } });
  if (!res || typeof res.status !== "number") throw new Error(`${url}: no response`);
  return { status: res.status, body: typeof res.body === "string" ? res.body : JSON.stringify(res.body ?? "") };
}

function fetchText(url: string, accept: string): string {
  const res = httpGet(url, accept);
  if (res.status < 200 || res.status >= 300) throw new Error(`${url} returned HTTP ${res.status}`);
  return res.body;
}

function fetchJSON<T>(url: string): T {
  return JSON.parse(fetchText(url, "application/json")) as T;
}

/** Raised instead of fetching when a URL was already requested today. */
class Skipped extends Error {}

// "net2:" replaces 1.2.x's "net:" marks, which also counted calls Ether
// refused during install and so held back the first real fetch.
const GATE_PREFIX = "net2:";

/** Whether a once-a-day request may go out now. `haveData`: a previous answer is stored. */
function dailyAllowed(key: string, haveData: boolean): boolean {
  const last = kvGet<{ at: number; ok: boolean }>(GATE_PREFIX + key);
  if (!last) return true;
  const wait = last.ok || haveData ? DAY_MS : FIRST_RETRY_MS;
  return Date.now() - last.at >= wait;
}

function dailyRecord(key: string, ok: boolean): void {
  kvPut(GATE_PREFIX + key, { at: Date.now(), ok });
}

/**
 * For work that is not one HTTP request (a Usenet search, a release file
 * list): checks the gate and records the attempt up front.
 */
function dailyGate(key: string, haveData: boolean): boolean {
  if (!dailyAllowed(key, haveData)) return false;
  dailyRecord(key, false);
  return true;
}

function dailyDone(key: string): void {
  dailyRecord(key, true);
}

/** fetchJSON, at most once a day per URL. */
function fetchDaily<T>(url: string, haveData: boolean): T {
  const body = fetchTextDaily(url, haveData, "application/json");
  try {
    return JSON.parse(body) as T;
  } catch (e) {
    // An answer that isn't JSON counts as a failed answer.
    dailyRecord(etagOf(url), false);
    throw e;
  }
}

/**
 * fetchText, at most once a day per URL. Successes are limited by the
 * caller's stored copy and its timestamp: every caller reuses data younger
 * than a day before asking. Only a failed answer (an HTTP error) is marked
 * here, so a failing server is not asked again for a day (an hour while no
 * data is stored). Nothing is marked when Ether's host refuses or cannot make
 * the call, or when the call is cut off before its data is stored (Ether
 * restarts a plugin when it is installed, enabled or its settings change);
 * the next sync then simply fetches again.
 */
function fetchTextDaily(url: string, haveData: boolean, accept = "text/plain"): string {
  const key = etagOf(url);
  if (!dailyAllowed(key, haveData)) throw new Skipped(`${url} failed earlier today`);
  const res = httpGet(url, accept);
  if (res.status < 200 || res.status >= 300) {
    dailyRecord(key, false);
    throw new Error(`${url} returned HTTP ${res.status}`);
  }
  return res.body;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);

function unixDate(iso: unknown): number | undefined {
  const s = text(iso);
  if (!s) return undefined;
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

function yearOf(unix?: number): number | undefined {
  return unix === undefined ? undefined : new Date(unix * 1000).getUTCFullYear();
}

// FNV-1a over the item JSON, so unchanged items keep their etag.
function etagOf(value: unknown): string {
  const s = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function hashOfMagnet(magnet: string): string {
  const m = /btih:([0-9a-fA-F]{40})/.exec(magnet);
  return m ? m[1].toLowerCase() : "";
}

/** A torrent's name, from the magnet the API lists it with. */
function releaseName(magnet: string): string {
  const m = /[?&]dn=([^&]*)/.exec(magnet);
  if (!m) return "";
  try {
    return decodeURIComponent(m[1].replace(/\+/g, " ")).trim();
  } catch {
    return "";
  }
}

function basename(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

// The CRC32 One Pace prints in the file name, as "[ABCD1234]".
function crcInName(name: string, crc: string): boolean {
  return !!crc && name.toUpperCase().includes(`[${crc.toUpperCase()}]`);
}

// ---------- catalogue loading ----------

/**
 * Torrent name -> the files inside it, from the list shipped with the
 * plugin. Torrents it doesn't know fall back to release_files at play time.
 */
function loadFileNames(): Record<string, NamedFile[]> {
  const files: Record<string, NamedFile[]> = {};
  for (const [name, list] of Object.entries(bundledFiles?.files || {})) {
    if (!name) continue;
    files[name] = list.filter((f) => f[0]).map(([file, crc]) => (crc ? { name: file, crc: crc.toUpperCase() } : { name: file }));
  }
  return files;
}

type PosterMap = { show?: string; arcs: Record<string, string> };

function posterSet(req: Req): PosterSet | "none" {
  const s = settings(req);
  const v = text(s.posterSet);
  if (v === "none") return "none";
  if ((POSTER_SETS as readonly string[]).includes(v)) return v as PosterSet;
  // 1.x setting: "Arc posters" turned off.
  if (s.posters === false) return "none";
  return DEFAULT_POSTER_SET;
}

/** Adds one poster file to a set's map: poster.* is the show, SeasonNN.* an arc. */
function addPosterFile(map: PosterMap, set: PosterSet, name: string, sha?: string): void {
  if (/^poster\.(png|jpe?g|webp)$/i.test(name)) map.show = POSTER_FILE(set, name, sha);
  const m = /^Season(\d+)\.(png|jpe?g|webp)$/i.exec(name);
  if (m) map.arcs[String(Number(m[1]))] = POSTER_FILE(set, name, sha);
}

/** A poster set's show and per-arc poster URLs, from the list shipped with the plugin. */
function loadPosters(set: PosterSet): PosterMap {
  const map: PosterMap = { arcs: {} };
  for (const f of bundledPosters?.posters?.[set] || []) addPosterFile(map, set, f.name, f.sha);
  return map;
}

function storeFile(variant: Variant, f: ApiFile | undefined, names: Record<string, NamedFile[]>): StoredFile | undefined {
  if (!f || f.outdated) return undefined;
  const magnet = text(f.magnetURI);
  const infoHash = (text(f.hash) || hashOfMagnet(magnet)).toLowerCase();
  const release = releaseName(magnet);
  const crc32 = (text(f.CRC32_inFileName) || text(f.CRC32)).toUpperCase();
  // A file is listed when it can be recognised in the owner's indexer
  // results: by its torrent, or by the CRC32 in its file name.
  if (!/^[0-9a-f]{40}$/.test(infoHash) && !release && !crc32) return undefined;
  const out: StoredFile = { variant, crc32, bundle: !!f.partOfBundle };
  if (release) out.release = release;
  if (/^[0-9a-f]{40}$/.test(infoHash)) out.infoHash = infoHash;
  if (typeof f.duration === "number" && f.duration > 0) out.durationSec = Math.round(f.duration);
  const crcs = [crc32, text(f.CRC32).toUpperCase()].filter(Boolean);
  const file = (names[release] || []).find((n) => crcs.some((c) => n.crc === c || crcInName(n.name, c)));
  if (file) out.file = file.name;
  return out;
}

/** Fetches the whole set from the API and stores the show, then one KV entry per arc. */
function refresh(previous: StoredShow | undefined): StoredShow {
  const meta = fetchDaily<ApiMetadata>(`${API}/metadata`, !!previous);
  const names = loadFileNames();
  const arcs: StoredArc[] = [];
  for (const a of (meta.arcs || []).slice().sort((x, y) => x.arc - y.arc)) {
    if (typeof a.arc !== "number") continue;
    const episodes: StoredEpisode[] = [];
    for (const e of (a.episodes || []).slice().sort((x, y) => x.episode - y.episode)) {
      if (typeof e.episode !== "number") continue;
      const files: StoredFile[] = [];
      for (const v of VARIANTS) {
        const f = storeFile(v, e.files?.[v], names);
        if (f) files.push(f);
      }
      episodes.push({
        episode: e.episode,
        title: text(e.title) || `Episode ${e.episode}`,
        summary: text(e.description),
        mangaChapters: text(e.mangaChapters),
        animeEpisodes: text(e.animeEpisodes).replace(/\s*\n\s*/g, " "),
        released: unixDate(e.released),
        files,
      });
    }
    const dates = episodes.map((e) => e.released).filter((d): d is number => d !== undefined);
    arcs.push({
      arc: a.arc,
      saga: text(a.saga),
      title: text(a.title) || (a.arc === 0 ? "Specials" : `Arc ${a.arc}`),
      summary: text(a.description),
      status: STATUS[text(a.status)] || text(a.status),
      mangaChapters: text(a.mangaChapters),
      animeEpisodes: text(a.animeEpisodes),
      resolution: text(a.resolution),
      audioLanguages: strings(a.audioLanguages),
      subtitleLanguages: strings(a.subLanguages),
      episodeCount: episodes.length,
      released: dates.length ? Math.min(...dates) : undefined,
    });
    kvPut(`arc:${a.arc}`, episodes);
  }
  // Drop arcs the API no longer lists.
  for (const old of previous?.arcs || []) {
    if (!arcs.some((a) => a.arc === old.arc)) {
      try {
        ether.kv.delete(`arc:${old.arc}`);
      } catch {
        /* already gone */
      }
    }
  }
  const show: StoredShow = {
    format: STORE_FORMAT,
    lastUpdate: text(meta.lastUpdate),
    checkedAt: Date.now(),
    title: text(meta.title) || "One Pace",
    summary: text(meta.description),
    genres: strings(meta.genre),
    contentRating: text(meta.mpaa),
    arcs,
  };
  kvPut("show", show);
  dropOldLists();
  return show;
}

/** Removes what 1.4 and earlier stored from GitHub and jsDelivr. */
function dropOldLists(): void {
  const keys = ["filelist:magnetURIs", "filelist:onigashima", "filelist:shaved"];
  for (const set of POSTER_SETS) keys.push(`posters:${set}`, `posters2:${set}`, `posters3:${set}`, `posterfolder:${set}`);
  for (const k of keys) {
    try {
      if (ether.kv.get(k) !== null && ether.kv.get(k) !== undefined) ether.kv.delete(k);
    } catch {
      /* already gone */
    }
  }
}

// "Update catalogue" every 15 minutes, 30 minutes or hour:
// Ether's 15-minute syncs ask OnePacerr for the time of its last change (GET
// /metadata/update, a timestamp of a few bytes) at most this often, and read
// the whole set again only when it changed. OnePacerr itself looks for new
// releases every 15 minutes, so new episodes reach the library about as soon
// as it has them. Every 12 hours, daily and weekly read the whole set on that
// schedule instead.
const QUICK_UPDATES: Record<string, number> = { "15m": 15 * 60 * 1000, "30m": 30 * 60 * 1000, "60m": 60 * 60 * 1000 };
const DEFAULT_UPDATE_EVERY = "daily";
// Syncs don't land exactly on the minute; a check this close to due goes ahead.
const UPDATE_CHECK_SLACK_MS = 2 * 60 * 1000;

/** How often to ask OnePacerr for its last change, or 0 when "Update catalogue" is 12 hours or longer. */
function quickCheckEvery(): number {
  const v = text((currentSettings || {}).updateEvery) || DEFAULT_UPDATE_EVERY;
  return QUICK_UPDATES[v] || 0;
}

/** Whether OnePacerr changed since `stored` was fetched, asked at most every "Update catalogue". */
function apiChanged(stored: StoredShow): boolean {
  const every = quickCheckEvery();
  if (!every) return false;
  const last = kvGet<{ at: number; value: string }>("updatecheck");
  if (last && Date.now() - last.at < every - UPDATE_CHECK_SLACK_MS) return false;
  let res: HttpResult;
  try {
    res = httpGet(`${API}/metadata/update`, "text/plain");
  } catch {
    return false; // refused or cut off: the next sync asks again
  }
  const value = res.status >= 200 && res.status < 300 ? text(res.body).replace(/^"|"$/g, "") : "";
  kvPut("updatecheck", { at: Date.now(), value: value || last?.value || "" });
  return !!value && value !== stored.lastUpdate;
}

// 2 (1.0.3): files carry their torrent's name. A catalogue stored by an
// earlier version is read again once, whatever the schedule.
const STORE_FORMAT = 2;

function loadShow(): StoredShow {
  const stored = kvGet<StoredShow>("show");
  if (stored && (stored.format || 1) < STORE_FORMAT) {
    try {
      ether.kv.delete(GATE_PREFIX + etagOf(`${API}/metadata`));
    } catch {
      /* nothing recorded */
    }
  } else if (stored && catalogueFresh(stored.checkedAt) && !apiChanged(stored)) return stored;
  try {
    return refresh(stored);
  } catch (e) {
    if (stored) {
      if (!(e instanceof Skipped)) ether.log("One Pace: refresh failed, keeping stored data: " + String((e as Error).message || e));
      return stored;
    }
    throw e;
  }
}

function loadEpisodes(arc: number): StoredEpisode[] {
  let episodes = kvGet<StoredEpisode[]>(`arc:${arc}`);
  if (!episodes) {
    const show = loadShow();
    if (!show.arcs.some((a) => a.arc === arc)) return [];
    episodes = kvGet<StoredEpisode[]>(`arc:${arc}`) || [];
  }
  return episodes;
}

// ---------- items ----------

const arcId = (arc: number) => `arc-${arc}`;
const episodeId = (arc: number, ep: number) => `ep-${arc}-${ep}`;

/**
 * Bump when published items change in a way Ether must pick up for items it
 * already stores. Ether's sync re-stores only items whose etag changed, and
 * the version is part of every etag, so a bump re-sends the whole library on
 * the next sync after an update.
 * 2: arc posters from the poster preview pages (1.2.1). Arcs stored while
 *    the GitHub API refused had no poster, and Plex showed the show's.
 */
export const ITEMS_VERSION = 2;

function withEtag(item: Record<string, any>): Record<string, any> {
  item.etag = etagOf({ v: ITEMS_VERSION, item });
  return item;
}

/**
 * "Placeholder episodes": episodes One Pace hasn't released a file for (most
 * Specials, and episodes listed ahead of release), shown as unavailable, and
 * fan-made stand-in cuts like "[ONI]" and "[SHAVED]", shown playable; or all
 * left out (the default). Arcs left with no episodes are left out too.
 */
function showPlaceholders(req: Req): boolean {
  return text(settings(req).placeholders) === "show";
}

// Stand-in cuts: OnePacerr lists fan-made episodes for parts of an arc One
// Pace hasn't edited yet, titled with a tag like "[ONI]" (Wano) or "[SHAVED]"
// (Egghead) and covering no anime episodes of their own. They have files, but
// they're placeholders for One Pace's own episodes.
const STAND_IN_TITLE = /^\s*\[[^\]]+\]/;
export const isStandIn = (e: { title: string; animeEpisodes: string }) =>
  STAND_IN_TITLE.test(e.title || "") && !animeEpisodeNumbers(e.animeEpisodes).length;

/** Whether an episode is One Pace's own released episode, not a placeholder. */
const released = (e: StoredEpisode) => e.files.length > 0 && !isStandIn(e);

/** The episodes of an arc the library lists. */
function listedEpisodes(req: Req, arc: number): StoredEpisode[] {
  const episodes = loadEpisodes(arc);
  return showPlaceholders(req) ? episodes : episodes.filter(released);
}

/** The arcs the library lists, with how many episodes each lists. */
function listedArcs(req: Req, show: StoredShow): Array<{ arc: StoredArc; count: number }> {
  return show.arcs
    .map((a) => ({ arc: a, count: showPlaceholders(req) ? a.episodeCount : listedEpisodes(req, a.arc).length }))
    .filter((x) => x.count > 0);
}

function showItem(show: StoredShow, arcs: Array<{ arc: StoredArc; count: number }>, posters: PosterMap | undefined): Record<string, any> {
  const dates = show.arcs.map((a) => a.released).filter((d): d is number => d !== undefined);
  const first = dates.length ? Math.min(...dates) : undefined;
  const item: Record<string, any> = {
    id: SHOW_ID,
    level: "show",
    title: show.title,
    sortTitle: "One Pace",
    summary: show.summary,
    playable: false,
    childCount: arcs.length,
    leafCount: arcs.reduce((n, x) => n + x.count, 0),
    fields: { genres: show.genres, contentRating: show.contentRating },
  };
  if (first !== undefined) {
    item.released = first;
    item.year = yearOf(first);
  }
  if (posters) item.art = [{ role: "poster", url: posters.show || fallbackShowPoster() }];
  return withEtag(item);
}

function arcItem(a: StoredArc, count: number, posters: PosterMap | undefined): Record<string, any> {
  const fields: Record<string, unknown> = {};
  if (a.saga) fields.saga = a.saga;
  if (a.status) fields.status = a.status;
  if (a.mangaChapters) fields.mangaChapters = a.mangaChapters;
  if (a.animeEpisodes) fields.animeEpisodes = a.animeEpisodes;
  if (a.resolution) fields.resolution = a.resolution;
  if (a.audioLanguages.length) fields.audioLanguages = a.audioLanguages;
  if (a.subtitleLanguages.length) fields.subtitleLanguages = a.subtitleLanguages;
  const item: Record<string, any> = {
    id: arcId(a.arc),
    level: "arc",
    parentId: SHOW_ID,
    index: a.arc,
    title: a.title,
    summary: a.summary,
    playable: false,
    childCount: count,
    leafCount: count,
    fields,
  };
  if (a.released !== undefined) {
    item.released = a.released;
    item.year = yearOf(a.released);
  }
  const poster = posters?.arcs[String(a.arc)];
  if (poster) item.art = [{ role: "poster", url: poster }];
  return withEtag(item);
}

const RESOLVE_TTL_SEC = 15 * 60;

/**
 * An episode's arc poster image: its arc's whole poster, or the show's. Ether
 * can't crop artwork and only takes links, so apps fit the poster into the
 * episode's image themselves.
 */
function episodeStill(posters: PosterMap | undefined, arc: number): string | undefined {
  if (!posters) return undefined;
  return posters.arcs[String(arc)] || posters.show || fallbackShowPoster();
}

// TMDB's image CDN; Ether downloads these links with its own image service.
const TMDB_STILL = (path: string) => `https://image.tmdb.org/t/p/w780${path}`;

/**
 * The first One Piece anime episode a One Pace episode covers, from the API's
 * "animeEpisodes" ("31-32", "2, 19", "Ep.5", "Episode of East Blue, 312
 * (Intro)"), or undefined when it lists none.
 */
export function firstAnimeEpisode(animeEpisodes: string): number | undefined {
  return animeEpisodeNumbers(animeEpisodes)[0];
}

// A still is looked for in at most this many of the anime episodes one covers.
const MAX_STILL_CANDIDATES = 8;

/**
 * The anime episodes an episode covers, in order: "1028,1031-1032" is 1028,
 * 1031 and 1032. Ranges are cut short after a few episodes.
 */
export function animeEpisodeNumbers(animeEpisodes: string): number[] {
  const out: number[] = [];
  for (const m of (animeEpisodes || "").matchAll(/(\d+)(?:\s*-\s*(\d+))?/g)) {
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    for (let n = from; n <= Math.min(to, from + MAX_STILL_CANDIDATES); n++) {
      if (!out.includes(n)) out.push(n);
      if (out.length >= MAX_STILL_CANDIDATES) return out;
    }
  }
  return out;
}

// ---------- anime stills from Ether's catalogue ----------
//
// Ether's catalogue holds One Piece (TMDB 37854) with every anime episode,
// numbered across the whole show as the anime is: season 1 is 1-61, season 2
// starts at 62. An episode's still is its catalogue poster, which a plugin
// reads with catalog.get (permission "catalog": "read"), fetched with Ether's
// own TMDB access. Ether answers plugins only from what its catalogue has
// stored, and loads a show's seasons in the background the first time they're
// asked for, so lookups wait until One Piece's first season is stored. The
// plugin looks up each anime episode it needs once and keeps the answer in KV;
// lookups that find nothing are tried again a day later, and a refused
// catalogue (TMDB turned off, permission not granted) is left alone for a day.
const ONE_PIECE_TMDB = 37854;
// An Ether catalogue episode key: kind 4, then show*10^7 + season*10^4 + episode.
const catalogueEpisodeKey = (season: number, episode: number) =>
  String(4 * 1e15 + ONE_PIECE_TMDB * 1e7 + season * 1e4 + episode);
// An Ether catalogue season key: kind 3, then show*10^4 + season.
const catalogueSeasonKey = (season: number) => String(3 * 1e15 + ONE_PIECE_TMDB * 1e4 + season);
const STILL_RETRY_MS = DAY_MS;
// Time one request may spend on lookups; the rest come at the next sync.
const STILL_LOOKUP_BUDGET_MS = 1500;
// Seasons a lookup may walk through before giving up.
const STILL_MAX_SEASON = 60;

type StillsStore = {
  // anime episode -> [season, TMDB still path ("" when the episode has none)]
  found: Record<string, [number, string]>;
  // anime episode -> when a lookup last found nothing
  missing: Record<string, number>;
  // until when the catalogue is left alone after refusing
  offUntil?: number;
};

const STILLS_KEY = "animestills";
let stillsDeadline = 0;
// Set when this request left anime still lookups for later (time ran out, or
// Ether hasn't stored One Piece yet): the change feed then can't reuse its
// last answer, since the next sync may find more stills.
let stillsIncomplete = false;

function loadStills(): StillsStore {
  const st = kvGet<StillsStore>(STILLS_KEY);
  return { found: st?.found || {}, missing: st?.missing || {}, offUntil: st?.offUntil };
}

/** A catalogue call Ether refused outright (TMDB turned off, permission not granted). */
class CatalogueRefused extends Error {}

/** catalog.get, with "no such title" as undefined and refusals as CatalogueRefused. */
function catalogueGet(key: string): Record<string, unknown> | undefined {
  try {
    const title = ether.catalog.get(key);
    return title && typeof title === "object" ? (title as Record<string, unknown>) : undefined;
  } catch (e) {
    const msg = String((e as Error)?.message || e);
    if (/permission|denied|unavailable|disabled|not configured/i.test(msg)) throw new CatalogueRefused(msg);
    return undefined;
  }
}

/**
 * Looks up the stills of these anime episodes that aren't known yet, in
 * episode order, within this request's time budget. Seasons hold contiguous
 * episode ranges, so each lookup starts from the season of the nearest
 * known lower episode and moves forward a season at a time.
 */
function lookUpStills(numbers: number[]): void {
  const st = loadStills();
  const now = Date.now();
  if (st.offUntil && now < st.offUntil) return;
  const todo = [...new Set(numbers)]
    .filter((n) => !st.found[String(n)]?.[1] && !(now - (st.missing[String(n)] || 0) < STILL_RETRY_MS))
    .sort((a, b) => a - b);
  if (!todo.length) return;
  const known = Object.entries(st.found)
    .map(([n, [season]]) => [Number(n), season] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  // Whether the catalogue has a season, asked at most once per request.
  const seasons = new Map<number, boolean>();
  const seasonExists = (season: number) => {
    if (!seasons.has(season)) seasons.set(season, !!catalogueGet(catalogueSeasonKey(season)));
    return seasons.get(season) as boolean;
  };
  let changed = false;
  try {
    // Until Ether has stored One Piece (this asks it to load), nothing is a miss.
    if (!seasonExists(1)) {
      stillsIncomplete = true;
      return;
    }
    for (const n of todo) {
      if (Date.now() > stillsDeadline) {
        stillsIncomplete = true;
        break;
      }
      const below = known.filter(([k]) => k <= n).pop();
      let hit: [number, string] | undefined;
      // Move forward a season at a time until the episode turns up or the
      // catalogue has no next season.
      for (let season = below ? below[1] : 1; season <= STILL_MAX_SEASON && !hit; season++) {
        const title = catalogueGet(catalogueEpisodeKey(season, n));
        if (title) {
          const path = text(title.posterPath);
          hit = [season, /^\/[\w.-]+\.(jpe?g|png|webp)$/i.test(path) ? path : ""];
        } else if (!seasonExists(season + 1)) {
          break;
        }
      }
      if (hit) {
        st.found[String(n)] = hit;
        // An episode the catalogue has without a still yet (TMDB adds them
        // later) is asked about again, like one it doesn't have.
        if (hit[1]) delete st.missing[String(n)];
        else st.missing[String(n)] = Date.now();
        known.push([n, hit[0]]);
        known.sort((a, b) => a[0] - b[0]);
      } else {
        st.missing[String(n)] = Date.now();
      }
      changed = true;
    }
  } catch (e) {
    if (!(e instanceof CatalogueRefused)) throw e;
    st.offUntil = Date.now() + DAY_MS;
    changed = true;
    ether.log("One Pace: Ether's catalogue refused episode lookups, trying again tomorrow: " + e.message);
  }
  if (changed) kvPut(STILLS_KEY, st);
}

/** The TMDB still of the first anime episode the episode covers that has one in Ether's catalogue. */
function animeStill(e: StoredEpisode, st: StillsStore): string | undefined {
  for (const n of animeEpisodeNumbers(e.animeEpisodes)) {
    const path = st.found[String(n)]?.[1];
    if (path) return TMDB_STILL(path);
  }
  return undefined;
}

/**
 * The anime episodes to look up for these episodes: for each one without a
 * still yet, the first episode it covers that hasn't been asked about lately.
 */
function stillsToLookUp(episodes: StoredEpisode[]): number[] {
  const st = loadStills();
  const now = Date.now();
  const out: number[] = [];
  for (const e of episodes) {
    if (animeStill(e, st)) continue;
    const next = animeEpisodeNumbers(e.animeEpisodes).find(
      (n) => !st.found[String(n)]?.[1] && !(now - (st.missing[String(n)] || 0) < STILL_RETRY_MS),
    );
    if (next !== undefined) out.push(next);
  }
  return out;
}

// "Episode images" is an order of preference: the first image that exists wins.
type EpisodeImageSource = "still" | "poster";
const EPISODE_IMAGE_ORDERS: Record<string, EpisodeImageSource[]> = {
  still_poster: ["still", "poster"],
  poster_still: ["poster", "still"],
  still: ["still"],
  poster: ["poster"],
  none: [],
  // 1.0.1 development builds
  anime: ["still", "poster"],
};

function episodeImageOrder(req: Req): EpisodeImageSource[] {
  return EPISODE_IMAGE_ORDERS[text(settings(req).episodeImages)] || EPISODE_IMAGE_ORDERS.still_poster;
}

function episodeImage(order: EpisodeImageSource[], posters: PosterMap | undefined, arc: number, e: StoredEpisode, st?: StillsStore): string | undefined {
  for (const source of order) {
    const url = source === "still" ? (st ? animeStill(e, st) : undefined) : episodeStill(posters, arc);
    if (url) return url;
  }
  return undefined;
}

/** The episode images of one arc: anime stills are looked up first when they could be used. */
function arcEpisodeItems(req: Req, arc: number, episodes: StoredEpisode[]): Record<string, any>[] {
  const posters = postersFor(req);
  const order = episodeImageOrder(req);
  // A still is needed unless an arc poster always comes first.
  const stillUsed = order.includes("still") && !(order[0] === "poster" && posters);
  let st: StillsStore | undefined;
  if (stillUsed) {
    // An episode whose first anime episode has no still moves on to the next
    // one it covers, as far as this request's time allows.
    for (let round = 0; round < MAX_STILL_CANDIDATES && Date.now() <= stillsDeadline; round++) {
      const todo = stillsToLookUp(episodes);
      if (!todo.length) break;
      const before = JSON.stringify(loadStills());
      lookUpStills(todo);
      if (JSON.stringify(loadStills()) === before) break;
    }
    if (Date.now() > stillsDeadline && stillsToLookUp(episodes).length) stillsIncomplete = true;
    st = loadStills();
  }
  return episodes.map((e) => episodeItem(arc, e, episodeImage(order, posters, arc, e, st)));
}

/** What an episode's hints say about a file: its version, CRC32 and name, never its torrent. */
function hintFile(f: StoredFile): Record<string, unknown> {
  const out: Record<string, unknown> = { variant: f.variant, crc32: f.crc32, bundle: f.bundle };
  if (f.release) out.release = f.release;
  if (f.durationSec) out.durationSec = f.durationSec;
  if (f.file) out.file = f.file;
  return out;
}

function episodeItem(arc: number, e: StoredEpisode, still?: string): Record<string, any> {
  const fields: Record<string, unknown> = {};
  if (e.mangaChapters) fields.mangaChapters = e.mangaChapters;
  if (e.animeEpisodes) fields.animeEpisodes = e.animeEpisodes;
  const duration = e.files.find((f) => f.durationSec)?.durationSec;
  if (duration) fields.durationSec = duration;
  if (e.files.length) fields.versions = e.files.map((f) => VARIANT_LABEL[f.variant]);
  const item: Record<string, any> = {
    id: episodeId(arc, e.episode),
    level: "episode",
    parentId: arcId(arc),
    index: e.episode,
    title: e.title,
    summary: e.summary,
    playable: e.files.length > 0,
    fields,
    hints: { arc, episode: e.episode, files: e.files.map(hintFile) },
  };
  if (e.released !== undefined) {
    item.released = e.released;
    item.year = yearOf(e.released);
  }
  if (!e.files.length) {
    item.unavailable = { code: "no_release", detail: "One Pace has not released a file for this episode yet." };
  }
  if (still) item.art = [{ role: "thumb", url: still }];
  return withEtag(item);
}

/** The chosen poster set's URLs, or undefined for no artwork. */
function postersFor(req: Req): PosterMap | undefined {
  const set = posterSet(req);
  return set === "none" ? undefined : loadPosters(set);
}

/** All direct children of parentId ("" is the root), in index order. */
function childrenOf(req: Req, parentId: string): Record<string, any>[] {
  if (!parentId) {
    const show = loadShow();
    return [showItem(show, listedArcs(req, show), postersFor(req))];
  }
  if (parentId === SHOW_ID) {
    const posters = postersFor(req);
    return listedArcs(req, loadShow()).map((x) => arcItem(x.arc, x.count, posters));
  }
  const m = /^arc-(\d+)$/.exec(parentId);
  if (m) {
    const arc = Number(m[1]);
    return arcEpisodeItems(req, arc, listedEpisodes(req, arc));
  }
  return [];
}

function detail(req: Req, id: string): Record<string, any> | undefined {
  if (id === SHOW_ID) return childrenOf(req, "")[0];
  let m = /^arc-(\d+)$/.exec(id);
  if (m) {
    const arc = Number(m[1]);
    return childrenOf(req, SHOW_ID).find((i) => i.index === arc);
  }
  m = /^ep-(\d+)-(\d+)$/.exec(id);
  if (m) {
    const arc = Number(m[1]);
    const ep = Number(m[2]);
    const e = listedEpisodes(req, arc).find((x) => x.episode === ep);
    return e ? arcEpisodeItems(req, arc, [e])[0] : undefined;
  }
  return undefined;
}

function page(items: Record<string, any>[], body: any): Res {
  const limit = Math.max(1, Math.min(1000, Number(body.limit) || 200));
  const offset = Math.max(0, Number(body.cursor) || 0);
  const out: Record<string, unknown> = { items: items.slice(offset, offset + limit), total: items.length };
  if (offset + limit < items.length) out.nextCursor = String(offset + limit);
  return ok(out);
}

const LEVEL_OF_PARENT: Record<string, string> = { "": "show" };
function levelFor(parentId: string): string {
  if (parentId in LEVEL_OF_PARENT) return LEVEL_OF_PARENT[parentId];
  if (parentId === SHOW_ID) return "arc";
  return "episode";
}

function browse(req: Req, body: any): Res {
  const parentId = text(body.parentId);
  const level = text(body.level);
  // A level-only walk ("all arcs", "all episodes") flattens the tree.
  if (!parentId && level === "arc") return page(childrenOf(req, SHOW_ID), body);
  if (!parentId && level === "episode") {
    const all = listedArcs(req, loadShow()).flatMap((x) => childrenOf(req, arcId(x.arc.arc)));
    return page(all, body);
  }
  if (level && level !== levelFor(parentId)) return page([], body);
  return page(childrenOf(req, parentId), body);
}

// ---------- live search ----------
//
// Ether calls /search on a viewer's search of three or more characters and
// stores what comes back. Its local search already finds titles, so this
// mostly answers what a title search can't: the plugin's own ids, "arc 12
// episode 3" or "s12e03", onepace.net links, the One Piece anime episode or
// manga chapter an episode covers, a file's CRC32 or name, a torrent's info
// hash, magnet or name, "<arc> 03", "<arc> arc" and "<saga> saga". Items
// are built exactly as a sync builds them, so a search never stores a
// different copy of an item. Searches read stored data only.

/** What a query names directly: the show, an arc, an episode, a onepace.net anchor, or what an episode covers or ships as. */
export type SearchTarget =
  | { show: true }
  | { arc: number; episode?: number }
  | { slug: string; episode?: number }
  | { anime: number }
  | { chapter: number }
  | { crc: string }
  | { torrent: string; release?: string };

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

/** A magnet's info hash as 40 hex digits, from hex or base32. */
export function infoHashHex(hash: string): string {
  const h = hash.toLowerCase();
  if (/^[0-9a-f]{40}$/.test(h)) return h;
  if (!/^[a-z2-7]{32}$/.test(h)) return "";
  let bits = "";
  for (const c of h) bits += BASE32.indexOf(c).toString(2).padStart(5, "0");
  return bits.match(/.{4}/g)!.map((b) => parseInt(b, 2).toString(16)).join("");
}

/** onepace.net's anchor for a title: "Buggy's Crew" is "buggys-crew". */
export function slugOf(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Reads a query that names an item: the plugin's ids (`one-pace`, `arc-12`,
 * `ep-12-3`), "arc 12" / "arc 12 episode 3" (also "arc 12 ep 3"), and
 * onepace.net watch links, whose anchor is the arc's name with an optional
 * two-digit episode (`#arlong-park-03`), or a special's own name.
 */
export function parseSearchTarget(query: string): SearchTarget | undefined {
  const q = query.trim();
  if (!q) return undefined;
  if (/^one-pace$/i.test(q)) return { show: true };
  let m = /^arc-(\d{1,3})$/i.exec(q);
  if (m) return { arc: Number(m[1]) };
  m = /^ep-(\d{1,3})-(\d{1,4})$/i.exec(q);
  if (m) return { arc: Number(m[1]), episode: Number(m[2]) };
  m = /^arc\s*#?\s*(\d{1,3})(?:\s*[,:\-–]?\s*(?:episode|ep|e)\.?\s*#?\s*(\d{1,4}))?$/i.exec(q);
  if (m) return m[2] ? { arc: Number(m[1]), episode: Number(m[2]) } : { arc: Number(m[1]) };
  // Arcs are seasons: "s12e03", "S12", "12x03".
  m = /^s(\d{1,3})(?:\s*e(\d{1,4}))?$/i.exec(q) || /^(\d{1,3})x(\d{1,4})$/i.exec(q);
  if (m) return m[2] ? { arc: Number(m[1]), episode: Number(m[2]) } : { arc: Number(m[1]) };
  // One Piece's own numbering: anime episodes and manga chapters.
  m = /^(?:one\s*piece\s+)?(?:anime\s+)?(?:episode|ep|e)\.?\s*#?\s*(\d{1,4})$/i.exec(q);
  if (m) return { anime: Number(m[1]) };
  m = /^(?:one\s*piece\s+)?(?:manga\s+)?(?:chapter|chap|ch)\.?\s*#?\s*(\d{1,4})$/i.exec(q);
  if (m) return { chapter: Number(m[1]) };
  // A file's CRC32, alone or as One Pace prints it in a file name ("[565515E3]").
  m = /^\[?([0-9a-f]{8})\]?$/i.exec(q) || /\[([0-9a-f]{8})\]/i.exec(q);
  if (m) return { crc: m[1].toUpperCase() };
  // A torrent: its info hash or magnet link.
  m = /^[0-9a-f]{40}$/i.exec(q);
  if (m) return { torrent: m[0].toLowerCase() };
  if (/^magnet:\?/i.test(q)) {
    const hash = infoHashHex(/[?&]xt=urn:btih:([0-9a-z]+)/i.exec(q)?.[1] || "");
    const release = releaseName(q);
    if (hash) return release ? { torrent: hash, release } : { torrent: hash };
    return undefined;
  }
  m = /^(?:https?:\/\/)?(?:www\.)?onepace\.net(?:[/?#]\S*)?$/i.exec(q);
  if (m) {
    const hash = q.indexOf("#");
    let anchor = hash >= 0 ? q.slice(hash + 1) : "";
    try {
      anchor = decodeURIComponent(anchor);
    } catch {
      /* keep it as typed */
    }
    anchor = anchor.trim().toLowerCase();
    // A link with no anchor is the show itself.
    if (!anchor) return { show: true };
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(anchor)) return undefined;
    const ep = /^(.+)-(\d{1,3})(\.\d+)?$/.exec(anchor);
    if (!ep) return { slug: anchor };
    // A half episode ("loguetown-01.5") has no number of its own here: its arc.
    return ep[3] ? { slug: ep[1] } : { slug: ep[1], episode: Number(ep[2]) };
  }
  return undefined;
}

/** Folds text for matching: lower case, no accents, words split on anything else. */
function searchWords(s: string): string[] {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Every query word starts a word of the title. */
function titleMatches(title: string, query: string[]): boolean {
  const words = searchWords(title);
  return query.length > 0 && query.every((q) => words.some((w) => w.startsWith(q)));
}

/** The listed items a query names directly, parents first. */
function targetItems(req: Req, target: SearchTarget): Record<string, any>[] {
  if ("show" in target) return [childrenOf(req, "")[0]];
  const arcs = listedArcs(req, loadShow());
  if ("slug" in target) {
    const arc = arcs.find((x) => slugOf(x.arc.title) === target.slug);
    if (arc) return targetItems(req, { arc: arc.arc.arc, episode: target.episode });
    // A special's anchor is its own name, which may end in a number, so it
    // is read back whole when no arc has the name before the number.
    const whole = target.episode === undefined ? target.slug : `${target.slug}-${String(target.episode).padStart(2, "0")}`;
    for (const x of arcs) {
      const e = listedEpisodes(req, x.arc.arc).find((ep) => slugOf(ep.title) === whole);
      if (e) return arcEpisodeItems(req, x.arc.arc, [e]);
    }
    return [];
  }
  const arc = arcs.find((x) => x.arc.arc === target.arc);
  if (!arc) return [];
  if (target.episode === undefined) return [arcItem(arc.arc, arc.count, postersFor(req))];
  const e = listedEpisodes(req, target.arc).find((x) => x.episode === target.episode);
  // An episode that isn't listed still finds its arc.
  return e ? arcEpisodeItems(req, target.arc, [e]) : [arcItem(arc.arc, arc.count, postersFor(req))];
}

/** Arcs, then episodes, whose titles hold every word of the query. */
function titleItems(req: Req, query: string, limit: number): Record<string, any>[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const posters = postersFor(req);
  const arcs = listedArcs(req, loadShow());
  const out: Record<string, any>[] = arcs.filter((x) => titleMatches(x.arc.title, words)).map((x) => arcItem(x.arc, x.count, posters));
  for (const x of arcs) {
    if (out.length >= limit) break;
    const hits = listedEpisodes(req, x.arc.arc).filter((e) => titleMatches(e.title, words));
    if (hits.length) out.push(...arcEpisodeItems(req, x.arc.arc, hits.slice(0, limit - out.length)));
  }
  return out.slice(0, limit);
}

/**
 * Whether a list of numbers as OnePacerr writes them ("1 - 4, 19",
 * "909-910", "Episode of East Blue, 312 (Intro)") holds n.
 */
export function numbersCover(list: string, n: number): boolean {
  for (const m of (list || "").matchAll(/(\d+)(?:\s*-\s*(\d+))?/g)) {
    const from = Number(m[1]);
    if (n >= from && n <= (m[2] ? Number(m[2]) : from)) return true;
  }
  return false;
}

/** Each arc's matching episodes: one alone, or the arc then its episodes when there are several. */
function groupedEpisodes(req: Req, match: (e: StoredEpisode) => boolean): Record<string, any>[] {
  const posters = postersFor(req);
  const out: Record<string, any>[] = [];
  for (const x of listedArcs(req, loadShow())) {
    const hits = listedEpisodes(req, x.arc.arc).filter(match);
    if (hits.length > 1) out.push(arcItem(x.arc, x.count, posters));
    if (hits.length) out.push(...arcEpisodeItems(req, x.arc.arc, hits));
  }
  return out;
}

/**
 * The episodes that cover a One Piece anime episode or manga chapter; when
 * no listed episode does, the arcs whose range holds it.
 */
function coveringItems(req: Req, key: "animeEpisodes" | "mangaChapters", n: number): Record<string, any>[] {
  const arcs = listedArcs(req, loadShow());
  const out: Record<string, any>[] = [];
  for (const x of arcs) {
    const hits = listedEpisodes(req, x.arc.arc).filter((e) => numbersCover(e[key], n));
    if (hits.length) out.push(...arcEpisodeItems(req, x.arc.arc, hits));
  }
  if (out.length) return out;
  const posters = postersFor(req);
  return arcs.filter((x) => numbersCover(x.arc[key], n)).map((x) => arcItem(x.arc, x.count, posters));
}

/** What an episode covers or ships as. */
function contentItems(req: Req, target: SearchTarget): Record<string, any>[] {
  if ("anime" in target) return coveringItems(req, "animeEpisodes", target.anime);
  if ("chapter" in target) return coveringItems(req, "mangaChapters", target.chapter);
  if ("crc" in target) return groupedEpisodes(req, (e) => e.files.some((f) => f.crc32 === target.crc));
  if ("torrent" in target) {
    const release = target.release?.toLowerCase();
    return groupedEpisodes(req, (e) => e.files.some((f) => f.infoHash === target.torrent || (!!release && f.release?.toLowerCase() === release)));
  }
  return targetItems(req, target);
}

const named = (s: string) => slugOf(s);

/**
 * A query in words: a torrent's name, a file name, "<arc> 03" or "<arc>
 * episode 3" (One Pace's own naming), "<arc> arc", "<saga> saga", or words
 * of titles. A saga's name finds its arcs ahead of title matches.
 */
function wordItems(req: Req, query: string, limit: number): Record<string, any>[] {
  const lower = query.toLowerCase();
  if (query.startsWith("[")) {
    const hits = groupedEpisodes(req, (e) => e.files.some((f) => f.release?.toLowerCase() === lower || f.file?.toLowerCase() === lower));
    if (hits.length) return hits;
  }
  // A file or torrent name: "[One Pace][69-71] Arlong Park 01 [1080p][En Sub].mp4" reads as "Arlong Park 01".
  const words = query.replace(/\[[^\]]*\]/g, " ").replace(/\.(?:mkv|mp4|avi|m4v|webm)$/i, "").replace(/\s+/g, " ").trim();
  if (!words) return [];
  const arcs = listedArcs(req, loadShow());
  const arcNamed = (s: string) => arcs.find((x) => named(x.arc.title) === named(s));
  let m = /^(.*\S)\s+arc$/i.exec(words);
  if (m && arcNamed(m[1])) return targetItems(req, { arc: arcNamed(m[1])!.arc.arc });
  m = /^(.*?\S)(?:\s+arc)?[\s,:–-]*(?:(?:episode|ep|e)\.?\s*#?\s*)?(\d{1,3})(\.\d+)?$/i.exec(words);
  if (m && !arcNamed(words) && arcNamed(m[1])) {
    const arc = arcNamed(m[1])!.arc.arc;
    // A half episode ("Loguetown 01.5") has no number of its own here: its arc.
    return targetItems(req, m[3] ? { arc } : { arc, episode: Number(m[2]) });
  }
  const sagaName = /^(.*\S)\s+saga$/i.exec(words)?.[1] || words;
  const posters = postersFor(req);
  const saga = arcs.filter((x) => x.arc.saga && named(x.arc.saga) === named(sagaName)).map((x) => arcItem(x.arc, x.count, posters));
  if (sagaName !== words && saga.length) return saga;
  const out = [...saga];
  for (const item of titleItems(req, words, limit)) if (!out.some((x) => x.id === item.id)) out.push(item);
  return out;
}

function search(req: Req, body: any): Res {
  const query = text(body.query);
  const limit = Math.max(1, Math.min(200, Number(body.limit) || 50));
  const target = parseSearchTarget(query);
  // A query that names an item answers with that item only; otherwise a
  // search in words. A CRC32 or torrent nothing ships as is read as words.
  let items = target ? contentItems(req, target) : [];
  if (!target || (!items.length && ("crc" in target || "torrent" in target))) items = wordItems(req, query, limit);
  return ok({ items: items.slice(0, limit) });
}

// ---------- change feed ----------
//
// Ether's scheduled syncs ask /changes for what changed since a cursor, so a
// sync with nothing new is one call instead of a walk of every arc. The
// plugin keeps a snapshot of every item's etag under a token (a hash of the
// snapshot); a cursor names the snapshot Ether has. Each call builds the
// items as they are now (which also runs the OnePacerr update check and the
// anime still lookups), and answers with the items whose etag differs from
// the cursor's snapshot and the ids that are gone, in pages of Ether's limit.
// A cursor whose snapshot is gone gets every item once, and a fresh cursor.
const SNAPSHOTS_KEY = "snapshots";
const MAX_SNAPSHOTS = 10;
const snapshotKey = (token: string) => `snap:${token}`;

/** Every item of the library, parents first. */
function allItems(req: Req): Record<string, any>[] {
  const show = childrenOf(req, "");
  const arcs = childrenOf(req, SHOW_ID);
  return [...show, ...arcs, ...arcs.flatMap((a) => childrenOf(req, a.id))];
}

/** Keeps a snapshot and drops the oldest past MAX_SNAPSHOTS. */
function keepSnapshot(token: string, etags: Record<string, string>): void {
  const tokens = (kvGet<string[]>(SNAPSHOTS_KEY) || []).filter((t) => t !== token);
  tokens.push(token);
  if (!kvGet(snapshotKey(token))) kvPut(snapshotKey(token), etags);
  while (tokens.length > MAX_SNAPSHOTS) {
    const old = tokens.shift() as string;
    try {
      ether.kv.delete(snapshotKey(old));
    } catch {
      /* already gone */
    }
  }
  kvPut(SNAPSHOTS_KEY, tokens);
}

// The change feed's last answer, and what it was built from.
const FEED_KEY = "feedcache";
type FeedCache = { inputs: string; token: string };

/**
 * Everything the library's items are built from: the stored catalogue (which
 * changes whenever OnePacerr is read), the settings, the anime stills found,
 * the shipped lists and the item format. The day is in it too, so stills that
 * weren't found are looked up again daily.
 */
function feedInputs(req: Req): string {
  let stills = "";
  try {
    stills = String(ether.kv.get(STILLS_KEY) ?? "");
  } catch {
    /* none */
  }
  let show = "";
  try {
    show = String(ether.kv.get("show") ?? "");
  } catch {
    /* none */
  }
  return etagOf([
    ITEMS_VERSION,
    settings(req),
    show,
    stills,
    bundledFiles?.at || "",
    bundledPosters?.at || "",
    Math.floor(Date.now() / DAY_MS),
  ]);
}

function changes(req: Req, body: any): Res {
  const limit = Math.max(1, Math.min(500, Number(body.limit) || 500));
  const cursor = text(body.cursor);
  // A sync with nothing new is most syncs. When nothing the items are built
  // from has changed since the last answer, that answer still holds: reply
  // without building the library again.
  loadShow();
  const cached = kvGet<FeedCache>(FEED_KEY);
  if (cached && cached.inputs === feedInputs(req) && kvGet(snapshotKey(cached.token))) {
    if (!cursor || cursor === `v1.${cached.token}`) {
      return ok({ upserts: [], deletes: [], nextCursor: `v1.${cached.token}`, complete: true });
    }
  }
  stillsIncomplete = false;
  const items = allItems(req);
  const etags: Record<string, string> = {};
  for (const it of items) etags[it.id] = it.etag;
  const token = etagOf(etags);
  keepSnapshot(token, etags);
  if (stillsIncomplete) {
    try {
      ether.kv.delete(FEED_KEY);
    } catch {
      /* none */
    }
  } else {
    kvPut(FEED_KEY, { inputs: feedInputs(req), token });
  }
  // The first call after a walk: where Ether starts from.
  if (!cursor) return ok({ upserts: [], deletes: [], nextCursor: `v1.${token}`, complete: true });
  // v1.<base>, or v1.<base>.<offset>.<target> part way through a long answer.
  const m = /^v1\.([0-9a-f]+)(?:\.(\d+)\.([0-9a-f]+))?$/.exec(cursor);
  const base = m ? m[1] : "";
  const offset = m && m[3] === token ? Number(m[2]) : 0;
  const before = base ? kvGet<Record<string, string>>(snapshotKey(base)) : undefined;
  const changed = items.filter((it) => before?.[it.id] !== it.etag);
  const deletes = before && offset === 0 ? Object.keys(before).filter((id) => !(id in etags)) : [];
  const more = offset + limit < changed.length;
  return ok({
    upserts: changed.slice(offset, offset + limit),
    deletes,
    nextCursor: more ? `v1.${base || token}.${offset + limit}.${token}` : `v1.${token}`,
    complete: !more,
  });
}

// ---------- playback ----------
//
// Episodes play from releases the owner's own indexers find, the way any
// title plays in Ether: the plugin ships no torrent hashes or links. Indexer
// search is too slow for the 5 s resolve budget, so the first play of an arc
// answers "pending" and starts the preparation job /ether/job/search, which
// searches once for the whole arc (Usenet and torrent results alike) and
// keeps what matches in KV. Later plays of any episode in the arc read that
// and resolve at once.
//
// A result matches an episode version when:
// - it is the torrent One Pace released the file in, by name (OnePacerr gives
//   each file's torrent name) or info hash. The episode's file inside it is
//   named by the file list shipped with the plugin (data/filelists.json,
//   keyed by torrent name), or found by its CRC32 in a listing;
// - its title, or one of its files (or a file inside a posted archive),
//   carries the episode's CRC32 as "[ABCD1234]" or is named exactly like the
//   episode's file;
// - failing that, it's named like One Pace's files, "<arc title> <episode>"
//   (Usenet posts often carry older encodes whose CRC32 the API no longer lists).

// "Play from": Follow Ether's source order, or one of Ether's own choices:
// Usenet first, Debrid first (torrents play through the owner's debrid
// service), Always Usenet and Always cached debrid.
type SourceMode = "ether_order" | "usenet_first" | "torrent_first" | "always_usenet" | "always_cached";
const SOURCE_MODES: SourceMode[] = ["ether_order", "usenet_first", "torrent_first", "always_usenet", "always_cached"];
// Choices of 1.0.2 and earlier ("Usenet only", "Torrents only"), and
// "fastest" from 1.0.3 development builds.
const OLD_SOURCE_MODES: Record<string, SourceMode> = { usenet: "always_usenet", torrent: "always_cached", fastest: "ether_order" };
type ReleaseKind = "usenet" | "torrent";
type ReleaseFile = { index: number; path: string; size?: number; sizeApproximate?: boolean; members?: Array<{ path: string }> };
type FoundRelease = { kind: ReleaseKind; candidate: Record<string, any>; title: string; files?: ReleaseFile[] };
type SearchCache = { at: number; found: FoundRelease[]; error?: string };

// A search that has not produced a result after this long has stopped; it
// runs again the next day. Until then plays stay pending: after 25 s Ether
// tells the viewer the episode is being prepared, and the next play uses
// what the search found.
const SEARCH_GIVE_UP_MS = 10 * 60 * 1000;
// release_files may fetch an NZB or torrent through its indexer, which counts
// against the indexer's API limit; only this many bundles of each kind are
// opened per arc.
const MAX_LISTINGS = 4;
const MAX_QUERIES = 3;

function sourceMode(req: Req): SourceMode {
  const v = text(settings(req).sources);
  if ((SOURCE_MODES as string[]).includes(v)) return v as SourceMode;
  return OLD_SOURCE_MODES[v] || "ether_order";
}

// "search3:" (1.0.3): one search for Usenet and torrents. Earlier versions
// kept Usenet-only results under "usenet2:".
const searchKey = (arc: number) => `search3:arc:${arc}`;

/**
 * An indexer result's NZB reference. Ether 0.3.22 and later give an opaque
 * `nzbRef` (and mirror it in the deprecated `nzbUrl` as "ether-nzb:…");
 * earlier versions give only a key-less `nzbUrl` link.
 */
function nzbRefOf(c: Record<string, any> | undefined): string {
  if (typeof c?.nzbRef === "string" && c.nzbRef) return c.nzbRef;
  return typeof c?.nzbUrl === "string" ? c.nzbUrl : "";
}

const HASH_RE = /^[0-9a-f]{40}$/;

/** An indexer result's torrent: its info hash, magnet, or the reference Ether resolves through the indexer. */
function torrentOf(c: Record<string, any> | undefined): string {
  const h = text(c?.infoHash).toLowerCase();
  if (HASH_RE.test(h)) return h;
  for (const k of ["magnet", "torrentRef", "torrentUrl"]) if (typeof c?.[k] === "string" && c[k]) return c[k];
  return "";
}

function kindOf(c: Record<string, any>): ReleaseKind | undefined {
  if (nzbRefOf(c)) return "usenet";
  if (torrentOf(c)) return "torrent";
  return undefined;
}

/** The release a source plays: the indexer result itself, with its NZB reference or torrent. */
function releaseOf(found: FoundRelease): Record<string, unknown> {
  const c = found.candidate;
  const release: Record<string, unknown> = { candidate: c };
  if (found.kind === "usenet") {
    if (typeof c.nzbRef === "string" && c.nzbRef) release.nzbRef = c.nzbRef;
    else release.nzbUrl = c.nzbUrl;
    return release;
  }
  const h = text(c.infoHash).toLowerCase();
  if (HASH_RE.test(h)) release.infoHash = h;
  if (typeof c.magnet === "string" && c.magnet) release.magnet = c.magnet;
  if (typeof c.torrentRef === "string" && c.torrentRef) release.torrentRef = c.torrentRef;
  return release;
}

function searchCache(arc: number): SearchCache | undefined {
  const c = kvGet<SearchCache>(searchKey(arc));
  if (!c) return undefined;
  return Date.now() - c.at < DAY_MS ? c : undefined;
}

/** Lower case letters and digits only, single spaced. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function containsWords(haystack: string, needle: string): boolean {
  const have = new Set(norm(haystack).split(" "));
  const words = norm(needle).split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => have.has(w));
}

/** A torrent name without bracket tags, to search for: "Romance Dawn" or "Onigashima Paced Full Batch". */
function searchName(release: string): string {
  // Community batches name themselves in a tag: "[Shaved Egghead + Kuma Cut] One Piece - S22E42-E70".
  const batch = /\[([^\]]*\b(paced|shaved)\b[^\]]*)\]/i.exec(release);
  if (batch) return batch[1].replace(/[^\w\s'-]+/g, " ").replace(/\s+/g, " ").trim();
  return (
    release
      .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, " ")
      // Single-episode torrents: "Arlong Park 01 .mkv" names the arc.
      .replace(/\.(mkv|mp4|m4v|avi)\s*$/i, " ")
      .replace(/(\s+(\d+(\.\d+)?|v\d+|-|extended|cut|alternate))+\s*$/i, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

/**
 * Which episode a name is for, by One Pace's naming: "<arc title> <episode
 * number>", as in "[One Pace][69-71] Arlong Park 01 [1080p][En Sub][565515E3].mp4".
 */
type EpisodeRef = { arcTitle: string; episode: number; hasExtended: boolean };

const VIDEO_RE = /\.(mkv|mp4|m4v|avi)$/i;
const EXTENDED_RE = /\bextended\b/i;

function namesEpisode(name: string, ref: EpisodeRef): boolean {
  const title = norm(ref.arcTitle);
  if (!title) return false;
  const n = ` ${norm(basename(name).replace(VIDEO_RE, ""))} `;
  return new RegExp(` ${title} 0*${ref.episode} `).test(n);
}

/**
 * The version a named file is: "Extended" in the file name, or a file of an
 * extended-cut post ("[69-95] Arlong Park - Extended Cut [En Sub][1080p]")
 * for an episode that has an extended cut. Everything else is standard.
 */
function namedVariant(name: string, postTitle: string, ref: EpisodeRef): Variant {
  if (EXTENDED_RE.test(basename(name))) return "extended";
  return ref.hasExtended && EXTENDED_RE.test(postTitle) ? "extended" : "standard";
}

/** Whether a result is the torrent One Pace released this file in: by name, or by info hash. */
function isOwnTorrent(found: FoundRelease, f: StoredFile): boolean {
  if (found.kind !== "torrent") return false;
  const h = text(found.candidate.infoHash).toLowerCase();
  if (h && f.infoHash && h === f.infoHash) return true;
  return !!f.release && norm(found.title) === norm(f.release);
}

type ReleaseMatch = { file?: string; fileHint?: string; size?: number; sizeApproximate?: boolean };

/** Name tests for one episode version: by CRC32 or exact file name, and by One Pace's naming. */
function nameTests(found: FoundRelease, f: StoredFile, ref?: EpisodeRef, exactOnly = false): [(name: string) => boolean, (name: string) => boolean] {
  const hit = (name: string) => crcInName(basename(name), f.crc32) || (!!f.file && basename(name) === f.file);
  const named = (name: string) => !exactOnly && !!ref && VIDEO_RE.test(name) && namesEpisode(name, ref) && namedVariant(name, found.title, ref) === f.variant;
  return [hit, named];
}

/** Whether one listed file (or a file inside it) could be this episode version. */
function fileCouldMatch(found: FoundRelease, file: ReleaseFile, f: StoredFile, ref?: EpisodeRef): boolean {
  const [hit, named] = nameTests(found, f, ref);
  const test = (name: string) => hit(name) || named(name);
  return test(file.path) || (file.members || []).some((m) => test(m.path));
}

/** The file of a release that is this episode version: by CRC32 or exact file name, else by name. */
function matchFile(found: FoundRelease, f: StoredFile, ref?: EpisodeRef, exactOnly = false): ReleaseMatch | undefined {
  if (isOwnTorrent(found, f)) {
    // Its file is known from the shipped list, or the torrent holds only it.
    if (f.file) return { file: f.file };
    if (!f.bundle) return {};
  }
  const [hit, named] = nameTests(found, f, ref, exactOnly);
  if (!found.files) return hit(found.title) || named(found.title + ".mkv") ? {} : undefined;
  for (const test of [hit, named]) {
    for (const x of found.files) {
      if (test(x.path)) return { file: x.path, size: x.size, sizeApproximate: x.sizeApproximate };
      const member = (x.members || []).find((mm) => test(mm.path));
      if (member) return { file: x.path, fileHint: member.path };
    }
  }
  // A single-file release named for this episode.
  if ((hit(found.title) || named(found.title + ".mkv")) && found.files.length <= 3) return {};
  return undefined;
}

/** What name matching needs to know about an episode. */
function episodeRef(arc: number, episode: number | undefined): EpisodeRef | undefined {
  if (episode === undefined) return undefined;
  // Stored data only: a play never waits for the catalogue to be read again.
  const arcInfo = kvGet<StoredShow>("show")?.arcs.find((a) => a.arc === arc);
  const e = (kvGet<StoredEpisode[]>(`arc:${arc}`) || []).find((x) => x.episode === episode);
  if (!arcInfo || !e) return undefined;
  return { arcTitle: arcInfo.title, episode, hasExtended: e.files.some((f) => f.variant === "extended") };
}

// Copies of one version and kind offered in turn when Ether refuses one.
const MAX_ALTERNATIVES = 4;

/**
 * A source's stable id: "standard" or "usenet-standard" for the best copy of
 * a version, then "-alt1", "-alt2"... for the next ones, in the order the
 * arc's search stored them. Ether names refused copies by these ids.
 */
const sourceId = (kind: ReleaseKind, variant: Variant, n: number) =>
  `${kind === "usenet" ? "usenet-" : ""}${variant}${n ? `-alt${n}` : ""}`;

/**
 * The episode's playable sources of one kind from the arc's search, one per
 * version: the best copy that Ether hasn't refused (`exclude`), so a refused
 * copy is replaced by the next one during the same press of Play.
 */
function sourcesFor(arc: number, files: StoredFile[], episode: number | undefined, kind: ReleaseKind, exclude: Set<string> = new Set()): Record<string, any>[] {
  const cache = searchCache(arc) || kvGet<SearchCache>(searchKey(arc));
  const found = (cache?.found || []).filter((x) => x.kind === kind);
  const ref = episodeRef(arc, episode);
  const out: Record<string, any>[] = [];
  for (const f of files) {
    // Releases matched by CRC32, file name or torrent come before ones
    // matched only by name (often an older encode), wherever they are in the
    // results.
    const copies: Array<{ found: FoundRelease; m: ReleaseMatch }> = [];
    for (const exactOnly of [true, false]) {
      for (const x of found) {
        if (copies.length >= MAX_ALTERNATIVES || copies.some((c) => c.found === x)) continue;
        const m = matchFile(x, f, ref, exactOnly);
        if (m) copies.push({ found: x, m });
      }
    }
    const n = copies.findIndex((_, i) => !exclude.has(sourceId(kind, f.variant, i)));
    if (n < 0) continue;
    const best = copies[n];
    const { m } = best;
    const release = releaseOf(best.found);
    if (m.file) release.file = m.file;
    if (m.fileHint) release.fileHint = m.fileHint;
    const name = (m.fileHint || m.file || f.file || "").toLowerCase();
    const source: Record<string, any> = {
      id: sourceId(kind, f.variant, n),
      label: `One Pace ${VARIANT_LABEL[f.variant].toLowerCase()}`,
      pattern: "release",
      mime: name.endsWith(".mp4") || name.endsWith(".m4v") ? "video/mp4" : "video/x-matroska",
      release,
    };
    if (m.size) source.size = m.size;
    if (m.size && m.sizeApproximate) source.sizeApproximate = true;
    if (f.durationSec) source.durationSec = f.durationSec;
    out.push(source); // one release per version
  }
  return out;
}

/**
 * Searches TV categories; when that finds nothing and `widen` is set,
 * searches again without a category (some indexers file One Pace elsewhere).
 * Returns the Usenet and torrent results.
 */
function searchIndexers(query: string, widen: boolean): Record<string, any>[] {
  const run = (category?: string) => {
    const q: Record<string, unknown> = { kind: "indexer_search", query };
    if (category) q.category = category;
    const r = ether.sources.resolve(q);
    const list = (Array.isArray(r) ? r : r?.candidates || []) as Record<string, any>[];
    // What each indexer answered, for the plugin's log.
    const count = (k: ReleaseKind) => list.filter((c) => kindOf(c) === k).length;
    const indexers = Array.isArray(r?.indexers)
      ? r.indexers.map((x: any) => `${text(x?.indexer) || text(x?.indexerId)} ${text(x?.status)}${typeof x?.results === "number" ? ` ${x.results}` : ""}`).join(", ")
      : "";
    ether.log(`One Pace: search "${query}"${category ? ` in ${category}` : ""}: ${count("usenet")} Usenet and ${count("torrent")} torrent results${indexers ? ` (${indexers})` : ""}`);
    return list;
  };
  let found: Record<string, any>[] = [];
  let error: unknown;
  let answered = false;
  try {
    found = run("tv");
    answered = true;
  } catch (e) {
    error = e;
    ether.log(`One Pace: search "${query}" in TV failed: ` + String((e as Error).message || e));
  }
  if (widen && !found.some((c) => kindOf(c))) {
    try {
      found = found.concat(run());
      answered = true;
    } catch (e) {
      error = e;
      ether.log(`One Pace: search "${query}" failed: ` + String((e as Error).message || e));
    }
  }
  // Every search failed (no indexers, all of them down): the arc's search
  // records the error for the plugin's log.
  if (!answered && error) throw error;
  return found.filter((c) => kindOf(c));
}

/**
 * The bundles worth listing: 1080p first, then the bigger (more complete)
 * one. When the arc has extended cuts, half go to extended-cut posts
 * ("Arlong Park - Extended Cut"), so both versions can be found.
 */
function pickListings(bundles: Record<string, any>[], arcHasExtended: boolean): Record<string, any>[] {
  const sorted = bundles
    .slice()
    .sort((a, b) => Number(/1080/.test(text(b.title))) - Number(/1080/.test(text(a.title))) || (Number(b.size) || 0) - (Number(a.size) || 0));
  const extended = sorted.filter((c) => EXTENDED_RE.test(text(c.title)));
  const standard = sorted.filter((c) => !EXTENDED_RE.test(text(c.title)));
  let out = standard.slice(0, MAX_LISTINGS);
  if (arcHasExtended && extended.length) {
    const ext = extended.slice(0, MAX_LISTINGS / 2);
    out = standard.slice(0, MAX_LISTINGS - ext.length).concat(ext);
    if (out.length < MAX_LISTINGS) out = out.concat(extended.slice(ext.length, ext.length + MAX_LISTINGS - out.length));
  } else if (out.length < MAX_LISTINGS) {
    out = out.concat(extended.slice(0, MAX_LISTINGS - out.length));
  }
  return out;
}

/** Searches the owner's indexers for one arc and stores what matches its episodes. */
function discoverReleases(arc: number): SearchCache {
  const show = loadShow();
  const arcInfo = show.arcs.find((a) => a.arc === arc);
  const episodes = loadEpisodes(arc);
  const files = episodes.flatMap((e) => e.files);
  const crcs = files.map((f) => f.crc32).filter(Boolean);
  const ownNames = new Set(files.map((f) => norm(f.release || "")).filter(Boolean));
  const ownHashes = new Set(files.map((f) => f.infoHash || "").filter(Boolean));

  // "One Pace Romance Dawn", then the names of the arc's torrents.
  const queries: string[] = [];
  const addQuery = (q: string) => {
    const n = norm(q);
    if (n && !queries.some((x) => norm(x) === n)) queries.push(q);
  };
  if (arcInfo) addQuery(`One Pace ${arcInfo.title}`);
  for (const f of files) {
    const name = searchName(f.release || "");
    if (name && !/^one pace$/i.test(name)) addQuery(/one pace|paced|shaved/i.test(name) ? name : `One Pace ${name}`);
  }

  // Keys a release title must contain (every word of one of them). Posts are
  // often titled without "One Pace" ("[69-95] Arlong Park - Extended Cut
  // [En Sub][1080p]"): the search already asked for One Pace, and files are
  // matched by CRC32 or One Pace's own file naming.
  const keys = queries.map((q) => q.replace(/\b(one pace|full batch|batch|1080p|720p|480p)\b/gi, " ")).filter((k) => norm(k));

  // Once every episode version has an exact match of each kind the owner can
  // search (a release titled with its CRC32, or One Pace's own torrent with
  // its file known), the remaining queries would only spend indexer requests.
  const have = playableKinds();
  const wantKinds = (["usenet", "torrent"] as ReleaseKind[]).filter((k) => !have || have[k]);
  const exactFor = (c: Record<string, any>, f: StoredFile): boolean => {
    const kind = kindOf(c) as ReleaseKind;
    const x: FoundRelease = { kind, candidate: c, title: text(c.title) };
    return crcInName(x.title, f.crc32) || (isOwnTorrent(x, f) && (!!f.file || !f.bundle));
  };
  const allMatched = () =>
    files.length > 0 && files.every((f) => wantKinds.every((k) => candidates.some((c) => kindOf(c) === k && exactFor(c, f))));

  const seen = new Set<string>();
  const candidates: Record<string, any>[] = [];
  let lastError = "";
  for (const [i, q] of queries.slice(0, MAX_QUERIES).entries()) {
    if (i > 0 && allMatched()) break;
    try {
      for (const c of searchIndexers(q, i === 0)) {
        const title = text(c.title);
        const id = nzbRefOf(c) || torrentOf(c);
        if (seen.has(id)) continue;
        const own = ownNames.has(norm(title)) || ownHashes.has(text(c.infoHash).toLowerCase());
        const named = crcs.some((crc) => crcInName(title, crc));
        if (!own && !named && !keys.some((k) => containsWords(title, k))) continue;
        seen.add(id);
        candidates.push(c);
      }
    } catch (e) {
      lastError = String((e as Error).message || e);
    }
  }

  const refs: EpisodeRef[] = episodes.map((e) => ({
    arcTitle: arcInfo?.title || "",
    episode: e.episode,
    hasExtended: e.files.some((f) => f.variant === "extended"),
  }));
  const arcHasExtended = refs.some((r) => r.hasExtended);

  const found: FoundRelease[] = [];
  // Releases named for one episode, and One Pace's own torrents whose files
  // are known, need no listing.
  const bundles: Record<ReleaseKind, Record<string, any>[]> = { usenet: [], torrent: [] };
  const bundleTitles = new Set<string>();
  for (const c of candidates) {
    const kind = kindOf(c) as ReleaseKind;
    const x: FoundRelease = { kind, candidate: c, title: text(c.title) };
    const ownFiles = files.filter((f) => isOwnTorrent(x, f));
    if (ownFiles.length && ownFiles.every((f) => f.file || !f.bundle)) found.push(x);
    else if (crcs.some((crc) => crcInName(x.title, crc)) || refs.some((r) => namesEpisode(x.title, r))) found.push(x);
    else if (!bundleTitles.has(kind + norm(x.title))) {
      // The same post on several indexers is listed once.
      bundleTitles.add(kind + norm(x.title));
      bundles[kind].push(c);
    }
  }
  // Releases of a kind the owner can't play (torrents without debrid) aren't opened.
  for (const kind of wantKinds) {
    for (const c of pickListings(bundles[kind], arcHasExtended)) {
      try {
        const listFiles = (skipProbe: boolean): ReleaseFile[] => {
          const q: Record<string, unknown> = { kind: "release_files", candidate: c };
          // NZBs: list straight from the NZB when its file names are readable
          // (Ether 0.3.29 and later), instead of reading every file's first article.
          if (skipProbe) q.skipProbe = true;
          const r = ether.sources.resolve(q);
          const list = (Array.isArray(r) ? r : r?.candidates || []) as Record<string, any>[];
          return (list[0]?.files || []).map((y: any) => {
            const out: ReleaseFile = { index: Number(y.index), path: text(y.path) };
            if (typeof y.size === "number") out.size = y.size;
            if (y.sizeApproximate) out.sizeApproximate = true;
            if (Array.isArray(y.members) && y.members.length) out.members = y.members.map((m: any) => ({ path: text(m.path) }));
            return out;
          });
        };
        let listed = listFiles(kind === "usenet");
        // Without the probe, the files inside a posted archive aren't listed:
        // when no file matches and there are archives, list again with it.
        const ARCHIVE_RE = /\.(rar|7z|zip|r\d\d|\d{3})$/i;
        const anyMatch = (list: ReleaseFile[]) =>
          list.some((y) => episodes.some((e, i) => e.files.some((f) => fileCouldMatch({ kind, candidate: c, title: text(c.title) }, y, f, refs[i]))));
        if (kind === "usenet" && !anyMatch(listed) && listed.some((y) => ARCHIVE_RE.test(y.path) && !y.members)) listed = listFiles(false);
        const x: FoundRelease = { kind, candidate: c, title: text(c.title), files: listed };
        // Keep only the files that could be one of the arc's episodes: a
        // listing can hold thousands, and the rest are never used.
        x.files = listed.filter((y) => episodes.some((e, i) => e.files.some((f) => fileCouldMatch(x, y, f, refs[i]))));
        if (x.files.length && episodes.some((e, i) => e.files.some((f) => matchFile(x, f, refs[i])))) found.push(x);
      } catch (e) {
        lastError = String((e as Error).message || e);
        ether.log(`One Pace: could not list "${text(c.title)}": ` + lastError);
      }
    }
  }

  const cache: SearchCache = { at: Date.now(), found };
  if (!found.length && lastError) cache.error = lastError;
  kvPut(searchKey(arc), cache);
  const count = (k: ReleaseKind) => found.filter((x) => x.kind === k).length;
  ether.log(`One Pace: arc ${arc}: ${count("usenet")} Usenet and ${count("torrent")} torrent releases from ${candidates.length} search results`);
  return cache;
}

function episodeOf(item: any): number | undefined {
  if (typeof item?.hints?.episode === "number") return item.hints.episode;
  const m = /^ep-\d+-(\d+)$/.exec(text(item?.id));
  return m ? Number(m[1]) : undefined;
}

function arcOf(item: any): number | undefined {
  if (typeof item?.hints?.arc === "number") return item.hints.arc;
  const m = /^ep-(\d+)-\d+$/.exec(text(item?.id));
  return m ? Number(m[1]) : undefined;
}

/**
 * Which kinds of release the owner's enabled indexers can return, from
 * Ether's indexer listing: Usenet from Newznab indexers, torrents from the
 * rest, and either from built-in sites. Undefined when Ether can't say, so
 * the search goes ahead.
 */
function indexerKinds(): Record<ReleaseKind, boolean> | undefined {
  try {
    const r = ether.sources.resolve({ kind: "indexers" });
    const list = r?.indexers;
    if (!Array.isArray(list)) return undefined;
    const kinds = list.map((x: any) => text(x?.kind));
    return {
      usenet: kinds.some((k) => k === "newznab" || k === "builtin"),
      torrent: kinds.some((k) => k !== "newznab"),
    };
  } catch {
    return undefined;
  }
}

/**
 * Whether the owner has a debrid service enabled, from Ether 0.3.23's
 * `sources.resolve({kind: "debrid"})`. Torrents only play through debrid.
 * Undefined when Ether can't say (0.3.22 and earlier), so torrents stay in.
 */
function debridEnabled(): boolean | undefined {
  try {
    const r = ether.sources.resolve({ kind: "debrid" });
    return typeof r?.enabled === "boolean" ? r.enabled : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Which kinds of release the owner can play: Usenet with a Usenet indexer,
 * torrents with a torrent indexer and a debrid service. Undefined when Ether
 * can say neither.
 */
function playableKinds(debrid = debridEnabled()): Record<ReleaseKind, boolean> | undefined {
  const ix = indexerKinds();
  if (!ix && debrid === undefined) return undefined;
  return { usenet: ix ? ix.usenet : true, torrent: (ix ? ix.torrent : true) && debrid !== false };
}

/** The resolver preparation job: Ether hands back the original resolve body. */
function searchJob(body: any): Res {
  const arc = arcOf(body.item);
  if (arc === undefined) return ok({ done: true });
  // One search per arc per day, even when several plays ask at once.
  if (!searchCache(arc) && dailyGate(`search3:${arc}`, true)) {
    discoverReleases(arc);
    dailyDone(`search3:${arc}`);
  }
  return ok({ done: true });
}

// ---------- resolve ----------

const KIND_LABEL: Record<ReleaseKind, string> = { usenet: "Usenet", torrent: "torrent" };

function resolve(req: Req, body: any): Res {
  const item = body.item || {};
  const arc = arcOf(item);
  const episode = episodeOf(item);
  // The stored episode, which follows the catalogue; hints only when it's gone.
  // Read straight from KV: a play never waits for the catalogue to load.
  const stored = arc !== undefined ? kvGet<StoredEpisode[]>(`arc:${arc}`) || [] : [];
  let files: StoredFile[] = stored.find((e) => e.episode === episode)?.files || [];
  if (!files.length && Array.isArray(item.hints?.files)) files = item.hints.files;
  if (!files.length) return fail(404, "no_release", "One Pace has not released a file for this episode yet.");
  if (arc === undefined) return fail(404, "not_found", "Item not found.");

  // The extended cut unless "Preferred version" says standard.
  const preferred = text(settings(req).version) === "standard" ? "standard" : "extended";
  const order = (v: Variant) => (v === preferred ? 0 : v === "standard" ? 1 : 2);
  const sorted = files.slice().sort((a, b) => order(a.variant) - order(b.variant));
  const wanted = text(body.source);
  const mode = sourceMode(req);
  let kinds: ReleaseKind[] = ["usenet", "torrent"];
  if (wanted) kinds = kinds.filter((k) => (k === "usenet") === wanted.startsWith("usenet-"));

  // Ether shows the plugin's error messages only in its logs: the viewer
  // sees "not available" for a 404 (which Ether also remembers for the
  // item), "temporarily unavailable" for other errors, and "being prepared"
  // for a play still pending after 25 s.
  // Torrents only play through the owner's debrid service.
  const debrid = debridEnabled();
  if (debrid === false) {
    kinds = kinds.filter((k) => k !== "torrent");
    if (!kinds.length) return fail(502, "no_debrid", "No debrid service is enabled in Ether, so torrents can't play.");
  }
  if (kinds.length && !searchCache(arc)) {
    const have = playableKinds(debrid);
    if (have && !kinds.some((k) => have[k])) {
      return fail(502, "no_indexers", "Nothing to search: plays need a Usenet indexer, or a torrent indexer and a debrid service, enabled in Ether.");
    }
    const askedKey = `search3:asked:${arc}`;
    const asked = kvGet<number>(askedKey);
    if (!asked || Date.now() - asked > DAY_MS) {
      kvPut(askedKey, Date.now());
      return ok({ pending: true, retryInMs: 3000, job: "/ether/job/search" });
    }
    if (Date.now() - asked < SEARCH_GIVE_UP_MS) return ok({ pending: true, retryInMs: 3000, job: "/ether/job/search" });
    if (!kvGet<SearchCache>(searchKey(arc))) {
      return fail(502, "search_failed", "The search for this arc's releases didn't finish. It runs again tomorrow.");
    }
  }

  // The preferred version comes first whatever it plays from; within a
  // version, "Play from" decides between Usenet and torrents. "Always Usenet"
  // and "Always cached debrid" put every release of that kind first, even
  // ahead of the preferred version of the other, as Ether's own "Always"
  // choices put a source ahead of a better release; "cached" torrents only
  // play when the debrid service already has them. Ether tries the sources in
  // order, so the other kind still follows.
  const usenetFirst = mode !== "torrent_first" && mode !== "always_cached";
  const kindFirst = mode === "always_usenet" || mode === "always_cached";
  // Copies Ether refused, or was told to leave out, this press of Play.
  const exclude = new Set<string>(Array.isArray(body.client?.exclude) ? body.client.exclude.map((x: unknown) => text(x)) : []);
  let sources = kinds.flatMap((k) => sourcesFor(arc, sorted, episode, k, exclude));
  const variantOf = (s: Record<string, any>) => String(s.id).replace(/^usenet-/, "").replace(/-alt\d+$/, "") as Variant;
  const kindRank = (s: Record<string, any>) => (String(s.id).startsWith("usenet-") === usenetFirst ? 0 : 1);
  const rank = (s: Record<string, any>) => (kindFirst ? kindRank(s) * 10 + order(variantOf(s)) : order(variantOf(s)) * 2 + kindRank(s));
  sources = sources.sort((a, b) => rank(a) - rank(b));
  // "Follow Ether's source order": a version's Usenet and torrent releases
  // share a tier, so Ether's source router orders them as it orders movies
  // and TV: by the owner's "Which source goes first" (Start fastest uses
  // Ether's measured start times; Usenet first or Debrid first is fixed),
  // known cached copies and Usenet back-off. The plugin measures nothing
  // itself. Tiers keep the versions in order.
  if (mode === "ether_order") for (const s of sources) s.tier = order(variantOf(s));
  if (mode === "always_cached") for (const s of sources) if (!String(s.id).startsWith("usenet-")) s.release.cachedOnly = true;
  if (wanted) sources = sources.filter((s) => s.id === wanted || String(s.id).replace(/-alt\d+$/, "") === wanted);
  if (!sources.length) {
    const error = kvGet<SearchCache>(searchKey(arc))?.error;
    if (error) return fail(502, "search_failed", `The search for this arc's releases failed: ${error}. It runs again tomorrow.`);
    const what = kinds.map((k) => KIND_LABEL[k]).join(" or ");
    return fail(404, "no_release_found", `Your indexers have no ${what} release of this episode.`);
  }
  // Ether keeps a resolved list (and the source that played) until it
  // expires. Resolving again only reads KV, so a short life lets a changed
  // "Preferred version" or "Play from" reach the next play quickly.
  return ok({ sources, ttlSec: RESOLVE_TTL_SEC });
}

// ---------- console page and refresh ----------

/**
 * "Refresh catalogue now": reads OnePacerr's episode data again at once,
 * whatever the schedule or an earlier failure says, and lets anime stills
 * that found nothing be looked up again. Ether shows the changes at its
 * next library sync.
 */
function refreshAction(): Res {
  const stored = kvGet<StoredShow>("show");
  // Forget a failed attempt, so the request goes out now.
  try {
    ether.kv.delete(GATE_PREFIX + etagOf(`${API}/metadata`));
  } catch {
    /* nothing recorded */
  }
  kvPut("updatecheck", { at: 0, value: "" });
  const st = loadStills();
  kvPut(STILLS_KEY, { found: st.found, missing: {} });
  try {
    const show = refresh(stored);
    const episodes = show.arcs.reduce((n, a) => n + a.episodeCount, 0);
    return ok({
      toast: `One Pace catalogue refreshed: ${show.arcs.length} arcs, ${episodes} episodes. The library updates at Ether's next sync, or now with Sync on the library.`,
      refresh: true,
    });
  } catch (e) {
    return ok({ toast: { kind: "error", text: "Couldn't refresh the One Pace catalogue: " + String((e as Error)?.message || e) } });
  }
}

const formatTime = (ms?: number) => (ms ? new Date(ms).toISOString().replace("T", " ").replace(/:\d\d\.\d+Z$/, " UTC") : "Never");

/** The plugin's console page: what the catalogue holds, and the refresh button. */
function statusView(req: Req): Res {
  const show = kvGet<StoredShow>("show");
  const episodes = show ? show.arcs.reduce((n, a) => n + a.episodeCount, 0) : 0;
  const st = loadStills();
  const lastChange = show?.lastUpdate ? Date.parse(show.lastUpdate) : NaN;
  const every = text(settings(req).updateEvery) || DEFAULT_UPDATE_EVERY;
  const schedule: Record<string, string> = {
    "15m": "Every 15 minutes",
    "30m": "Every 30 minutes",
    "60m": "Every hour",
    "12h": "Every 12 hours",
    daily: "Daily",
    weekly: "Weekly",
  };
  return ok({
    title: "One Pace",
    spec: {
      specVersion: 1,
      layout: "detail",
      header: [{ kind: "page-header", title: { $: "title" }, description: { $: "subtitle" } }],
      body: [
        {
          kind: "grid",
          blocks: [
            { kind: "stat-tile", iconKey: "film", accent: "primary", label: "$t:status_arcs", value: { $: "arcs" } },
            { kind: "stat-tile", iconKey: "list", accent: "primary", label: "$t:status_episodes", value: { $: "episodes" } },
            { kind: "stat-tile", iconKey: "image", accent: "primary", label: "$t:status_stills", value: { $: "stills" } },
          ],
        },
        {
          kind: "panel",
          title: "$t:status_catalogue",
          blocks: [
            { kind: "text", content: { $: "fetched" } },
            { kind: "text", content: { $: "changed" } },
            { kind: "text", content: { $: "schedule" } },
            { kind: "widget", widget: "ether.actionButton", props: { label: "$t:status_refresh", action: "refresh" } },
          ],
        },
      ],
    },
    data: {
      title: "One Pace",
      subtitle: "Every arc and episode from the OnePacerr API.",
      arcs: String(show?.arcs.length || 0),
      episodes: String(episodes),
      stills: String(Object.values(st.found).filter(([, path]) => path).length),
      fetched: "Last read from OnePacerr: " + formatTime(show?.checkedAt),
      changed: "OnePacerr's last change: " + formatTime(Number.isFinite(lastChange) ? lastChange : undefined),
      schedule: "Update catalogue: " + (schedule[every] || every),
    },
  });
}

// ---------- routes ----------

export function handle(req: Req): Res {
  const path = req.path || "";
  const body = bodyOf(req);
  currentSettings = settings(req);
  stillsDeadline = Date.now() + STILL_LOOKUP_BUDGET_MS;
  try {
    if (path === "/ether/configure") return ok({ errors: {} });
    if (path === "/ether/health") return ok({ status: "ok" });
    if (path === "/ether/test") {
      const show = loadShow();
      const episodes = show.arcs.reduce((n, a) => n + a.episodeCount, 0);
      return ok({ ok: true, message: `OnePacerr connected: ${show.arcs.length} arcs, ${episodes} episodes.` });
    }
    // "/ether/job/usenet": jobs started by 1.0.x.
    if (path === "/ether/job/search" || path === "/ether/job/usenet") return searchJob(body);
    if (path === "/ether/action/refresh") return refreshAction();
    if (path === "/ether/view/status") return statusView(req);

    const base = `/ether/v1/kinds/${KIND}/`;
    if (!path.startsWith(base)) return fail(404, "not_found", "Route not found.");
    const route = path.slice(base.length);

    if (route === "browse") return browse(req, body);
    if (route === "changes") return changes(req, body);
    if (route === "search") return search(req, body);
    if (route.startsWith("items/")) {
      const item = detail(req, decodeURIComponent(route.slice("items/".length)));
      return item ? ok(item) : fail(404, "not_found", "Item not found.");
    }
    if (route === "resolve") return resolve(req, body);
    return fail(404, "not_found", "Route not found.");
  } catch (e) {
    const message = String((e as Error)?.message || e);
    ether.log("One Pace: " + path + ": " + message);
    // Ether's code for a temporary upstream failure: the console shows the
    // reason, retries later, and doesn't count it toward switching the plugin off.
    return { status: 502, body: { error: { code: "upstream_unavailable", message: "One Pace data is unavailable: " + message, retryable: true } } };
  }
}

(globalThis as any).handle = handle;
