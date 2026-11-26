// One Pace catalogue for Ether.
//
// A content plugin with one pull-synced library: the One Pace show, its arcs
// as seasons (arc 0 is Specials), and their episodes. Metadata comes from the
// OnePacerr API (https://onepacerr.com/api/v1/docs). Episodes play from One
// Pace's own torrents: resolve hands Ether a `release` (magnet + the episode's
// file inside an arc bundle) and Ether's debrid pipeline opens it.
//
// The plugin's only outbound requests go to onepacerr.com. New arcs and
// episodes reach the library from its API on the catalogue schedule.
//
// Bundle torrents hold a whole arc, so each episode needs its file name. The
// API gives each file's CRC32 (which One Pace puts in its file names), info
// hash and magnet, but not the name. A torrent file list shipped with the
// plugin (data/filelists.json) names the files of bundles known at release;
// for anything newer, Ether's `release_files` query lists the torrent at play
// time and the file is matched on the API's CRC32.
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
// fetches itself, so the images can't ship inside the plugin. Poster links go
// through wsrv.nl, an image cache: it fetches each file from GitHub once and
// answers with "Cache-Control: public, max-age=31536000", so Ether keeps each
// poster in its disk cache and the plugin never contacts GitHub. `v` is the
// file's Git blob id, so a poster changed on GitHub gets a new link.
//
// `g` is the link generation. Plex apps cache posters by URL, including ones
// that failed to load, and Ether's Plex poster URL with overlays or a poster
// source on is derived from this link. Bumping it gives every poster a new
// Plex URL, so apps fetch it again instead of showing a cached blank. 2: posters
// were blank in Plex grids with Ether 0.3.21 and earlier.
const POSTER_GENERATION = 2;
const POSTER_FILE = (set: PosterSet, name: string, sha?: string) =>
  `https://wsrv.nl/?url=raw.githubusercontent.com/eltharynd/OnePacerr/main/posters/${set}/${encodeURIComponent(name)}&maxage=1y` +
  (sha && /^[0-9a-f]{7,40}$/.test(sha) ? `&v=${sha.slice(0, 12)}` : "") +
  `&g=${POSTER_GENERATION}`;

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

// ---------- time zone ----------
//
// Plugins run with a UTC clock and no Intl, and Ether doesn't tell them the
// server's time zone, so "Time zone" is a setting. Each zone has its standard
// offset (minutes east of UTC) and its daylight saving rule.
type DstRule = "none" | "us" | "eu" | "au" | "nz";
type Zone = { offset: number; dst: DstRule };
const ZONES: Record<string, Zone> = {
  UTC: { offset: 0, dst: "none" },
  "Pacific/Honolulu": { offset: -600, dst: "none" },
  "America/Anchorage": { offset: -540, dst: "us" },
  "America/Los_Angeles": { offset: -480, dst: "us" },
  "America/Denver": { offset: -420, dst: "us" },
  "America/Phoenix": { offset: -420, dst: "none" },
  "America/Chicago": { offset: -360, dst: "us" },
  "America/New_York": { offset: -300, dst: "us" },
  "America/Halifax": { offset: -240, dst: "us" },
  "America/Sao_Paulo": { offset: -180, dst: "none" },
  "Europe/London": { offset: 0, dst: "eu" },
  "Europe/Paris": { offset: 60, dst: "eu" },
  "Europe/Athens": { offset: 120, dst: "eu" },
  "Europe/Istanbul": { offset: 180, dst: "none" },
  "Europe/Moscow": { offset: 180, dst: "none" },
  "Africa/Lagos": { offset: 60, dst: "none" },
  "Africa/Johannesburg": { offset: 120, dst: "none" },
  "Asia/Dubai": { offset: 240, dst: "none" },
  "Asia/Karachi": { offset: 300, dst: "none" },
  "Asia/Kolkata": { offset: 330, dst: "none" },
  "Asia/Dhaka": { offset: 360, dst: "none" },
  "Asia/Bangkok": { offset: 420, dst: "none" },
  "Asia/Singapore": { offset: 480, dst: "none" },
  "Asia/Tokyo": { offset: 540, dst: "none" },
  "Australia/Brisbane": { offset: 600, dst: "none" },
  "Australia/Adelaide": { offset: 570, dst: "au" },
  "Australia/Sydney": { offset: 600, dst: "au" },
  "Pacific/Auckland": { offset: 720, dst: "nz" },
};

/** Day of the month of the n-th Sunday (n = -1: the last). */
function sunday(year: number, month: number, n: number): number {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month + 1, 0));
  return lastDay.getUTCDate() - lastDay.getUTCDay();
}

/** Whether daylight saving is in effect at UTC time t. */
function inDst(zone: Zone, t: number): boolean {
  const y = new Date(t).getUTCFullYear();
  // A local (standard or daylight) wall-clock time on the n-th Sunday, in UTC.
  const at = (month: number, n: number, hour: number, off: number) => Date.UTC(y, month, sunday(y, month, n), hour) - off * 60000;
  const std = zone.offset;
  switch (zone.dst) {
    case "us": // 2nd Sunday of March 02:00 to 1st Sunday of November 02:00, local
      return t >= at(2, 2, 2, std) && t < at(10, 1, 2, std + 60);
    case "eu": // last Sunday of March to last Sunday of October, 01:00 UTC
      return t >= at(2, -1, 1, 0) && t < at(9, -1, 1, 0);
    case "au": // 1st Sunday of October 02:00 to 1st Sunday of April 03:00, local
      return t >= at(9, 1, 2, std) || t < at(3, 1, 3, std + 60);
    case "nz": // last Sunday of September 02:00 to 1st Sunday of April 03:00, local
      return t >= at(8, -1, 2, std) || t < at(3, 1, 3, std + 60);
    default:
      return false;
  }
}

function timeZone(): Zone {
  return ZONES[text((currentSettings || {}).timeZone)] || ZONES.UTC;
}

/** The zone's offset from UTC at UTC time t, in ms. */
function offsetAt(zone: Zone, t: number): number {
  return (zone.offset + (inDst(zone, t) ? 60 : 0)) * 60000;
}

/** The UTC time of a wall-clock time in the zone (given as ms since the epoch, as if it were UTC). */
function localToUtc(zone: Zone, local: number): number {
  const guess = local - offsetAt(zone, local - zone.offset * 60000);
  return local - offsetAt(zone, guess);
}

/**
 * When the catalogue (metadata from onepacerr.com) is fetched again: "Update
 * catalogue" every 12 hours, daily or weekly, at "Update time" (an hour in
 * "Time zone", or any time). Returns the earliest time after a fetch at `at`
 * when the next one is due. With a set hour, the next fetch is the first slot
 * (that hour, and for 12 hours also 12 hours later) at least half a period on
 * (12 hours for weekly), so changing the hour never brings on two fetches
 * within half a period.
 */
function nextCatalogueUpdate(at: number): number {
  const s = currentSettings || {};
  const mode = text(s.updateEvery);
  const every = mode === "weekly" ? 7 * DAY_MS : mode === "12h" ? 12 * HOUR_MS : DAY_MS;
  const h = text(s.updateHour);
  if (!/^\d{1,2}$/.test(h) || Number(h) > 23) return at + every;
  const hour = Number(h);
  const slots = mode === "12h" ? [hour % 12, (hour % 12) + 12] : [hour];
  const earliest = at + every - Math.min(12 * HOUR_MS, every / 2);
  const zone = timeZone();
  const day0 = Math.floor((earliest + offsetAt(zone, earliest)) / DAY_MS) * DAY_MS - DAY_MS;
  for (let day = 0; day < 10; day++) {
    for (const slot of slots) {
      const t = localToUtc(zone, day0 + day * DAY_MS + slot * HOUR_MS);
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
  infoHash: string;
  magnet: string;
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
 * Torrent info hash -> the files inside it, from the list shipped with the
 * plugin. Torrents it doesn't know fall back to release_files at play time.
 */
function loadFileNames(): Record<string, NamedFile[]> {
  const files: Record<string, NamedFile[]> = {};
  for (const [hash, list] of Object.entries(bundledFiles?.files || {})) {
    if (!/^[0-9a-f]{40}$/.test(hash)) continue;
    files[hash] = list.filter((f) => f[0]).map(([name, crc]) => (crc ? { name, crc: crc.toUpperCase() } : { name }));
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
  if (!/^[0-9a-f]{40}$/.test(infoHash)) return undefined;
  const crc32 = (text(f.CRC32_inFileName) || text(f.CRC32)).toUpperCase();
  const out: StoredFile = {
    variant,
    crc32,
    infoHash,
    magnet: magnet || `magnet:?xt=urn:btih:${infoHash}`,
    bundle: !!f.partOfBundle,
  };
  if (typeof f.duration === "number" && f.duration > 0) out.durationSec = Math.round(f.duration);
  const crcs = [crc32, text(f.CRC32).toUpperCase()].filter(Boolean);
  const file = (names[infoHash] || []).find((n) => crcs.some((c) => n.crc === c || crcInName(n.name, c)));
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

/** The stored show, fetched again from the API on the catalogue schedule. */
function loadShow(): StoredShow {
  const stored = kvGet<StoredShow>("show");
  if (stored && catalogueFresh(stored.checkedAt)) return stored;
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

function showItem(show: StoredShow, posters: PosterMap | undefined): Record<string, any> {
  const dates = show.arcs.map((a) => a.released).filter((d): d is number => d !== undefined);
  const first = dates.length ? Math.min(...dates) : undefined;
  const item: Record<string, any> = {
    id: SHOW_ID,
    level: "show",
    title: show.title,
    sortTitle: "One Pace",
    summary: show.summary,
    playable: false,
    childCount: show.arcs.length,
    leafCount: show.arcs.reduce((n, a) => n + a.episodeCount, 0),
    fields: { genres: show.genres, contentRating: show.contentRating },
  };
  if (first !== undefined) {
    item.released = first;
    item.year = yearOf(first);
  }
  if (posters) item.art = [{ role: "poster", url: posters.show || fallbackShowPoster() }];
  return withEtag(item);
}

function arcItem(a: StoredArc, posters: PosterMap | undefined): Record<string, any> {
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
    childCount: a.episodeCount,
    leafCount: a.episodeCount,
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

// Episodes have no images of their own: OnePacerr has none, and onepace.net's
// episode stills have no API. Ether only draws its generated artwork for
// movies and shows, so each episode gets a 16:9 image cut from the top of its
// arc's poster (the artwork panel, above the title), by the same wsrv.nl
// image cache as the posters.
const RESOLVE_TTL_SEC = 15 * 60;

const STILL_CROP = "&w=1280&h=720&fit=cover&a=top&output=jpg&q=85";

/** An episode's image: its arc's poster, or the show's, cropped to 16:9. */
function episodeStill(posters: PosterMap | undefined, arc: number): string | undefined {
  if (!posters) return undefined;
  return (posters.arcs[String(arc)] || posters.show || fallbackShowPoster()) + STILL_CROP;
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
    hints: { arc, episode: e.episode, files: e.files },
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
    return [showItem(loadShow(), postersFor(req))];
  }
  if (parentId === SHOW_ID) {
    const posters = postersFor(req);
    return loadShow().arcs.map((a) => arcItem(a, posters));
  }
  const m = /^arc-(\d+)$/.exec(parentId);
  if (m) {
    const arc = Number(m[1]);
    const still = episodeStill(postersFor(req), arc);
    return loadEpisodes(arc).map((e) => episodeItem(arc, e, still));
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
    const e = loadEpisodes(arc).find((x) => x.episode === ep);
    return e ? episodeItem(arc, e, episodeStill(postersFor(req), arc)) : undefined;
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
    const all = loadShow().arcs.flatMap((a) => childrenOf(req, arcId(a.arc)));
    return page(all, body);
  }
  if (level && level !== levelFor(parentId)) return page([], body);
  return page(childrenOf(req, parentId), body);
}

// ---------- playback ----------

type ReleaseFile = { index: number; path: string; size?: number };

/**
 * Finds an episode's file inside a bundle torrent with Ether's release_files
 * query, by the CRC32 in its name. File lists are kept in KV per torrent.
 */
function findInRelease(f: StoredFile): { file?: string; fileIndex?: number } | undefined {
  const key = `release:${f.infoHash}`;
  let files = kvGet<ReleaseFile[]>(key);
  // A torrent's file list never changes: kept for good once known, and
  // asked for at most once a day until then.
  if (!files) {
    if (!dailyGate(key, true)) return undefined;
    try {
      const candidates = ether.sources.resolve({ kind: "release_files", infoHash: f.infoHash, magnet: f.magnet });
      const list = Array.isArray(candidates) ? candidates : candidates?.candidates || [];
      files = (list[0]?.files || []).map((x: any) => ({ index: Number(x.index), path: text(x.path), size: x.size }));
      if (files && files.length) {
        kvPut(key, files);
        dailyDone(key);
      }
    } catch (e) {
      ether.log(`One Pace: could not list files of ${f.infoHash}: ` + String((e as Error).message || e));
      return undefined;
    }
  }
  const hit = (files || []).find((x) => crcInName(basename(x.path), f.crc32));
  return hit ? { file: basename(hit.path), fileIndex: hit.index } : undefined;
}

function sourceFor(f: StoredFile, allowLookup: boolean): Record<string, any> | undefined {
  const release: Record<string, unknown> = { magnet: f.magnet, infoHash: f.infoHash };
  if (f.bundle) {
    if (f.file) {
      release.file = f.file;
    } else {
      const found = allowLookup ? findInRelease(f) : undefined;
      if (!found) return undefined;
      if (found.file) release.file = found.file;
      else release.fileIndex = found.fileIndex;
    }
  } else if (f.file) {
    release.file = f.file;
  }
  const name = text(release.file).toLowerCase();
  const source: Record<string, any> = {
    id: f.variant,
    label: `One Pace ${VARIANT_LABEL[f.variant].toLowerCase()}`,
    pattern: "release",
    mime: name.endsWith(".mp4") || name.endsWith(".m4v") ? "video/mp4" : "video/x-matroska",
    release,
  };
  if (f.durationSec) source.durationSec = f.durationSec;
  return source;
}

// ---------- Usenet ----------
//
// One Pace posts no NZBs itself, so releases are found with the owner's
// indexers (Ether's indexer_search). That search is too slow for the 5 s
// resolve budget, so the first play of an arc answers "pending" and starts
// the preparation job /ether/job/usenet, which searches once for the whole
// arc and keeps what it finds in KV. Later plays of any episode in the arc
// read that cache and resolve at once.
//
// An NZB matches an episode when its title or one of its files (or a file
// inside a posted archive) carries the episode's CRC32 as "[ABCD1234]", or
// is named exactly like the episode's torrent file.

type SourceMode = "usenet_first" | "torrent_first" | "usenet" | "torrent";
type NzbFile = { index: number; path: string; size?: number; sizeApproximate?: boolean; members?: Array<{ path: string }> };
type FoundNzb = { candidate: Record<string, any>; title: string; files?: NzbFile[] };
type UsenetCache = { at: number; nzbs: FoundNzb[]; error?: string };

// A search that has not produced a cache entry after this long is given up
// on for this play, so a slow, stuck or refused job never blocks torrents.
const USENET_WAIT_MS = 18 * 1000;
const USENET_ONLY_WAIT_MS = 3 * 60 * 1000;
// release_files fetches the NZB through its indexer, which counts against
// the indexer's API limit; only this many bundles are opened per arc.
const MAX_NZB_LISTINGS = 4;
const MAX_QUERIES = 3;

function sourceMode(req: Req): SourceMode {
  const v = text(settings(req).sources);
  return v === "torrent_first" || v === "usenet" || v === "torrent" ? v : "usenet_first";
}

// "usenet2:" (1.7.0): earlier versions skipped posts titled without "One Pace"
// and older encodes, so their per-arc results are searched again once.
const usenetKey = (arc: number) => `usenet2:arc:${arc}`;

/**
 * An indexer result's NZB reference. Ether 0.3.22 and later give an opaque
 * `nzbRef` (and mirror it in the deprecated `nzbUrl` as "ether-nzb:…");
 * earlier versions give only a key-less `nzbUrl` link.
 */
function nzbRefOf(c: Record<string, any> | undefined): string {
  if (typeof c?.nzbRef === "string" && c.nzbRef) return c.nzbRef;
  return typeof c?.nzbUrl === "string" ? c.nzbUrl : "";
}

/** The release a Usenet source plays: the NZB reference, and the candidate so Ether grabs it through its indexer. */
function nzbRelease(c: Record<string, any>): Record<string, unknown> {
  const release: Record<string, unknown> = { candidate: c };
  if (typeof c.nzbRef === "string" && c.nzbRef) release.nzbRef = c.nzbRef;
  else release.nzbUrl = c.nzbUrl;
  return release;
}

function usenetCache(arc: number): UsenetCache | undefined {
  const c = kvGet<UsenetCache>(usenetKey(arc));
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

/** The torrent's display name from its magnet, without bracket tags, e.g. "Romance Dawn" or "Onigashima Paced Full Batch". */
function magnetName(magnet: string): string {
  const m = /[?&]dn=([^&]*)/.exec(magnet);
  if (!m) return "";
  let dn = "";
  try {
    dn = decodeURIComponent(m[1].replace(/\+/g, " "));
  } catch {
    return "";
  }
  // Community batches name themselves in a tag: "[Shaved Egghead + Kuma Cut] One Piece - S22E42-E70".
  const batch = /\[([^\]]*\b(paced|shaved)\b[^\]]*)\]/i.exec(dn);
  if (batch) return batch[1].replace(/[^\w\s'-]+/g, " ").replace(/\s+/g, " ").trim();
  return (
    dn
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
 * Usenet posts often carry older encodes whose CRC32 the API no longer lists,
 * so this is the fallback when the CRC32 doesn't match.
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

type NzbMatch = { file?: string; fileHint?: string; size?: number; sizeApproximate?: boolean };

/** The file of an NZB that is this episode version: by CRC32 or exact torrent file name, else by name. */
function matchNzbFile(nzb: FoundNzb, f: StoredFile, ref?: EpisodeRef, exactOnly = false): NzbMatch | undefined {
  const hit = (name: string) => crcInName(basename(name), f.crc32) || (!!f.file && basename(name) === f.file);
  const named = (name: string) => !exactOnly && !!ref && VIDEO_RE.test(name) && namesEpisode(name, ref) && namedVariant(name, nzb.title, ref) === f.variant;
  if (!nzb.files) return hit(nzb.title) || named(nzb.title + ".mkv") ? {} : undefined;
  for (const test of [hit, named]) {
    for (const x of nzb.files) {
      if (test(x.path)) return { file: x.path, size: x.size, sizeApproximate: x.sizeApproximate };
      const member = (x.members || []).find((mm) => test(mm.path));
      if (member) return { file: x.path, fileHint: member.path };
    }
  }
  // A single-file post named for this episode.
  if ((hit(nzb.title) || named(nzb.title + ".mkv")) && nzb.files.length <= 3) return {};
  return undefined;
}

/** What name matching needs to know about an episode. */
function episodeRef(arc: number, episode: number | undefined): EpisodeRef | undefined {
  if (episode === undefined) return undefined;
  const arcInfo = loadShow().arcs.find((a) => a.arc === arc);
  const e = loadEpisodes(arc).find((x) => x.episode === episode);
  if (!arcInfo || !e) return undefined;
  return { arcTitle: arcInfo.title, episode, hasExtended: e.files.some((f) => f.variant === "extended") };
}

function usenetSourcesFor(arc: number, files: StoredFile[], episode?: number): Record<string, any>[] {
  const cache = usenetCache(arc) || kvGet<UsenetCache>(usenetKey(arc));
  const ref = episodeRef(arc, episode);
  const out: Record<string, any>[] = [];
  for (const f of files) {
    // A post with the API's CRC32 or exact file name wins over one matched
    // only by name (often an older encode), wherever it is in the results.
    const nzbs = cache?.nzbs || [];
    let best: { nzb: FoundNzb; m: NzbMatch } | undefined;
    for (const exactOnly of [true, false]) {
      for (const nzb of nzbs) {
        const m = matchNzbFile(nzb, f, ref, exactOnly);
        if (m) {
          best = { nzb, m };
          break;
        }
      }
      if (best) break;
    }
    if (best) {
      const { nzb, m } = best;
      const release = nzbRelease(nzb.candidate);
      if (m.file) release.file = m.file;
      if (m.fileHint) release.fileHint = m.fileHint;
      const name = (m.fileHint || m.file || f.file || "").toLowerCase();
      const source: Record<string, any> = {
        id: `usenet-${f.variant}`,
        label: `One Pace ${VARIANT_LABEL[f.variant].toLowerCase()}`,
        pattern: "release",
        mime: name.endsWith(".mp4") || name.endsWith(".m4v") ? "video/mp4" : "video/x-matroska",
        release,
      };
      if (m.size) source.size = m.size;
      if (m.size && m.sizeApproximate) source.sizeApproximate = true;
      if (f.durationSec) source.durationSec = f.durationSec;
      out.push(source); // one NZB per version
    }
  }
  return out;
}

/**
 * Searches TV categories; when that finds no NZB and `widen` is set, searches
 * again without a category (some indexers file One Pace elsewhere).
 */
function searchIndexers(query: string, widen: boolean): Record<string, any>[] {
  const run = (category?: string) => {
    const q: Record<string, unknown> = { kind: "indexer_search", query };
    if (category) q.category = category;
    const r = ether.sources.resolve(q);
    return (Array.isArray(r) ? r : r?.candidates || []) as Record<string, any>[];
  };
  let found: Record<string, any>[] = [];
  try {
    found = run("tv");
  } catch (e) {
    ether.log(`One Pace: Usenet search "${query}" in TV failed: ` + String((e as Error).message || e));
  }
  if (widen && !found.some((c) => nzbRefOf(c))) {
    try {
      found = found.concat(run());
    } catch (e) {
      ether.log(`One Pace: Usenet search "${query}" failed: ` + String((e as Error).message || e));
    }
  }
  return found.filter((c) => nzbRefOf(c));
}

/** Searches the owner's indexers for one arc and stores what matches its episodes. */
function discoverUsenet(arc: number): UsenetCache {
  const show = loadShow();
  const arcInfo = show.arcs.find((a) => a.arc === arc);
  const episodes = loadEpisodes(arc);
  const files = episodes.flatMap((e) => e.files);
  const crcs = files.map((f) => f.crc32).filter(Boolean);

  // "One Pace Romance Dawn", then the arc's torrent names.
  const queries: string[] = [];
  const addQuery = (q: string) => {
    const n = norm(q);
    if (n && !queries.some((x) => norm(x) === n)) queries.push(q);
  };
  if (arcInfo) addQuery(`One Pace ${arcInfo.title}`);
  for (const f of files) {
    const dn = magnetName(f.magnet);
    if (dn && !/^one pace$/i.test(dn)) addQuery(/one pace|paced|shaved/i.test(dn) ? dn : `One Pace ${dn}`);
  }

  // Keys a release title must contain (every word of one of them). Posts are
  // often titled without "One Pace" ("[69-95] Arlong Park - Extended Cut
  // [En Sub][1080p]"): the search already asked for One Pace, and files are
  // matched by CRC32 or One Pace's own file naming.
  const keys = queries.map((q) => q.replace(/\b(one pace|full batch|batch|1080p|720p|480p)\b/gi, " ")).filter((k) => norm(k));

  const seen = new Set<string>();
  const candidates: Record<string, any>[] = [];
  let lastError = "";
  for (const [i, q] of queries.slice(0, MAX_QUERIES).entries()) {
    try {
      for (const c of searchIndexers(q, i === 0)) {
        const title = text(c.title);
        const ref = nzbRefOf(c);
        if (seen.has(ref)) continue;
        const named = crcs.some((crc) => crcInName(title, crc));
        if (!named && !keys.some((k) => containsWords(title, k))) continue;
        seen.add(ref);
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

  const nzbs: FoundNzb[] = [];
  // Posts named for one episode (by CRC32, or "Arlong Park 01") need no listing.
  const bundles: Record<string, any>[] = [];
  const bundleTitles = new Set<string>();
  for (const c of candidates) {
    const title = text(c.title);
    if (crcs.some((crc) => crcInName(title, crc)) || refs.some((r) => namesEpisode(title, r))) nzbs.push({ candidate: c, title });
    else if (!bundleTitles.has(norm(title))) {
      // The same post on several indexers is listed once.
      bundleTitles.add(norm(title));
      bundles.push(c);
    }
  }
  // Prefer 1080p, then the bigger (more complete) bundle. When the arc has
  // extended cuts, half the listings go to extended-cut posts
  // ("Arlong Park - Extended Cut"), so both versions can be found.
  bundles.sort((a, b) => Number(/1080/.test(text(b.title))) - Number(/1080/.test(text(a.title))) || (Number(b.size) || 0) - (Number(a.size) || 0));
  const extendedPosts = bundles.filter((c) => EXTENDED_RE.test(text(c.title)));
  const standardPosts = bundles.filter((c) => !EXTENDED_RE.test(text(c.title)));
  let toList = standardPosts.slice(0, MAX_NZB_LISTINGS);
  if (arcHasExtended && extendedPosts.length) {
    const ext = extendedPosts.slice(0, MAX_NZB_LISTINGS / 2);
    toList = standardPosts.slice(0, MAX_NZB_LISTINGS - ext.length).concat(ext);
    if (toList.length < MAX_NZB_LISTINGS) toList = toList.concat(extendedPosts.slice(ext.length, ext.length + MAX_NZB_LISTINGS - toList.length));
  } else if (toList.length < MAX_NZB_LISTINGS) {
    toList = toList.concat(extendedPosts.slice(0, MAX_NZB_LISTINGS - toList.length));
  }
  for (const c of toList) {
    try {
      const r = ether.sources.resolve({ kind: "release_files", candidate: c });
      const list = (Array.isArray(r) ? r : r?.candidates || []) as Record<string, any>[];
      const nzbFiles: NzbFile[] = (list[0]?.files || []).map((x: any) => {
        const out: NzbFile = { index: Number(x.index), path: text(x.path) };
        if (typeof x.size === "number") out.size = x.size;
        if (x.sizeApproximate) out.sizeApproximate = true;
        if (Array.isArray(x.members) && x.members.length) out.members = x.members.map((m: any) => ({ path: text(m.path) }));
        return out;
      });
      const found: FoundNzb = { candidate: c, title: text(c.title), files: nzbFiles };
      if (episodes.some((e, i) => e.files.some((f) => matchNzbFile(found, f, refs[i])))) nzbs.push(found);
    } catch (e) {
      lastError = String((e as Error).message || e);
      ether.log(`One Pace: could not list NZB "${text(c.title)}": ` + lastError);
    }
  }

  const cache: UsenetCache = { at: Date.now(), nzbs };
  if (!nzbs.length && lastError) cache.error = lastError;
  kvPut(usenetKey(arc), cache);
  ether.log(`One Pace: arc ${arc}: ${nzbs.length} Usenet releases from ${candidates.length} search results`);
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

/** The resolver preparation job: Ether hands back the original resolve body. */
function usenetJob(body: any): Res {
  const arc = arcOf(body.item);
  if (arc === undefined) return ok({ done: true });
  // One search per arc per day, even when several plays ask at once.
  if (!usenetCache(arc) && dailyGate(`usenet2:${arc}`, true)) {
    discoverUsenet(arc);
    dailyDone(`usenet2:${arc}`);
  }
  return ok({ done: true });
}

// ---------- resolve ----------

function resolve(req: Req, body: any): Res {
  const item = body.item || {};
  let files: StoredFile[] = Array.isArray(item.hints?.files) ? item.hints.files : [];
  // Stale or missing hints: read the episode again from the store.
  if (!files.length) {
    const m = /^ep-(\d+)-(\d+)$/.exec(text(item.id));
    if (m) files = loadEpisodes(Number(m[1])).find((e) => e.episode === Number(m[2]))?.files || [];
  }
  if (!files.length) return fail(404, "no_release", "One Pace has not released a file for this episode yet.");

  const preferred = text(settings(req).version) === "extended" ? "extended" : "standard";
  const order = (v: Variant) => (v === preferred ? 0 : v === "standard" ? 1 : 2);
  const sorted = files.slice().sort((a, b) => order(a.variant) - order(b.variant));
  const wanted = text(body.source);
  const mode = sourceMode(req);
  const arc = arcOf(item);

  // Usenet: wait for the arc's search on its first play.
  let usenet: Record<string, any>[] = [];
  if (mode !== "torrent" && arc !== undefined && (!wanted || wanted.startsWith("usenet-"))) {
    if (!usenetCache(arc)) {
      const askedKey = `usenet2:asked:${arc}`;
      const asked = kvGet<number>(askedKey);
      // Ether retries a pending play for 25 s. With torrents allowed, give up
      // on Usenet inside that window; Usenet only keeps the viewer waiting.
      const wait = mode === "usenet" ? USENET_ONLY_WAIT_MS : USENET_WAIT_MS;
      if (!asked || Date.now() - asked > DAY_MS) {
        kvPut(askedKey, Date.now());
        return ok({ pending: true, retryInMs: 3000, job: "/ether/job/usenet" });
      }
      if (Date.now() - asked < wait) return ok({ pending: true, retryInMs: 3000, job: "/ether/job/usenet" });
      // The search is taking too long: go on without it this time.
    }
    usenet = usenetSourcesFor(arc, sorted, episodeOf(item));
  }

  const torrents: Record<string, any>[] = [];
  if (mode !== "usenet" && (!wanted || !wanted.startsWith("usenet-"))) {
    for (const f of sorted) {
      if (wanted && f.variant !== wanted) continue;
      // Only the first torrent source may spend time listing a bundle's
      // files, and not when Usenet already has the episode.
      const s = sourceFor(f, torrents.length === 0 && usenet.length === 0);
      if (s) torrents.push(s);
    }
  }

  // The preferred version comes first whatever it plays from; within a
  // version, "Play from" decides between Usenet and torrents. Ether tries the
  // sources in this order.
  const usenetFirst = mode === "usenet_first" || mode === "usenet";
  const variantOf = (s: Record<string, any>) => String(s.id).replace(/^usenet-/, "") as Variant;
  const rank = (s: Record<string, any>) => order(variantOf(s)) * 2 + (String(s.id).startsWith("usenet-") === usenetFirst ? 0 : 1);
  let sources = usenet.concat(torrents).sort((a, b) => rank(a) - rank(b));
  if (wanted) sources = sources.filter((s) => s.id === wanted);
  if (!sources.length) {
    if (mode === "usenet") {
      return fail(404, "no_usenet_release", "Your indexers have no Usenet release of this episode. Torrents are turned off in this plugin's settings.");
    }
    return fail(
      404,
      "file_unknown",
      "This episode is inside an arc bundle whose file list is not known yet. Try again after your debrid service has the torrent.",
    );
  }
  // Ether keeps a resolved list (and the source that played) until it
  // expires. Resolving again only reads KV, so a short life lets a changed
  // "Preferred version" or "Play from" reach the next play quickly.
  return ok({ sources, ttlSec: RESOLVE_TTL_SEC });
}

// ---------- routes ----------

export function handle(req: Req): Res {
  const path = req.path || "";
  const body = bodyOf(req);
  currentSettings = settings(req);
  try {
    if (path === "/ether/configure") return ok({ errors: {} });
    if (path === "/ether/health") return ok({ status: "ok" });
    if (path === "/ether/test") {
      const show = loadShow();
      const episodes = show.arcs.reduce((n, a) => n + a.episodeCount, 0);
      return ok({ ok: true, message: `OnePacerr connected: ${show.arcs.length} arcs, ${episodes} episodes.` });
    }
    if (path === "/ether/job/usenet") return usenetJob(body);

    const base = `/ether/v1/kinds/${KIND}/`;
    if (!path.startsWith(base)) return fail(404, "not_found", "Route not found.");
    const route = path.slice(base.length);

    if (route === "browse") return browse(req, body);
    if (route === "changes") return fail(404, "not_found", "No change feed; Ether re-walks the catalogue.");
    if (route.startsWith("items/")) {
      const item = detail(req, decodeURIComponent(route.slice("items/".length)));
      return item ? ok(item) : fail(404, "not_found", "Item not found.");
    }
    if (route === "resolve") return resolve(req, body);
    return fail(404, "not_found", "Route not found.");
  } catch (e) {
    const message = String((e as Error)?.message || e);
    ether.log("One Pace: " + path + ": " + message);
    return fail(502, "upstream", "One Pace data is unavailable: " + message);
  }
}

(globalThis as any).handle = handle;
