// Offline tests: the handler runs against recorded OnePacerr data (Specials,
// Romance Dawn, and two Wano episodes) with a mocked `ether` host.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: plain ES module
import { buildFileLists } from "../scripts/data-format.mjs";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

let routes: Record<string, () => { status: number; body: string }>;
let kv: Map<string, string>;
let fetched: string[];
let settings: Record<string, unknown>;
let releaseFiles: (q: any) => any;
// Ether's catalogue as the plugin sees it: catalog.get by key.
let catalogGet: (id: string) => any;
let catalogCalls: string[];

const json = (body: unknown) => () => ({ status: 200, body: JSON.stringify(body) });
const file = (name: string) => () => ({ status: 200, body: fixture(name) });

// The link the plugin gives Ether for a poster: the file on GitHub.
const poster = (set: string, file: string, sha?: string) =>
  `https://raw.githubusercontent.com/eltharynd/OnePacerr/main/posters/${set}/${file}?` + (sha ? `v=${sha.slice(0, 12)}&` : "") + "g=2";
// The link for an episode's arc poster crop: the same file, cut by the wsrv.nl image cache.
const posterCropped = (set: string, file: string, crop: string) =>
  `https://wsrv.nl/?url=raw.githubusercontent.com/eltharynd/OnePacerr/main/posters/${set}/${file}&maxage=1y&g=2` + crop;

// The lists shipped with the plugin, built from the recorded one-pace-api
// files the same way scripts/update-data.mjs builds data/.
const FIXTURE_FILES = buildFileLists(JSON.parse(fixture("magnetURIs.json")), [JSON.parse(fixture("onigashima.json")), JSON.parse(fixture("shaved.json"))]);
const names = (list: string[]) => list.map((name) => ({ name }));
const FIXTURE_POSTERS = {
  official: names(["poster.png", "Season01.png", "Season35.jpg"]),
  piratezekk: names(["poster.png", "Season00.png", "Season01.png", "Season35.png"]),
  mizzoufan523: names(["Season01.png", "Season35.png"]),
};

// A controllable clock, so tests can step through days.
const realNow = Date.now;
let offset = 0;
Date.now = () => realNow() + offset;
const advance = (ms: number) => void (offset += ms);

function reset() {
  offset = 0;
  kv = new Map();
  fetched = [];
  catalogCalls = [];
  catalogGet = () => {
    throw new Error("not found");
  };
  settings = { sources: "torrent" };
  releaseFiles = () => {
    throw new Error("release_files not expected");
  };
  routes = {
    "https://onepacerr.com/api/v1/metadata": file("metadata.json"),
    // The fixture's lastUpdate: nothing has changed.
    "https://onepacerr.com/api/v1/metadata/update": () => ({ status: 200, body: "2026-11-23T22:41:29.612Z" }),
  };
}

(globalThis as any).ether = {
  log: () => {},
  // Most tests list placeholder episodes, so they're shown unless a test says otherwise.
  settings: { get: () => ({ placeholders: "show", ...settings }) },
  kv: {
    get: (k: string) => kv.get(k) ?? null,
    put: (k: string, v: string) => void kv.set(k, v),
    delete: (k: string) => void kv.delete(k),
  },
  http: {
    fetch: ({ url }: { url: string }) => {
      fetched.push(url);
      const r = routes[url];
      return r ? r() : { status: 404, body: "" };
    },
  },
  sources: { resolve: (q: any) => releaseFiles(q) },
  catalog: {
    get: (id: string) => {
      catalogCalls.push(id);
      return catalogGet(id);
    },
  },
};

const { handle, setBundledData } = await import("../src/plugin.ts");
const fixtureBundled = () => setBundledData({ files: FIXTURE_FILES }, { posters: FIXTURE_POSTERS });
const call = (path: string, body: unknown = {}) => handle({ method: "POST", path, body }) as { status: number; body: any };
const browse = (body: unknown) => call("/ether/v1/kinds/onepace/browse", body);
const resolve = (item: unknown, extra: Record<string, unknown> = {}) =>
  call("/ether/v1/kinds/onepace/resolve", { libraryKey: "lib", item, ...extra });
const episode = (arc: number, ep: number) =>
  browse({ parentId: `arc-${arc}` }).body.items.find((i: any) => i.index === ep);

beforeEach(() => {
  reset();
  fixtureBundled();
});

test("root browse returns the One Pace show", () => {
  const res = browse({ level: "show" });
  assert.equal(res.status, 200);
  assert.equal(res.body.items.length, 1);
  const show = res.body.items[0];
  assert.equal(show.id, "one-pace");
  assert.equal(show.title, "One Pace");
  assert.equal(show.childCount, 3);
  assert.equal(show.leafCount, 16);
  assert.deepEqual(show.fields.contentRating, "TV-14");
  assert.ok(show.fields.genres.includes("Adventure"));
  assert.equal(show.art[0].url, poster("piratezekk", "poster.png"));
  assert.ok(show.etag);
});

test("arcs are seasons in arc order, with Specials as 0", () => {
  const arcs = browse({ parentId: "one-pace", level: "arc" }).body.items;
  assert.deepEqual(arcs.map((a: any) => [a.id, a.index, a.title]), [
    ["arc-0", 0, "Specials"],
    ["arc-1", 1, "Romance Dawn"],
    ["arc-35", 35, "Wano"],
  ]);
  const dawn = arcs[1];
  assert.equal(dawn.parentId, "one-pace");
  assert.equal(dawn.fields.saga, "East Blue");
  assert.equal(dawn.fields.status, "Complete");
  assert.equal(dawn.fields.mangaChapters, "1 - 7");
  assert.equal(dawn.year, 2025);
  assert.ok(dawn.art);
  assert.equal(arcs[2].fields.status, "In progress");
});

// ---------- indexers ----------

const BUNDLE = { title: "[One Pace][1-7] Romance Dawn [1080p]", nzbUrl: "https://indexer.example/getnzb/bundle", indexerId: "7", indexer: "Example", size: 5e9 };
const SINGLE = { title: "[One Pace][1] Romance Dawn 01 [1080p][E5F09F49]", nzbUrl: "https://indexer.example/getnzb/ep1", indexerId: "7", indexer: "Example", size: 1e9 };
const JUNK = { title: "One Piece Film Red 2022 1080p", nzbUrl: "https://indexer.example/getnzb/junk", indexerId: "7" };
// One Pace's Romance Dawn torrent, as a torrent indexer returns it.
const TORRENT = {
  title: "[One Pace][1-7] Romance Dawn [1080p]",
  torrentRef: "ref-torrent-dawn",
  infoHash: "cdab4a928dbbff643bbe5531f216eb36a60c85af",
  magnet: "magnet:?xt=urn:btih:cdab4a928dbbff643bbe5531f216eb36a60c85af",
  indexerId: "9",
  indexer: "Torrents",
};

/**
 * A fake indexer: `results` maps a query to its search results (NZBs and
 * torrents), `listings` an NZB reference or torrent hash to its files.
 */
function indexers(results: Record<string, any[]>, listings: Record<string, any[]> = {}) {
  const calls: any[] = [];
  releaseFiles = (q) => {
    calls.push(q);
    if (q.kind === "indexer_search") return { candidates: results[q.query] || [] };
    if (q.kind === "release_files" && q.candidate) {
      const c = q.candidate;
      return { candidates: [{ ...c, files: listings[c.nzbRef || c.nzbUrl || c.infoHash] || [] }] };
    }
    throw new Error("unexpected " + q.kind);
  };
  return calls;
}
const usenet = indexers;

const runJob = (item: unknown) => call("/ether/job/search", { libraryKey: "lib", item });

/** A first play: pending while the arc's search runs, then the answer. */
function play(item: any, extra: Record<string, unknown> = {}) {
  const first = resolve(item, extra);
  if (!first.body?.pending) return first;
  runJob(item);
  return resolve(item, extra);
}

test("episodes carry their file and torrent names, but no torrent hash or link", () => {
  const ep = episode(1, 1);
  assert.equal(ep.id, "ep-1-1");
  assert.equal(ep.parentId, "arc-1");
  assert.equal(ep.title, "Romance Dawn, the Dawn of an Adventure");
  assert.equal(ep.playable, true);
  assert.equal(ep.fields.durationSec, 1077);
  const [f] = ep.hints.files;
  assert.equal(f.release, "[One Pace][1-7] Romance Dawn [1080p]");
  assert.equal(f.bundle, true);
  assert.match(f.file, /\[E5F09F49\]\.mkv$/);
  const all = JSON.stringify(browse({ level: "episode", limit: 100 }).body);
  assert.ok(!/magnet|btih|infoHash/i.test(all));
  assert.ok(!all.includes("cdab4a928dbbff643bbe5531f216eb36a60c85af"));
});

test("the shipped file lists are keyed by torrent name and hold no hashes or links", () => {
  const data = readFileSync(new URL("../data/filelists.json", import.meta.url), "utf8");
  assert.ok(!/magnet|btih|\b[0-9a-f]{40}\b/i.test(data));
  assert.ok(JSON.parse(data).files["[One Pace][96-100] Loguetown [1080p]"]);
});

test("a torrent plays only when the owner's indexers find it", () => {
  // No indexer has it: nothing to play.
  indexers({});
  const res = play(episode(1, 2));
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, "no_release_found");
});

test("One Pace's own torrent from the owner's indexer plays with the bundle file selected", () => {
  const calls = indexers({ "One Pace Romance Dawn": [TORRENT, JUNK] });
  const ep = episode(1, 2);
  assert.deepEqual(resolve(ep).body, { pending: true, retryInMs: 3000, job: "/ether/job/search" });
  assert.deepEqual(runJob(ep).body, { done: true });
  const res = resolve(ep);
  assert.equal(res.status, 200);
  const [src] = res.body.sources;
  assert.equal(src.pattern, "release");
  assert.equal(src.id, "standard");
  assert.equal(src.mime, "video/x-matroska");
  // Ether plays the indexer's own result.
  assert.equal(src.release.candidate.indexerId, "9");
  assert.equal(src.release.torrentRef, "ref-torrent-dawn");
  assert.equal(src.release.infoHash, TORRENT.infoHash);
  assert.equal(src.release.magnet, TORRENT.magnet);
  assert.match(src.release.file, /\[A465972A\]\.mkv$/);
  // The torrent's files are known from the shipped list: no listing.
  assert.equal(calls.filter((q) => q.kind === "release_files").length, 0);
});

test("the torrent is recognised by its info hash when an indexer names it differently", () => {
  indexers({ "One Pace Romance Dawn": [{ ...TORRENT, title: "One Pace - Romance Dawn (1-7) 1080p" }] });
  assert.match(play(episode(1, 3)).body.sources[0].release.file, /\[2DEB2701\]\.mkv$/);
});

test("a play never waits for the catalogue to be read again", () => {
  settings = { sources: "torrent", updateEvery: "daily" };
  indexers({ "One Pace Romance Dawn": [TORRENT] });
  const ep = episode(1, 2);
  play(ep);
  // The catalogue is due for its update, but a play reads only what's stored.
  advance(DAY + 1000);
  const before = fetched.length;
  assert.equal(resolve(ep).status, 200);
  assert.equal(fetched.length, before);
});

test("the search stops once every episode has an exact match of each kind", () => {
  // Only torrent indexers: One Pace's own torrent matches all of Romance Dawn on the first query.
  const calls = indexers({ "One Pace Romance Dawn": [TORRENT] });
  const searched = withIndexers(["torznab"]);
  play(episode(1, 2));
  assert.deepEqual([...new Set(searched.map((q) => q.query))], ["One Pace Romance Dawn"]);
  assert.ok(calls.length > 0);
});

test("a search keeps going when some episodes still have no exact match", () => {
  // Wano 01 has a post titled with its CRC32; the Onigashima batch episode doesn't.
  indexers({ "One Pace Wano": [{ title: "[One Pace][909-910] Wano 01 [1080p][F15AFDE0]", nzbRef: "ref-wano-01", indexerId: "7" }] });
  const searched = withIndexers(["newznab"]);
  play(episode(35, 1));
  assert.deepEqual([...new Set(searched.map((q) => q.query))].slice(0, 2), ["One Pace Wano", "Onigashima Paced - Full Batch"]);
});

test("a stored listing keeps only the files that could be the arc's episodes", () => {
  settings = { sources: "usenet_first" };
  const junk = Array.from({ length: 50 }, (_, i) => ({ index: 10 + i, path: `extras/sample ${i}.nfo`, size: 1 }));
  indexers(
    { "One Pace Romance Dawn": [BUNDLE] },
    { [BUNDLE.nzbUrl]: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }, ...junk] },
  );
  const res = play(episode(1, 2));
  assert.equal(res.body.sources[0].release.file, "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv");
  const stored = JSON.parse(kv.get("search3:arc:1") as string);
  assert.deepEqual(stored.found[0].files.map((f: any) => f.path), ["[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv"]);
});

test("Onigashima batch files are named from the shipped list (onigashima.json)", () => {
  const ep = episode(35, 64);
  assert.equal(ep.hints.files[0].file, "[1015-1017] Onigashima 30 - This is Otama!!.mp4");
  indexers({ "Onigashima Paced - Full Batch": [{ title: "Onigashima Paced - Full Batch", torrentRef: "ref-oni", indexerId: "9" }] });
  const res = play(ep);
  assert.equal(res.status, 200);
  assert.equal(res.body.sources[0].mime, "video/mp4");
  assert.equal(res.body.sources[0].release.file, "[1015-1017] Onigashima 30 - This is Otama!!.mp4");
});

test("episodes with no released file are marked unavailable", () => {
  const ep = episode(0, 1);
  assert.equal(ep.playable, false);
  assert.equal(ep.unavailable.code, "no_release");
  assert.equal(resolve(ep).status, 404);
});

test("a single-file torrent needs no file selector", () => {
  const ep = episode(35, 1);
  assert.equal(ep.hints.files[0].bundle, false);
  indexers({ "One Pace Wano": [{ title: "[One Pace][909-910] Wano 01 [1080p][F15AFDE0].mkv", torrentRef: "ref-wano-01", indexerId: "9" }] });
  const [src] = play(ep).body.sources;
  // A known name is still passed, since it is exact.
  assert.equal(src.release.file, "[One Pace][909-910] Wano 01 [1080p][F15AFDE0].mkv");
  assert.equal(src.release.fileIndex, undefined);
});

test("a torrent whose files aren't known is listed and its file found by CRC32", () => {
  // OnePacerr adds an episode in a new torrent the shipped list doesn't know.
  const meta = JSON.parse(fixture("metadata.json"));
  meta.arcs.find((a: any) => a.arc === 1).episodes.push({
    arc: 1,
    episode: 5,
    title: "A New Episode",
    released: "2026-11-20T00:00:00.000Z",
    files: { standard: { CRC32: "0BADF00D", hash: "ab".repeat(20), magnetURI: "magnet:?xt=urn:btih:" + "ab".repeat(20) + "&dn=%5BOne+Pace%5D%5B8%5D+Romance+Dawn+Redux+%5B1080p%5D", duration: 1400, partOfBundle: true } },
  });
  routes[METADATA] = json(meta);
  const found = { title: "[One Pace][8] Romance Dawn Redux [1080p]", infoHash: "ab".repeat(20), indexerId: "9" };
  const calls = indexers(
    { "One Pace Romance Dawn": [found] },
    { ["ab".repeat(20)]: [{ index: 3, path: "New/[One Pace][8] Romance Dawn 05 [1080p][0BADF00D].mkv", size: 1 }] },
  );
  const ep = episode(1, 5);
  const res = play(ep);
  assert.equal(res.body.sources[0].release.file, "New/[One Pace][8] Romance Dawn 05 [1080p][0BADF00D].mkv");
  assert.equal(calls.filter((q) => q.kind === "release_files").length, 1);
  // A file the listing doesn't have isn't guessed.
  assert.equal(resolve(episode(1, 4)).status, 404);
});

test("the preferred version comes first", () => {
  // Romance Dawn 01 gets an extended cut in its own torrent.
  const meta = JSON.parse(fixture("metadata.json"));
  meta.arcs.find((a: any) => a.arc === 1).episodes.find((e: any) => e.episode === 1).files.extended = {
    CRC32: "ABCDEF01",
    magnetURI: "magnet:?xt=urn:btih:" + "ee".repeat(20) + "&dn=%5BOne+Pace%5D%5B1%5D+Romance+Dawn+01+Extended+%5B1080p%5D%5BABCDEF01%5D.mkv",
    partOfBundle: false,
  };
  routes[METADATA] = json(meta);
  browse({});
  indexers({ "One Pace Romance Dawn": [TORRENT, { title: "[One Pace][1] Romance Dawn 01 Extended [1080p][ABCDEF01].mkv", torrentRef: "ref-ext", indexerId: "9" }] });
  const ep = episode(1, 1);
  // The extended cut by default.
  assert.deepEqual(play(ep).body.sources.map((s: any) => s.id), ["extended", "standard"]);
  settings = { sources: "torrent", version: "standard" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["standard", "extended"]);
  // A frontend ticket pinned to one source gets only that source.
  assert.deepEqual(resolve(ep, { source: "standard" }).body.sources.map((s: any) => s.id), ["standard"]);
});

test("level-only walks and paging", () => {
  const all = browse({ level: "episode", limit: 10 });
  assert.equal(all.body.items.length, 10);
  assert.equal(all.body.total, 16);
  assert.equal(all.body.nextCursor, "10");
  const rest = browse({ level: "episode", limit: 10, cursor: "10" });
  assert.equal(rest.body.items.length, 6);
  assert.equal(rest.body.nextCursor, undefined);
  assert.equal(browse({ parentId: "arc-1", level: "arc" }).body.items.length, 0);
});

test("item detail by id", () => {
  assert.equal(call("/ether/v1/kinds/onepace/items/one-pace").body.id, "one-pace");
  assert.equal(call("/ether/v1/kinds/onepace/items/arc-35").body.title, "Wano");
  assert.equal(call("/ether/v1/kinds/onepace/items/ep-1-4").body.title, "The First");
  assert.equal(call("/ether/v1/kinds/onepace/items/ep-9-9").status, 404);
});

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const METADATA = "https://onepacerr.com/api/v1/metadata";

test("with daily updates, the only request is the daily metadata fetch", () => {
  settings = { sources: "torrent", updateEvery: "daily" };
  browse({});
  browse({ parentId: "one-pace" });
  browse({ parentId: "arc-1" });
  assert.deepEqual(fetched, [METADATA]);
  // A whole day of 15-minute syncs adds nothing.
  for (let q = 1; q < 24 * 4; q++) {
    advance(15 * 60 * 1000 - 1000);
    browse({});
    browse({ parentId: "one-pace" });
    browse({ parentId: "arc-1" });
  }
  assert.deepEqual(fetched, [METADATA]);
  // The next day, it is fetched again once.
  advance(HOUR);
  browse({});
  assert.deepEqual(fetched, [METADATA, METADATA]);
});

test("new episodes in the API reach the library at the next update", () => {
  settings = { sources: "torrent", updateEvery: "daily" };
  browse({});
  assert.equal(browse({ parentId: "arc-1" }).body.items.length, 4);
  // OnePacerr adds an episode to Romance Dawn, in an unknown new bundle.
  const meta = JSON.parse(fixture("metadata.json"));
  const dawn = meta.arcs.find((a: any) => a.arc === 1);
  dawn.episodes.push({
    arc: 1,
    episode: 5,
    title: "A New Episode",
    released: "2026-11-20T00:00:00.000Z",
    files: { standard: { CRC32: "0BADF00D", hash: "ab".repeat(20), magnetURI: "magnet:?xt=urn:btih:" + "ab".repeat(20), duration: 1400, partOfBundle: true } },
  });
  routes[METADATA] = json(meta);
  advance(DAY + 1000);
  // Ether's sync walks from the root, which refreshes the catalogue first.
  browse({});
  const ep = browse({ parentId: "arc-1" }).body.items.find((i: any) => i.index === 5);
  assert.equal(ep.title, "A New Episode");
  assert.equal(ep.playable, true);
});

test("a catalogue stored by an earlier version is read again once, for the torrent names", () => {
  settings = { sources: "torrent", updateEvery: "daily" };
  browse({});
  assert.equal(fetched.length, 1);
  // 1.0.2 stored no format and no torrent names.
  const show = JSON.parse(kv.get("show") as string);
  delete show.format;
  kv.set("show", JSON.stringify(show));
  const arc = JSON.parse(kv.get("arc:1") as string);
  for (const e of arc) for (const f of e.files) delete f.release;
  kv.set("arc:1", JSON.stringify(arc));
  browse({});
  assert.equal(fetched.length, 2);
  assert.equal(episode(1, 1).hints.files[0].release, "[One Pace][1-7] Romance Dawn [1080p]");
  browse({});
  assert.equal(fetched.length, 2);
});

test("a failed daily fetch keeps stored data and waits a day", () => {
  settings = { sources: "torrent", updateEvery: "daily" };
  browse({});
  advance(DAY + 1000);
  routes[METADATA] = () => ({ status: 503, body: "" });
  const before = fetched.length;
  const res = browse({});
  assert.equal(res.status, 200);
  assert.equal(res.body.items[0].id, "one-pace");
  assert.equal(fetched.filter((u) => u === METADATA).length, 2);
  // No retry later the same day, even though it failed.
  advance(6 * HOUR);
  browse({});
  assert.equal(fetched.slice(before).filter((u) => u === METADATA).length, 1);
});

test("a first sync without the API reports an upstream error, then retries after an hour", () => {
  routes[METADATA] = () => ({ status: 503, body: "" });
  const res = browse({});
  assert.equal(res.status, 502);
  // Ether's code for a temporary upstream failure, so it retries and doesn't switch the plugin off.
  assert.equal(res.body.error.code, "upstream_unavailable");
  assert.equal(res.body.error.retryable, true);
  assert.equal(browse({}).status, 502);
  assert.equal(fetched.filter((u) => u === METADATA).length, 1);
  routes[METADATA] = file("metadata.json");
  advance(HOUR + 1000);
  assert.equal(browse({}).status, 200);
});

test("poster sets", () => {
  // piratezekk (the default): the show and every arc, Specials included.
  let show = browse({}).body.items[0];
  assert.equal(show.art[0].url, poster("piratezekk", "poster.png"));
  let arcs = browse({ parentId: "one-pace" }).body.items;
  assert.equal(arcs[0].art[0].url, poster("piratezekk", "Season00.png"));
  assert.equal(arcs[1].art[0].url, poster("piratezekk", "Season01.png"));
  assert.equal(arcs[2].art[0].url, poster("piratezekk", "Season35.png"));

  settings = { sources: "torrent", posterSet: "official" };
  show = browse({}).body.items[0];
  assert.equal(show.art[0].url, poster("official", "poster.png"));
  arcs = browse({ parentId: "one-pace" }).body.items;
  assert.equal(arcs[0].art, undefined); // no Specials poster in this set
  assert.equal(arcs[1].art[0].url, poster("official", "Season01.png"));
  assert.equal(arcs[2].art[0].url, poster("official", "Season35.jpg"));

  // mizzoufan523 has no show poster: the official one stands in.
  settings = { sources: "torrent", posterSet: "mizzoufan523" };
  assert.equal(browse({}).body.items[0].art[0].url, poster("official", "poster.png"));
  assert.equal(browse({ parentId: "one-pace" }).body.items[1].art[0].url, poster("mizzoufan523", "Season01.png"));
  // Changing sets downloads nothing new.
  assert.deepEqual(fetched.filter((u) => u === METADATA), [METADATA]);
});

test("a poster file's Git blob id is part of its link", () => {
  setBundledData({ files: FIXTURE_FILES }, { posters: { piratezekk: [{ name: "Season01.png", sha: "1".repeat(40) }] } });
  assert.equal(browse({ parentId: "one-pace" }).body.items[1].art[0].url, poster("piratezekk", "Season01.png", "1".repeat(40)));
});

test("posters can be turned off", () => {
  settings = { posterSet: "none" };
  assert.equal(browse({}).body.items[0].art, undefined);
  // The 1.x switch still works.
  kv.clear();
  settings = { posters: false };
  assert.equal(browse({}).body.items[0].art, undefined);
});

// ---------- Usenet ----------

test("first play of an arc waits for one search, then plays from Usenet and torrents", () => {
  settings = {};
  const calls = usenet(
    { "One Pace Romance Dawn": [BUNDLE, SINGLE, JUNK, TORRENT] },
    {
      [BUNDLE.nzbUrl]: [
        { index: 0, path: "[One Pace][1] Romance Dawn 01 [1080p][E5F09F49].mkv", size: 1000 },
        { index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2000, sizeApproximate: true },
        { index: 2, path: "Romance Dawn.par2", size: 10 },
      ],
    },
  );
  const ep2 = episode(1, 2);
  const first = resolve(ep2);
  assert.deepEqual(first.body, { pending: true, retryInMs: 3000, job: "/ether/job/search" });

  assert.deepEqual(runJob(ep2).body, { done: true });
  // Only the bundle was opened: the single-episode post is named for its episode, the rest did not match.
  assert.deepEqual(calls.filter((q) => q.kind === "release_files").map((q) => q.candidate.nzbUrl), [BUNDLE.nzbUrl]);

  const res = resolve(ep2);
  assert.equal(res.status, 200);
  const [nzb, torrent] = res.body.sources;
  assert.equal(nzb.id, "usenet-standard");
  assert.equal(nzb.label, "One Pace standard");
  assert.equal(nzb.release.nzbUrl, BUNDLE.nzbUrl);
  assert.equal(nzb.release.candidate.indexerId, "7");
  assert.equal(nzb.release.file, "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv");
  assert.equal(nzb.size, 2000);
  assert.equal(nzb.sizeApproximate, true);
  assert.equal(torrent.id, "standard");
  assert.equal(torrent.release.torrentRef, TORRENT.torrentRef);

  // Another episode of the same arc resolves at once from the cached search.
  const indexerWork = () => calls.filter((q) => q.kind === "indexer_search" || q.kind === "release_files").length;
  const searches = indexerWork();
  const ep1 = resolve(episode(1, 1));
  assert.equal(ep1.status, 200);
  assert.equal(indexerWork(), searches);
  // Episode 1 has its own post; either NZB is fine, the bundle is listed first.
  assert.ok([BUNDLE.nzbUrl, SINGLE.nzbUrl].includes(ep1.body.sources[0].release.nzbUrl));
});

test("Ether 0.3.22 results play by nzbRef, not the deprecated link", () => {
  settings = { sources: "usenet" };
  // 0.3.22 mirrors the opaque reference in the deprecated nzbUrl field.
  const bundle = { title: BUNDLE.title, nzbRef: "ref-bundle", nzbUrl: "ether-nzb:ref-bundle", indexerId: "7", indexer: "Example", size: 5e9 };
  const single = { title: SINGLE.title, nzbRef: "ref-ep1", nzbUrl: "ether-nzb:ref-ep1", indexerId: "7", size: 1e9 };
  // With Usenet only, torrent results play no part.
  const calls = usenet(
    { "One Pace Romance Dawn": [bundle, single, TORRENT] },
    { "ref-bundle": [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2000 }] },
  );
  const ep2 = episode(1, 2);
  assert.equal(resolve(ep2).body.pending, true);
  assert.deepEqual(runJob(ep2).body, { done: true });
  assert.deepEqual(calls.filter((q) => q.kind === "release_files").map((q) => q.candidate.nzbRef), ["ref-bundle"]);

  const src = resolve(ep2).body.sources[0];
  assert.equal(src.id, "usenet-standard");
  assert.equal(src.release.nzbRef, "ref-bundle");
  assert.equal(src.release.nzbUrl, undefined);
  assert.equal(src.release.candidate.indexerId, "7");
  assert.equal(src.release.file, "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv");
  assert.equal(resolve(episode(1, 1)).body.sources[0].release.nzbRef, "ref-ep1");
});

test("an episode inside a posted archive is picked by member", () => {
  settings = { sources: "usenet" };
  usenet(
    { "One Pace Romance Dawn": [BUNDLE] },
    {
      [BUNDLE.nzbUrl]: [
        { index: 0, path: "abc123.part01.rar", size: 1, members: [{ index: 0, path: "Romance Dawn/[One Pace][4-5] Romance Dawn 03 [1080p][2DEB2701].mkv", size: 9 }] },
        { index: 1, path: "abc123.part02.rar", size: 1 },
      ],
    },
  );
  const ep = episode(1, 3);
  runJob(ep);
  const [src] = resolve(ep).body.sources;
  assert.equal(src.release.file, "abc123.part01.rar");
  assert.equal(src.release.fileHint, "Romance Dawn/[One Pace][4-5] Romance Dawn 03 [1080p][2DEB2701].mkv");
});

test("Onigashima is searched by its batch name", () => {
  settings = { sources: "usenet" };
  const post = { title: "Onigashima Paced 1080p", nzbUrl: "https://indexer.example/getnzb/oni", indexerId: "7" };
  const calls = usenet(
    { "Onigashima Paced - Full Batch": [post] },
    { [post.nzbUrl]: [{ index: 3, path: "Onigashima Paced/[1015-1017] Onigashima 30 - This is Otama!!.mp4", size: 5 }] },
  );
  const ep = episode(35, 64);
  runJob(ep);
  assert.ok(calls.some((q) => q.kind === "indexer_search" && q.query === "One Pace Wano"));
  const [src] = resolve(ep).body.sources;
  assert.equal(src.mime, "video/mp4");
  assert.equal(src.release.file, "Onigashima Paced/[1015-1017] Onigashima 30 - This is Otama!!.mp4");
});

test("with nothing on Usenet, torrents play and later plays do not wait", () => {
  settings = {};
  indexers({ "One Pace Romance Dawn": [TORRENT] });
  const ep = episode(1, 2);
  assert.equal(resolve(ep).body.pending, true);
  runJob(ep);
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["standard"]);
  assert.equal(resolve(episode(1, 4)).body.pending, undefined);
});

test("the old Usenet only and Torrents only choices become Always Usenet and Always cached debrid", () => {
  indexers({ "One Pace Romance Dawn": [BUNDLE, TORRENT] }, { [BUNDLE.nzbUrl]: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }] });
  settings = { sources: "usenet" };
  const ep = episode(1, 2);
  // Usenet first, and the torrent still follows.
  assert.deepEqual(play(ep).body.sources.map((s: any) => s.id), ["usenet-standard", "standard"]);
  settings = { sources: "torrent" };
  const sources = resolve(ep).body.sources;
  assert.deepEqual(sources.map((s: any) => s.id), ["standard", "usenet-standard"]);
  assert.equal(sources[0].release.cachedOnly, true);
});

test("plays stay pending while the search runs, and fail for the day once it gives up", () => {
  settings = {};
  const ep = episode(1, 2);
  assert.equal(resolve(ep).body.pending, true);
  // Ether tells the viewer the episode is being prepared.
  kv.set("search3:asked:1", JSON.stringify(Date.now() - 5 * 60_000));
  assert.equal(resolve(ep).body.pending, true);
  // A search with nothing to show after 10 minutes has stopped: a temporary
  // error, not a 404 that Ether would remember.
  kv.set("search3:asked:1", JSON.stringify(Date.now() - 11 * 60_000));
  const failed = resolve(ep);
  assert.equal(failed.status, 502);
  assert.equal(failed.body.error.code, "search_failed");
});

/** Ether's indexer listing, with whatever else the test's source mock answers. */
function withIndexers(kinds: string[]) {
  const searches: any[] = [];
  const inner = releaseFiles;
  releaseFiles = (q) => {
    if (q.kind === "indexers") return { indexers: kinds.map((kind, i) => ({ indexerId: String(i), indexer: `Indexer ${i}`, kind })) };
    if (q.kind === "indexer_search") searches.push(q);
    return inner(q);
  };
  return searches;
}

test("with no indexers, plays fail at once without a search", () => {
  indexers({});
  for (const sources of ["ether_order", "usenet_first", "always_cached"]) {
    settings = { sources };
    const searches = withIndexers([]);
    const res = resolve(episode(1, 2));
    assert.equal(res.status, 502);
    assert.equal(res.body.error.code, "no_indexers");
    assert.equal(searches.length, 0);
  }
});

test("any Usenet or torrent indexer means a search", () => {
  indexers({});
  settings = {};
  withIndexers(["torznab"]);
  assert.equal(resolve(episode(1, 2)).body.pending, true);
  kv.clear();
  settings = { sources: "always_usenet" };
  withIndexers(["newznab"]);
  assert.equal(resolve(episode(1, 2)).body.pending, true);
  kv.clear();
  withIndexers(["builtin"]);
  assert.equal(resolve(episode(1, 2)).body.pending, true);
});

test("a failed search says so in the plugin's log, and isn't retried every play", () => {
  settings = {};
  let searches = 0;
  releaseFiles = (q) => {
    if (q.kind === "indexer_search") searches++;
    throw new Error("no indexers configured");
  };
  const ep = episode(1, 2);
  const res = play(ep);
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, "search_failed");
  assert.match(res.body.error.message, /no indexers configured/);
  const before = searches;
  assert.ok(before > 0);
  resolve(ep);
  runJob(ep);
  assert.equal(searches, before);
});

test("the torrent follows as the fallback when Usenet has the episode too", () => {
  settings = {};
  const NZB = { ...SINGLE, title: "[One Pace][4-5] Romance Dawn 03 [1080p][2DEB2701]", nzbUrl: "https://indexer.example/getnzb/ep3" };
  indexers({ "One Pace Romance Dawn": [NZB, TORRENT] });
  const sources = play(episode(1, 3)).body.sources;
  assert.deepEqual(sources.map((s: any) => s.id), ["usenet-standard", "standard"]);
  assert.match(sources[1].release.file, /\[2DEB2701\]\.mkv$/);
});

test("Follow Ether's source order lets Ether order each version's Usenet and torrent releases", () => {
  // Romance Dawn 01 gets an extended cut in its own torrent.
  const meta = JSON.parse(fixture("metadata.json"));
  meta.arcs.find((a: any) => a.arc === 1).episodes.find((e: any) => e.episode === 1).files.extended = {
    CRC32: "ABCDEF01",
    magnetURI: "magnet:?xt=urn:btih:" + "ee".repeat(20) + "&dn=%5BOne+Pace%5D%5B1%5D+Romance+Dawn+01+Extended+%5B1080p%5D%5BABCDEF01%5D.mkv",
    partOfBundle: false,
  };
  routes[METADATA] = json(meta);
  browse({});
  indexers({ "One Pace Romance Dawn": [SINGLE, TORRENT, { title: "[One Pace][1] Romance Dawn 01 Extended [1080p][ABCDEF01].mkv", torrentRef: "ref-ext", indexerId: "9" }] });
  settings = { sources: "ether_order", version: "standard" };
  const ep = episode(1, 1);
  const sources = play(ep).body.sources;
  // Both kinds of the preferred version share the first tier; the other version follows.
  assert.deepEqual(sources.map((s: any) => [s.id, s.tier]), [
    ["usenet-standard", 0],
    ["standard", 0],
    ["extended", 2],
  ]);
  // It's the default.
  settings = { version: "standard" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.tier), [0, 0, 2]);
  // Other choices keep the plugin's exact order, with no tiers.
  settings = { sources: "usenet_first", version: "standard" };
  assert.ok(resolve(ep).body.sources.every((s: any) => s.tier === undefined));
  // Always Usenet / Always debrid: that kind goes first even over the preferred version.
  settings = { sources: "always_usenet", version: "extended" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["usenet-standard", "extended", "standard"]);
  settings = { sources: "always_cached", version: "standard" };
  const cached = resolve(ep).body.sources;
  assert.deepEqual(cached.map((s: any) => s.id), ["standard", "extended", "usenet-standard"]);
  // Always cached debrid plays only torrents the debrid service already has.
  assert.deepEqual(cached.map((s: any) => s.release.cachedOnly), [true, true, undefined]);
  // Usenet first keeps the preferred version first.
  settings = { sources: "usenet_first", version: "extended" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["extended", "usenet-standard", "standard"]);
});

test("every Play from choice plays Usenet sources from NZBs and debrid sources from torrents", () => {
  indexers(
    { "One Pace Romance Dawn": [BUNDLE, TORRENT] },
    { [BUNDLE.nzbUrl]: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }] },
  );
  const ep = episode(1, 2);
  const first: Record<string, string> = {
    ether_order: "usenet-standard",
    usenet_first: "usenet-standard",
    always_usenet: "usenet-standard",
    torrent_first: "standard",
    always_cached: "standard",
  };
  for (const [sources, lead] of Object.entries(first)) {
    settings = { sources };
    const res = play(ep).body.sources;
    assert.equal(res[0].id, lead, sources);
    assert.equal(res.length, 2, sources);
    for (const src of res) {
      if (src.id.startsWith("usenet-")) {
        // Usenet logic: the NZB the indexer found, nothing of a torrent.
        assert.equal(src.release.candidate.nzbUrl, BUNDLE.nzbUrl, sources);
        assert.equal(src.release.nzbUrl, BUNDLE.nzbUrl, sources);
        assert.equal(src.release.file, "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", sources);
        for (const k of ["infoHash", "magnet", "torrentRef", "cachedOnly"]) assert.equal(src.release[k], undefined, `${sources} ${k}`);
      } else {
        // Torrent logic: One Pace's torrent from the indexer, its file from the shipped list.
        assert.equal(src.release.candidate.torrentRef, TORRENT.torrentRef, sources);
        assert.equal(src.release.infoHash, TORRENT.infoHash, sources);
        assert.equal(src.release.torrentRef, TORRENT.torrentRef, sources);
        assert.match(src.release.file, /\[A465972A\]\.mkv$/, sources);
        for (const k of ["nzbRef", "nzbUrl"]) assert.equal(src.release[k], undefined, `${sources} ${k}`);
        assert.equal(src.release.cachedOnly, sources === "always_cached" ? true : undefined, sources);
      }
    }
  }
});

/** Ether 0.3.23's debrid policy, with whatever else the test's source mock answers. */
function withDebrid(enabled: boolean, cachedOnly = false) {
  const inner = releaseFiles;
  releaseFiles = (q) => (q.kind === "debrid" ? { enabled, cachedOnly } : inner(q));
}

test("without a debrid service, torrents are neither listed nor played", () => {
  const torrentBundle = { title: "[One Pace][1-7] Romance Dawn [720p]", torrentRef: "ref-720", indexerId: "9" };
  const calls = indexers(
    { "One Pace Romance Dawn": [BUNDLE, TORRENT, torrentBundle] },
    { [BUNDLE.nzbUrl]: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }] },
  );
  withDebrid(false);
  settings = {};
  const ep = episode(1, 2);
  assert.deepEqual(play(ep).body.sources.map((s: any) => s.id), ["usenet-standard"]);
  // Only the NZB was opened; no torrent listing spent an indexer request.
  assert.ok(calls.filter((q) => q.kind === "release_files").every((q) => q.candidate.nzbUrl));
  // Debrid first still plays Usenet, since torrents can't play.
  settings = { sources: "always_cached" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["usenet-standard"]);
  // A ticket pinned to the torrent source says why.
  const pinned = resolve(ep, { source: "standard" });
  assert.equal(pinned.status, 502);
  assert.equal(pinned.body.error.code, "no_debrid");
});

test("with only torrent indexers and no debrid service, plays fail at once without a search", () => {
  indexers({});
  const searches = withIndexers(["torznab"]);
  withDebrid(false);
  const res = resolve(episode(1, 2));
  assert.equal(res.status, 502);
  assert.equal(res.body.error.code, "no_indexers");
  assert.equal(searches.length, 0);
});

test("with a debrid service, torrents play as before", () => {
  indexers({ "One Pace Romance Dawn": [BUNDLE, TORRENT] }, { [BUNDLE.nzbUrl]: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }] });
  withDebrid(true);
  settings = {};
  assert.deepEqual(play(episode(1, 2)).body.sources.map((s: any) => s.id), ["usenet-standard", "standard"]);
});

test("a copy Ether refused is replaced by the next one", () => {
  settings = { sources: "usenet_first", version: "standard" };
  // Two posts of Romance Dawn 02 with its CRC32, and the arc bundle.
  const first = { title: "[One Pace][2] Romance Dawn 02 [1080p][A465972A]", nzbRef: "ref-a", indexerId: "7" };
  const second = { title: "[One Pace][2] Romance Dawn 02 [1080p][A465972A]", nzbRef: "ref-b", indexerId: "8" };
  indexers({ "One Pace Romance Dawn": [first, second, TORRENT] });
  const ep = episode(1, 2);
  const res = play(ep).body.sources;
  assert.deepEqual(res.map((s: any) => [s.id, s.release.nzbRef || s.release.torrentRef]), [
    ["usenet-standard", "ref-a"],
    ["standard", "ref-torrent-dawn"],
  ]);
  // Ether couldn't open the first post: the second takes its place, under its own id.
  const retry = resolve(ep, { client: { exclude: ["usenet-standard"], host_refused: ["usenet-standard"] } }).body.sources;
  assert.deepEqual(retry.map((s: any) => [s.id, s.release.nzbRef || s.release.torrentRef]), [
    ["usenet-standard-alt1", "ref-b"],
    ["standard", "ref-torrent-dawn"],
  ]);
  // With both posts refused, only the torrent is left.
  const last = resolve(ep, { client: { exclude: ["usenet-standard", "usenet-standard-alt1"] } }).body.sources;
  assert.deepEqual(last.map((s: any) => s.id), ["standard"]);
  // A ticket pinned to the Usenet source still gets a Usenet copy.
  const pinned = resolve(ep, { source: "usenet-standard", client: { exclude: ["usenet-standard"] } }).body.sources;
  assert.deepEqual(pinned.map((s: any) => s.id), ["usenet-standard-alt1"]);
});

test("NZBs are listed without the content probe, and again with it when archives hide the episode", () => {
  settings = { sources: "usenet_first" };
  const archived = { title: "One Pace Romance Dawn 1080p", nzbRef: "ref-rar", indexerId: "7" };
  const calls: any[] = [];
  releaseFiles = (q) => {
    calls.push(q);
    if (q.kind === "indexer_search") return { candidates: q.query === "One Pace Romance Dawn" ? [BUNDLE, archived] : [] };
    if (q.kind === "release_files" && q.candidate.nzbUrl === BUNDLE.nzbUrl) {
      return { candidates: [{ files: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }] }] };
    }
    if (q.kind === "release_files" && q.candidate.nzbRef === "ref-rar") {
      // Without the probe the archive's contents aren't listed.
      const members = q.skipProbe ? undefined : [{ index: 0, path: "[One Pace][3] Romance Dawn 03 [1080p][2DEB2701].mkv" }];
      return { candidates: [{ files: [{ index: 0, path: "abc.part01.rar", size: 1, ...(members ? { members } : {}) }] }] };
    }
    throw new Error("unexpected " + q.kind);
  };
  play(episode(1, 2));
  const listings = calls.filter((q) => q.kind === "release_files");
  // The bundle's file names were readable: one listing, without the probe.
  assert.deepEqual(listings.filter((q) => q.candidate.nzbUrl === BUNDLE.nzbUrl).map((q) => !!q.skipProbe), [true]);
  // The archive post was listed again with the probe, and its episode found.
  assert.deepEqual(listings.filter((q) => q.candidate.nzbRef === "ref-rar").map((q) => !!q.skipProbe), [true, false]);
  assert.equal(resolve(episode(1, 3)).body.sources[0].release.fileHint, "[One Pace][3] Romance Dawn 03 [1080p][2DEB2701].mkv");
});

test("torrents first, and a ticket pinned to the Usenet source", () => {
  indexers(
    { "One Pace Romance Dawn": [BUNDLE, TORRENT] },
    { [BUNDLE.nzbUrl]: [{ index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][A465972A].mkv", size: 2 }] },
  );
  const ep = episode(1, 2);
  settings = { sources: "torrent_first" };
  assert.deepEqual(play(ep).body.sources.map((s: any) => s.id), ["standard", "usenet-standard"]);
  assert.deepEqual(resolve(ep, { source: "usenet-standard" }).body.sources.map((s: any) => s.id), ["usenet-standard"]);
  assert.deepEqual(resolve(ep, { source: "standard" }).body.sources.map((s: any) => s.id), ["standard"]);
});

test("each arc is searched at most once a day", () => {
  settings = {};
  const calls = usenet({ "One Pace Romance Dawn": [SINGLE] });
  const ep = episode(1, 1);
  resolve(ep);
  runJob(ep);
  runJob(ep);
  const searches = () => calls.filter((q) => q.kind === "indexer_search").length;
  const first = searches();
  assert.ok(first > 0);
  // Even with the cached result gone, the same day makes no new search.
  kv.delete("search3:arc:1");
  runJob(ep);
  assert.equal(searches(), first);
  advance(24 * 60 * 60 * 1000 + 1000);
  runJob(ep);
  assert.equal(searches(), first * 2);
});

test("the item format version is part of every etag", async () => {
  const { ITEMS_VERSION } = await import("../src/plugin.ts");
  assert.ok(ITEMS_VERSION >= 2);
  const items = [browse({}).body.items[0], ...browse({ parentId: "one-pace" }).body.items, episode(1, 1)];
  for (const item of items) {
    const { etag, ...rest } = item;
    // Same content without the version would give a different etag, so a
    // version bump re-sends items Ether already stores.
    assert.match(etag, /^[0-9a-f]{8}$/);
    assert.notEqual(etag, plainEtag(rest));
  }
});

function plainEtag(value: unknown): string {
  const s = JSON.stringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

test("a call Ether refuses (as on install) does not use up the day", () => {
  // During install Ether runs the plugin before network access works: the
  // host throws instead of answering.
  const real = routes[METADATA];
  routes[METADATA] = () => {
    throw new Error("check_dependency: declared network request needs a live test");
  };
  assert.equal(browse({}).status, 502);
  // The first real sync a moment later fetches everything.
  reset();
  routes[METADATA] = real;
  settings = { sources: "torrent", posterSet: "piratezekk" };
  // reset() cleared KV, so put back what the refused run left behind.
  assert.equal(browse({}).status, 200);
});

test("1.2.x gate marks are ignored after the update", () => {
  // 1.2.x stored a failed attempt for the metadata URL at install time.
  for (const k of [...kv.keys()]) kv.delete(k);
  let h = 0x811c9dc5;
  const s = JSON.stringify(METADATA);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  kv.set("net:" + h.toString(16).padStart(8, "0"), JSON.stringify({ at: Date.now(), ok: false }));
  assert.equal(browse({}).status, 200);
});

test("a sync cut off after fetching but before storing fetches again next time", () => {
  // Simulate Ether restarting the plugin mid-call: the metadata request
  // succeeds, then storing the show fails.
  const realPut = (globalThis as any).ether.kv.put;
  (globalThis as any).ether.kv.put = (k: string, v: string) => {
    if (k === "show") throw new Error("plugin instance stopped");
    realPut(k, v);
  };
  assert.equal(browse({}).status, 502);
  (globalThis as any).ether.kv.put = realPut;
  const before = fetched.filter((u) => u === METADATA).length;
  advance(60 * 1000);
  assert.equal(browse({}).status, 200);
  assert.equal(fetched.filter((u) => u === METADATA).length, before + 1);
});


// ---------- posters and the update schedule ----------

test("posters link straight to GitHub, and only the episode crops go through wsrv.nl", () => {
  const arcs = browse({ parentId: "one-pace" }).body.items;
  for (const a of arcs.filter((x: any) => x.art)) {
    assert.match(a.art[0].url, /^https:\/\/raw\.githubusercontent\.com\/eltharynd\/OnePacerr\/main\/posters\/piratezekk\/Season\d+\.(png|jpg)\?g=2$/);
  }
  assert.match(browse({}).body.items[0].art[0].url, /^https:\/\/raw\.githubusercontent\.com\//);
  assert.match(episode(1, 2).art[0].url, /^https:\/\/wsrv\.nl\/\?url=raw\.githubusercontent\.com\/.*&maxage=1y&g=2&cx=/);
});

test("the catalogue updates at the configured hour (UTC by default)", () => {
  settings = { sources: "torrent", updateEvery: "daily", updateHour: "4" };
  // Start at 05:30 UTC.
  const start = new Date(Date.now());
  start.setUTCHours(5, 30, 0, 0);
  offset += start.getTime() - Date.now();
  browse({});
  const metadataCalls = () => fetched.filter((u) => u === METADATA).length;
  assert.equal(metadataCalls(), 1);
  // Not again until 04:00 the next day, even a full day later at 03:30.
  advance(22 * HOUR);
  browse({});
  assert.equal(metadataCalls(), 1);
  advance(HOUR); // 04:30
  browse({});
  assert.equal(metadataCalls(), 2);
  assert.equal(new Date(Date.now()).getUTCHours(), 4);
});

test("12-hour updates come twice a day", () => {
  settings = { sources: "torrent", updateEvery: "12h" };
  browse({});
  const metadataCalls = () => fetched.filter((u) => u === METADATA).length;
  advance(11 * HOUR);
  browse({});
  assert.equal(metadataCalls(), 1);
  advance(HOUR + 1000);
  browse({});
  assert.equal(metadataCalls(), 2);
});

test("12-hour updates at a set hour run at that hour and 12 hours later", () => {
  settings = { sources: "torrent", updateEvery: "12h", updateHour: "4" };
  // Start at 05:30 UTC: the next slots are 16:00 and 04:00.
  const start = new Date(Date.now());
  start.setUTCHours(5, 30, 0, 0);
  offset += start.getTime() - Date.now();
  browse({});
  const metadataCalls = () => fetched.filter((u) => u === METADATA).length;
  advance(10 * HOUR); // 15:30
  browse({});
  assert.equal(metadataCalls(), 1);
  advance(HOUR); // 16:30
  browse({});
  assert.equal(metadataCalls(), 2);
  assert.equal(new Date(Date.now()).getUTCHours(), 16);
  advance(11 * HOUR); // 03:30
  browse({});
  assert.equal(metadataCalls(), 2);
  advance(HOUR); // 04:30
  browse({});
  assert.equal(metadataCalls(), 3);
});

test("weekly updates wait about seven days", () => {
  settings = { sources: "torrent", updateEvery: "weekly" };
  browse({});
  const metadataCalls = () => fetched.filter((u) => u === METADATA).length;
  advance(6 * DAY);
  browse({});
  assert.equal(metadataCalls(), 1);
  advance(DAY + 1000);
  browse({});
  assert.equal(metadataCalls(), 2);
});

test("changing the hour never brings two updates within 12 hours", () => {
  settings = { sources: "torrent", updateHour: "4" };
  const start = new Date(Date.now());
  start.setUTCHours(3, 0, 0, 0);
  offset += start.getTime() - Date.now();
  browse({}); // fetched at 03:00
  settings = { sources: "torrent", updateHour: "6" };
  advance(4 * HOUR); // 07:00, past the new hour on the same day
  browse({});
  assert.equal(fetched.filter((u) => u === METADATA).length, 1);
});

const metadataCalls = () => fetched.filter((u) => u === METADATA).length;

test("episodes get a 16:9 image cut from their arc's poster", () => {
  // A piratezekk poster without a listed size is taken as 1000x1500: the piece
  // starts 7% from the left and 8% down, 86% of the width, at 16:9.
  const crop = "&cx=70&cy=120&cw=860&ch=484&precrop&w=1280&h=720&fit=cover&output=jpg&q=85";
  const ep = episode(1, 2);
  assert.deepEqual(ep.art, [{ role: "thumb", url: posterCropped("piratezekk", "Season01.png", crop) }]);
  // Level-only walks and item detail carry it too.
  const walked = browse({ level: "episode", limit: 100 }).body.items.find((i: any) => i.id === "ep-1-2");
  assert.equal(walked.art[0].url, ep.art[0].url);
  assert.equal(call("/ether/v1/kinds/onepace/items/ep-35-1").body.art[0].url, posterCropped("piratezekk", "Season35.png", crop));
  // An arc without a poster in the set uses the show's.
  settings = { sources: "torrent", posterSet: "official" };
  assert.equal(episode(0, 1).art[0].url, posterCropped("official", "poster.png", "&cx=128&cy=528&cw=811&ch=456&precrop&w=1280&h=720&fit=cover&output=jpg&q=85"));
  // No posters, no episode images.
  settings = { sources: "torrent", posterSet: "none" };
  assert.equal(episode(1, 2).art, undefined);
});

test("the preferred version comes before the preferred source type", () => {
  // Romance Dawn 01 gets an extended cut in its own torrent; Usenet has only the standard cut.
  const meta = JSON.parse(fixture("metadata.json"));
  meta.arcs.find((a: any) => a.arc === 1).episodes.find((e: any) => e.episode === 1).files.extended = {
    CRC32: "ABCDEF01",
    magnetURI: "magnet:?xt=urn:btih:" + "ee".repeat(20) + "&dn=%5BOne+Pace%5D%5B1%5D+Romance+Dawn+01+Extended+%5B1080p%5D%5BABCDEF01%5D.mkv",
    partOfBundle: false,
  };
  routes[METADATA] = json(meta);
  browse({});
  settings = { sources: "usenet_first", version: "extended" };
  indexers({ "One Pace Romance Dawn": [SINGLE, TORRENT, { title: "[One Pace][1] Romance Dawn 01 Extended [1080p][ABCDEF01].mkv", torrentRef: "ref-ext", indexerId: "9" }] });
  const ep = episode(1, 1);
  const res = play(ep);
  assert.deepEqual(res.body.sources.map((s: any) => s.id), ["extended", "usenet-standard", "standard"]);
  assert.equal(res.body.ttlSec, 15 * 60);
  // Standard preferred: Usenet first within each version.
  settings = { sources: "usenet_first", version: "standard" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["usenet-standard", "standard", "extended"]);
  settings = { sources: "torrent_first", version: "standard" };
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => s.id), ["standard", "usenet-standard", "extended"]);
});

test("Usenet posts with older encodes are matched by arc name and episode, and extended cuts by name", () => {
  // Romance Dawn 02 gets an extended cut in the API.
  const meta = JSON.parse(fixture("metadata.json"));
  const ep2 = meta.arcs.find((a: any) => a.arc === 1).episodes.find((e: any) => e.episode === 2);
  ep2.files.extended = { CRC32: "EEEEEEEE", hash: "cd".repeat(20), magnetURI: "magnet:?xt=urn:btih:" + "cd".repeat(20), duration: 1500, partOfBundle: false };
  routes[METADATA] = json(meta);
  settings = { sources: "usenet", version: "extended" };
  // Posts as they are named on Usenet: older [En Sub] encodes whose CRC32s the API doesn't list.
  const std = { title: "[1-7] Romance Dawn [En Sub][1080p]", nzbRef: "ref-std", indexerId: "7", size: 4e9 };
  const ext = { title: "[1-7] Romance Dawn - Extended Cut [En Sub][1080p]", nzbRef: "ref-ext", indexerId: "7", size: 4.2e9 };
  const extAgain = { ...ext, nzbRef: "ref-ext-2", indexerId: "8" };
  const single = { title: "[One Pace][1] Romance Dawn 01 [1080p][En Sub][565515E3]", nzbRef: "ref-01", indexerId: "7", size: 1e9 };
  const calls = usenet(
    { "One Pace Romance Dawn": [std, ext, extAgain, single] },
    {
      "ref-std": [
        { index: 0, path: "[1-7] Romance Dawn/[One Pace][1] Romance Dawn 01 [1080p][En Sub][11111111].mp4", size: 1 },
        { index: 1, path: "[1-7] Romance Dawn/[One Pace][2] Romance Dawn 02 [1080p][En Sub][22222222].mp4", size: 2 },
        { index: 2, path: "[1-7] Romance Dawn/Romance Dawn.nfo", size: 3 },
      ],
      "ref-ext": [
        { index: 0, path: "[One Pace][1] Romance Dawn 01 [1080p][En Sub][11111111].mp4", size: 1 },
        { index: 1, path: "[One Pace][2] Romance Dawn 02 [1080p][En Sub][33333333].mp4", size: 4 },
      ],
    },
  );
  browse({});
  const ep = episode(1, 2);
  assert.equal(resolve(ep).body.pending, true);
  runJob(ep);
  // The single-episode post needs no listing; the same post on two indexers is listed once.
  assert.deepEqual(calls.filter((q) => q.kind === "release_files").map((q) => q.candidate.nzbRef).sort(), ["ref-ext", "ref-std"]);
  const sources = resolve(ep).body.sources;
  assert.deepEqual(sources.map((s: any) => s.id), ["usenet-extended", "usenet-standard"]);
  assert.equal(sources[0].release.nzbRef, "ref-ext");
  assert.equal(sources[0].release.file, "[One Pace][2] Romance Dawn 02 [1080p][En Sub][33333333].mp4");
  assert.equal(sources[1].release.nzbRef, "ref-std");
  assert.equal(sources[1].release.file, "[1-7] Romance Dawn/[One Pace][2] Romance Dawn 02 [1080p][En Sub][22222222].mp4");
  // Episode 1 has no extended cut: the single post plays it as standard.
  const one = resolve(episode(1, 1)).body.sources;
  assert.deepEqual(one.map((s: any) => s.id), ["usenet-standard"]);
  assert.equal(one[0].release.nzbRef, "ref-01");
});

test("an episode file named Extended is the extended cut in any post", () => {
  const meta = JSON.parse(fixture("metadata.json"));
  const ep2 = meta.arcs.find((a: any) => a.arc === 1).episodes.find((e: any) => e.episode === 2);
  ep2.files.extended = { CRC32: "EEEEEEEE", hash: "cd".repeat(20), magnetURI: "magnet:?xt=urn:btih:" + "cd".repeat(20), partOfBundle: false };
  routes[METADATA] = json(meta);
  settings = { sources: "usenet", version: "standard" };
  const post = { title: "One Pace Romance Dawn 1080p", nzbRef: "ref-all", indexerId: "7" };
  usenet(
    { "One Pace Romance Dawn": [post] },
    {
      "ref-all": [
        { index: 0, path: "Romance Dawn 02 [1080p].mkv", size: 1 },
        { index: 1, path: "Romance Dawn 02 Extended [1080p].mkv", size: 2 },
        // Not episode 2: 12 and 20 must not count as 2.
        { index: 2, path: "Romance Dawn 20 [1080p].mkv", size: 3 },
      ],
    },
  );
  browse({});
  const ep = episode(1, 2);
  resolve(ep);
  runJob(ep);
  const sources = resolve(ep).body.sources;
  assert.deepEqual(sources.map((s: any) => [s.id, s.release.file]), [
    ["usenet-standard", "Romance Dawn 02 [1080p].mkv"],
    ["usenet-extended", "Romance Dawn 02 Extended [1080p].mkv"],
  ]);
});

test("a post with the API's CRC32 wins over an earlier one matched only by name", () => {
  settings = { sources: "usenet", version: "standard" };
  const old = { title: "[One Pace][1] Romance Dawn 02 [1080p][En Sub][565515E3]", nzbRef: "ref-old", indexerId: "7" };
  const current = { title: "[One Pace][2] Romance Dawn 02 [1080p][A465972A]", nzbRef: "ref-current", indexerId: "7" };
  usenet({ "One Pace Romance Dawn": [old, current] });
  const ep = episode(1, 2);
  resolve(ep);
  runJob(ep);
  assert.deepEqual(resolve(ep).body.sources.map((s: any) => [s.id, s.release.nzbRef]), [["usenet-standard", "ref-current"]]);
});

// ---------- update checks ----------

const UPDATE = "https://onepacerr.com/api/v1/metadata/update";
const MIN = 60 * 1000;
const updateChecks = () => fetched.filter((u) => u === UPDATE).length;
const metadataFetches = () => fetched.filter((u) => u === METADATA).length;

/** One Ether sync: a walk from the root, 15 minutes after the last. */
function sync() {
  advance(15 * MIN);
  browse({});
  browse({ parentId: "one-pace" });
}

test("Update catalogue is daily by default, with no update checks", () => {
  settings = { sources: "torrent" };
  browse({});
  for (let i = 0; i < 8; i++) sync();
  assert.equal(updateChecks(), 0);
  assert.equal(metadataFetches(), 1);
  advance(DAY);
  browse({});
  assert.equal(metadataFetches(), 2);
});

test("every 30 minutes asks for the last change every 30 minutes", () => {
  settings = { sources: "torrent", updateEvery: "30m" };
  browse({});
  assert.equal(metadataFetches(), 1);
  for (let i = 0; i < 8; i++) sync(); // two hours of syncs
  assert.equal(updateChecks(), 4);
  // Nothing changed, so the whole set isn't fetched again.
  assert.equal(metadataFetches(), 1);
});

test("15-minute and hourly checks, and none on longer schedules", () => {
  for (const [value, perTwoHours] of [["15m", 8], ["60m", 2], ["daily", 0]] as const) {
    reset();
    fixtureBundled();
    settings = { sources: "torrent", updateEvery: value };
    browse({});
    for (let i = 0; i < 8; i++) sync();
    assert.equal(updateChecks(), perTwoHours, value);
  }
});

test("a change at OnePacerr reaches the library at the next check", () => {
  settings = { sources: "torrent", updateEvery: "15m" };
  browse({});
  assert.equal(browse({ parentId: "arc-1" }).body.items.length, 4);
  // OnePacerr adds an episode and reports a new last change.
  const meta = JSON.parse(fixture("metadata.json"));
  meta.lastUpdate = "2026-11-24T08:00:00.000Z";
  meta.arcs.find((a: any) => a.arc === 1).episodes.push({
    arc: 1,
    episode: 5,
    title: "A New Episode",
    files: { standard: { CRC32: "0BADF00D", hash: "ab".repeat(20), magnetURI: "magnet:?xt=urn:btih:" + "ab".repeat(20) } },
  });
  routes[METADATA] = json(meta);
  routes[UPDATE] = () => ({ status: 200, body: meta.lastUpdate });
  sync();
  assert.equal(metadataFetches(), 2);
  assert.equal(browse({ parentId: "arc-1" }).body.items.length, 5);
  // Up to date again: the next check fetches nothing more.
  sync();
  assert.equal(metadataFetches(), 2);
});

test("a failing update check keeps the stored library and asks again later", () => {
  settings = { sources: "torrent", updateEvery: "15m" };
  browse({});
  routes[UPDATE] = () => ({ status: 503, body: "" });
  sync();
  assert.equal(metadataFetches(), 1);
  assert.equal(browse({}).status, 200);
  routes[UPDATE] = () => {
    throw new Error("network down");
  };
  sync();
  assert.equal(browse({}).status, 200);
  assert.equal(metadataFetches(), 1);
});

// ---------- episode images ----------

// One Piece in Ether's catalogue: season 1 holds anime episodes 1-61, season 2
// 62-77, season 3 78-91. Episode keys are 4*10^15 + 37854*10^7 + season*10^4 + episode.
const SEASON_RANGES: [number, number, number][] = [
  [1, 1, 61],
  [2, 62, 77],
  [3, 78, 91],
];
function onePieceCatalogue(stills: Record<number, string> = {}) {
  return (id: string) => {
    // Season keys: 3*10^15 + 37854*10^4 + season.
    const sk = Number(id) - (3e15 + 37854e4);
    if (sk >= 0 && sk < 1e4) {
      if (!SEASON_RANGES.some(([s]) => s === sk)) throw new Error("not found");
      return { id, title: `Season ${sk}`, type: "season" };
    }
    const n = Number(id) - (4e15 + 37854e7);
    const season = Math.floor(n / 1e4);
    const ep = n % 1e4;
    const range = SEASON_RANGES.find(([s]) => s === season);
    if (!range || ep < range[1] || ep > range[2]) throw new Error("not found");
    return { id, title: `Episode ${ep}`, type: "episode", posterPath: stills[ep] ?? `/still${ep}.jpg` };
  };
}

test("episodes show their first anime episode's still from Ether's catalogue", () => {
  catalogGet = onePieceCatalogue();
  // Romance Dawn 02 covers anime episode 1, Romance Dawn 03 covers "2, 19".
  assert.equal(episode(1, 2).art[0].url, "https://image.tmdb.org/t/p/w780/still1.jpg");
  assert.equal(episode(1, 3).art[0].url, "https://image.tmdb.org/t/p/w780/still2.jpg");
  // The lookups used One Piece's catalogue episode keys.
  assert.ok(catalogCalls.includes("4000378540010001"));
  // Known stills aren't looked up again.
  const calls = catalogCalls.length;
  episode(1, 2);
  browse({ parentId: "arc-1" });
  assert.equal(catalogCalls.length, calls);
});

test("a lookup moves forward through the seasons that hold later episodes", () => {
  catalogGet = onePieceCatalogue();
  // Wano's episodes cover anime episodes far beyond these seasons: no still,
  // so they keep the arc poster crop, and the misses are remembered.
  const wano = browse({ parentId: "arc-35" }).body.items;
  assert.match(wano[0].art[0].url, /posters\/piratezekk\/Season35\.png.*&precrop/);
  const calls = catalogCalls.length;
  browse({ parentId: "arc-35" });
  assert.equal(catalogCalls.length, calls, "misses are not retried at once");
  // A day later they are.
  advance(DAY + 1000);
  browse({});
  browse({ parentId: "arc-35" });
  assert.ok(catalogCalls.length > calls);
});

test("a lookup walks forward through seasons it hasn't seen, and stops after the last", () => {
  catalogGet = onePieceCatalogue();
  // Nothing is known yet; episode 80 is in season 3.
  const meta = JSON.parse(fixture("metadata.json"));
  meta.arcs.find((a: any) => a.arc === 1).episodes[0].animeEpisodes = "80";
  routes[METADATA] = json(meta);
  assert.equal(episode(1, 1).art[0].url, "https://image.tmdb.org/t/p/w780/still80.jpg");
  // Wano's anime episodes are past the last season: the walk stops at season 4, which doesn't exist.
  const before = catalogCalls.length;
  browse({ parentId: "arc-35" });
  const walked = catalogCalls.slice(before);
  assert.ok(walked.includes("3000000378540004"));
  assert.ok(!walked.some((id) => id === "3000000378540005"));
});

test("lookups wait until Ether has stored One Piece", () => {
  // Ether hasn't loaded the show yet: season 1 isn't there.
  catalogGet = () => {
    throw new Error("not found");
  };
  assert.match(episode(1, 2).art[0].url, /posters\/piratezekk\/Season01\.png/);
  assert.deepEqual(catalogCalls, ["3000000378540001"]);
  // Once it has, the next sync finds the stills: nothing was marked missing.
  catalogGet = onePieceCatalogue();
  assert.equal(episode(1, 2).art[0].url, "https://image.tmdb.org/t/p/w780/still1.jpg");
});

test("an episode with no still in the catalogue keeps the arc poster crop", () => {
  catalogGet = onePieceCatalogue({ 1: "" });
  assert.match(episode(1, 2).art[0].url, /posters\/piratezekk\/Season01\.png.*&precrop/);
  assert.equal(episode(1, 3).art[0].url, "https://image.tmdb.org/t/p/w780/still2.jpg");
});

test("a refused catalogue is left alone for a day", () => {
  catalogGet = () => {
    throw new Error("plugins: permission denied: catalog");
  };
  assert.match(episode(1, 2).art[0].url, /posters\/piratezekk\/Season01\.png/);
  assert.equal(catalogCalls.length, 1);
  browse({ parentId: "arc-1" });
  browse({ parentId: "arc-35" });
  assert.equal(catalogCalls.length, 1);
  advance(DAY + 1000);
  catalogGet = onePieceCatalogue();
  browse({});
  assert.equal(episode(1, 2).art[0].url, "https://image.tmdb.org/t/p/w780/still1.jpg");
});

test("Arc poster and None skip the catalogue", () => {
  catalogGet = onePieceCatalogue();
  settings = { sources: "torrent", episodeImages: "poster" };
  assert.match(episode(1, 2).art[0].url, /posters\/piratezekk\/Season01\.png.*&precrop/);
  settings = { sources: "torrent", episodeImages: "none" };
  assert.equal(episode(1, 2).art, undefined);
  assert.equal(catalogCalls.length, 0);
});

test("the first anime episode is read from the API's text", async () => {
  const { firstAnimeEpisode } = await import("../src/plugin.ts");
  assert.equal(firstAnimeEpisode("31-32"), 31);
  assert.equal(firstAnimeEpisode("2, 19"), 2);
  assert.equal(firstAnimeEpisode("Ep.5"), 5);
  assert.equal(firstAnimeEpisode("Episode of East Blue, 312 (Intro)"), 312);
  assert.equal(firstAnimeEpisode(""), undefined);
});

test("an episode whose first anime episode has no still uses the next one it covers", () => {
  catalogGet = onePieceCatalogue({ 1: "", 2: "" });
  const meta = JSON.parse(fixture("metadata.json"));
  meta.arcs.find((a: any) => a.arc === 1).episodes[0].animeEpisodes = "1-3";
  routes[METADATA] = json(meta);
  assert.equal(episode(1, 1).art[0].url, "https://image.tmdb.org/t/p/w780/still3.jpg");
});

test("an episode the catalogue has without a still is asked about again a day later", () => {
  catalogGet = onePieceCatalogue({ 1: "" });
  assert.match(episode(1, 2).art[0].url, /posters\/piratezekk\/Season01\.png/);
  // TMDB adds the still later.
  catalogGet = onePieceCatalogue();
  assert.match(episode(1, 2).art[0].url, /posters\/piratezekk\/Season01\.png/, "not at once");
  advance(DAY + 1000);
  browse({});
  assert.equal(episode(1, 2).art[0].url, "https://image.tmdb.org/t/p/w780/still1.jpg");
});

test("the anime episodes an episode covers are read from the API's text", async () => {
  const { animeEpisodeNumbers } = await import("../src/plugin.ts");
  assert.deepEqual(animeEpisodeNumbers("1028,1031-1032"), [1028, 1031, 1032]);
  assert.deepEqual(animeEpisodeNumbers("1032-1034"), [1032, 1033, 1034]);
  assert.deepEqual(animeEpisodeNumbers("2, 19"), [2, 19]);
  assert.equal(animeEpisodeNumbers("1-100").length, 8, "long ranges are cut short");
  assert.deepEqual(animeEpisodeNumbers(""), []);
});

test("episode images follow the chosen order of preference", () => {
  catalogGet = onePieceCatalogue({ 1: "" });
  const crop = /posters\/piratezekk\/Season01\.png.*&precrop/;
  // Romance Dawn 03 has a still (anime episode 2); Romance Dawn 02 doesn't (anime episode 1).
  settings = { sources: "torrent", episodeImages: "poster_still" };
  assert.match(episode(1, 3).art[0].url, crop);
  settings = { sources: "torrent", episodeImages: "still" };
  assert.equal(episode(1, 3).art[0].url, "https://image.tmdb.org/t/p/w780/still2.jpg");
  assert.equal(episode(1, 2).art, undefined);
  // With no poster set, "Arc poster, then catalogue still" uses the still.
  settings = { sources: "torrent", episodeImages: "poster_still", posterSet: "none" };
  assert.equal(episode(1, 3).art[0].url, "https://image.tmdb.org/t/p/w780/still2.jpg");
  // The development builds' "anime" means the default order.
  settings = { sources: "torrent", episodeImages: "anime" };
  assert.equal(episode(1, 3).art[0].url, "https://image.tmdb.org/t/p/w780/still2.jpg");
  assert.match(episode(1, 2).art[0].url, crop);
});

test("quick update modes still read the whole set once a week", () => {
  settings = { sources: "torrent", updateEvery: "60m" };
  browse({});
  for (let i = 0; i < 6 * 24; i++) {
    advance(HOUR);
    browse({});
  }
  assert.equal(metadataFetches(), 1);
  advance(DAY + HOUR);
  browse({});
  assert.equal(metadataFetches(), 2);
});

test("the arc poster crop uses each poster's own size and stays inside it", async () => {
  const { posterCrop } = await import("../src/plugin.ts");
  setBundledData(
    { files: FIXTURE_FILES },
    { posters: { ...FIXTURE_POSTERS, official: [{ name: "Season08.jpg", w: 756, h: 1134 }], mizzoufan523: [{ name: "Season01.png", w: 1000, h: 1500 }] } },
  );
  // A smaller official poster: the same fractions of its own size.
  assert.match(posterCrop(poster("official", "Season08.jpg")), /&cx=91&cy=374&cw=575&ch=323&precrop/);
  // mizzoufan523's artwork fills the poster: the piece sits lower, clear of the logo.
  assert.match(posterCrop(poster("mizzoufan523", "Season01.png")), /&cx=50&cy=420&cw=900&ch=506&precrop/);
  // Image sizes are read from the start of PNG and JPEG files.
  // @ts-ignore: plain ES module
  const { imageSize } = await import("../scripts/data-format.mjs");
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  png.set([0, 0, 0x03, 0xe8, 0, 0, 0x05, 0xdc], 16);
  assert.deepEqual(imageSize(png), [1000, 1500]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x04, 0x6e, 0x02, 0xf4, 3, 0, 0, 0, 0]);
  assert.deepEqual(imageSize(jpg), [756, 1134]);
});

// ---------- console page and refresh ----------

test("Refresh catalogue now reads OnePacerr again at once and retries missing stills", () => {
  settings = { sources: "torrent", updateEvery: "daily" };
  browse({});
  assert.equal(metadataFetches(), 1);
  // A failed fetch is normally not retried for a day.
  advance(DAY + 1000);
  routes[METADATA] = () => ({ status: 503, body: "" });
  browse({});
  routes[METADATA] = file("metadata.json");
  kv.set("animestills", JSON.stringify({ found: { "2": [1, "/s2.jpg"] }, missing: { "1": Date.now() } }));
  const res = call("/ether/action/refresh");
  assert.equal(res.status, 200);
  assert.match(res.body.toast, /refreshed: 3 arcs, 16 episodes/);
  assert.equal(res.body.refresh, true);
  assert.equal(metadataFetches(), 3);
  // Known stills are kept; misses are forgotten.
  assert.deepEqual(JSON.parse(kv.get("animestills") as string), { found: { "2": [1, "/s2.jpg"] }, missing: {} });
});

test("a failed refresh says so", () => {
  routes[METADATA] = () => ({ status: 503, body: "" });
  const res = call("/ether/action/refresh");
  assert.equal(res.status, 200);
  assert.equal(res.body.toast.kind, "error");
  assert.match(res.body.toast.text, /HTTP 503/);
});

test("the console page shows the catalogue and the refresh button", () => {
  settings = { sources: "torrent", updateEvery: "60m" };
  browse({});
  const res = call("/ether/view/status");
  assert.equal(res.status, 200);
  assert.equal(res.body.spec.specVersion, 1);
  assert.equal(res.body.data.arcs, "3");
  assert.equal(res.body.data.episodes, "16");
  assert.equal(res.body.data.schedule, "Update catalogue: Every hour");
  assert.match(res.body.data.changed, /2026-11-23 22:41 UTC/);
  const json = JSON.stringify(res.body.spec);
  assert.ok(json.includes('"widget":"ether.actionButton","props":{"label":"$t:status_refresh","action":"refresh"}'));
});

test("placeholder episodes can be hidden, with arcs left empty and counts adjusted", () => {
  // In the fixture, Specials 1, 2, 4, 8, 9 and 10 have no released file.
  assert.equal(browse({ parentId: "arc-0" }).body.items.length, 10);
  assert.equal(browse({}).body.items[0].leafCount, 16);
  settings = { sources: "torrent", placeholders: "hide" };
  const specials = browse({ parentId: "arc-0" }).body.items;
  assert.deepEqual(specials.map((e: any) => e.index), [3, 5, 6, 7]);
  const arcs = browse({ parentId: "one-pace" }).body.items;
  assert.equal(arcs.find((a: any) => a.id === "arc-0").childCount, 4);
  // Wano's "[ONI]" stand-in cut is hidden too.
  const show = browse({}).body.items[0];
  assert.equal(show.leafCount, 9);
  assert.equal(call("/ether/v1/kinds/onepace/items/ep-0-1").status, 404);
  assert.ok(browse({ level: "episode", limit: 100 }).body.items.every((e: any) => e.playable));
  // An arc with nothing released is left out.
  const meta = JSON.parse(fixture("metadata.json"));
  for (const e of meta.arcs.find((a: any) => a.arc === 0).episodes) delete e.files;
  routes[METADATA] = json(meta);
  kv.clear();
  assert.deepEqual(browse({ parentId: "one-pace" }).body.items.map((a: any) => a.id), ["arc-1", "arc-35"]);
});

test("placeholder episodes are hidden by default", () => {
  settings = { sources: "torrent", placeholders: undefined };
  assert.deepEqual(browse({ parentId: "arc-0" }).body.items.map((e: any) => e.index), [3, 5, 6, 7]);
  assert.ok(!browse({ parentId: "arc-35" }).body.items.some((e: any) => e.index === 64));
});

test("stand-in cuts like [ONI] count as placeholders", async () => {
  const { isStandIn } = await import("../src/plugin.ts");
  assert.ok(isStandIn({ title: "[ONI] This is Otama!!", animeEpisodes: "" }));
  assert.ok(isStandIn({ title: "[SHAVED] Kuma Cut 04", animeEpisodes: "" }));
  assert.ok(!isStandIn({ title: "Anarchy in the BM", animeEpisodes: "1032-1034" }));
  assert.ok(!isStandIn({ title: "[Intro] Something", animeEpisodes: "312" }));
  // The fixture's Wano 64 is "[ONI] This is Otama!!". Shown, it plays like any episode.
  const next = 64;
  const shown = browse({ parentId: "arc-35" }).body.items;
  const oni = shown.find((e: any) => e.index === next);
  assert.ok(oni && oni.playable && !oni.unavailable);
  // Hidden, it's left out.
  settings = { sources: "torrent", placeholders: "hide" };
  const hidden = browse({ parentId: "arc-35" }).body.items;
  assert.equal(hidden.length, shown.length - 1);
  assert.ok(!hidden.some((e: any) => e.index === next));
});

// ---------- change feed ----------

const changesCall = (cursor: string, limit = 500) => call("/ether/v1/kinds/onepace/changes", { cursor, limit }).body;

test("the change feed answers a sync with nothing new in one call", () => {
  const start = changesCall("", 1);
  assert.deepEqual([start.upserts, start.deletes, start.complete], [[], [], true]);
  assert.match(start.nextCursor, /^v1\.[0-9a-f]+$/);
  const again = changesCall(start.nextCursor);
  assert.deepEqual([again.upserts, again.deletes, again.complete, again.nextCursor], [[], [], true, start.nextCursor]);
});

test("the change feed sends only the items that changed, in pages", () => {
  const start = changesCall("").nextCursor;
  // A new poster set changes the show's, every arc's and every episode's image.
  settings = { sources: "torrent", posterSet: "official" };
  const all = browse({ level: "episode", limit: 100 }).body.items.length + 1 + browse({ parentId: "one-pace" }).body.items.length;
  const pages: any[] = [];
  let cursor = start;
  for (let i = 0; i < 10; i++) {
    const p = changesCall(cursor, 8);
    pages.push(p);
    cursor = p.nextCursor;
    if (p.complete) break;
  }
  const upserts = pages.flatMap((p) => p.upserts);
  assert.ok(pages.length > 1, "paged at the limit");
  assert.ok(upserts.length > 0 && upserts.length <= all);
  assert.equal(new Set(upserts.map((u: any) => u.id)).size, upserts.length);
  assert.equal(upserts[0].id, "one-pace", "parents come first");
  // Caught up.
  const after = changesCall(cursor);
  assert.deepEqual([after.upserts.length, after.deletes.length], [0, 0]);
});

test("hidden placeholder episodes arrive as deletes", () => {
  const start = changesCall("").nextCursor;
  settings = { sources: "torrent", placeholders: "hide" };
  const p = changesCall(start);
  assert.deepEqual(p.deletes.sort(), ["ep-0-1", "ep-0-10", "ep-0-2", "ep-0-4", "ep-0-8", "ep-0-9", "ep-35-64"]);
  // The Specials arc and the show changed their counts.
  assert.ok(p.upserts.some((u: any) => u.id === "arc-0"));
  assert.ok(p.upserts.some((u: any) => u.id === "one-pace"));
});

test("a sync with nothing new answers without building the library again", () => {
  settings = { sources: "torrent" };
  catalogGet = onePieceCatalogue();
  const start = changesCall("").nextCursor;
  const calls = catalogCalls.length;
  // Nothing changed: the same cursor back, and no still lookups or item building.
  const quiet = changesCall(start);
  assert.deepEqual([quiet.upserts, quiet.deletes, quiet.nextCursor, quiet.complete], [[], [], start, true]);
  assert.equal(catalogCalls.length, calls);
  // A changed setting is a change.
  settings = { sources: "torrent", posterSet: "official" };
  assert.ok(changesCall(start).upserts.length > 0);
});

test("a sync whose still lookups ran out of time builds the library again next time", () => {
  settings = { sources: "torrent" };
  // Ether hasn't stored One Piece yet: lookups wait, so the answer can't be reused.
  const start = changesCall("").nextCursor;
  assert.equal(kv.get("feedcache"), undefined);
  catalogGet = onePieceCatalogue();
  const next = changesCall(start);
  assert.ok(next.upserts.length > 0, "the stills arrive at the next sync");
});

test("an unknown cursor gets every item once, and a fresh cursor", () => {
  const p = changesCall("v1.deadbeef");
  assert.equal(p.upserts.length, 1 + 3 + 16);
  assert.equal(p.deletes.length, 0);
  assert.equal(p.complete, true);
  assert.deepEqual(changesCall(p.nextCursor).upserts, []);
});

test("snapshots are capped", () => {
  for (const set of ["official", "piratezekk", "mizzoufan523", "none"]) {
    for (const ep of ["still_poster", "poster", "none"]) {
      settings = { sources: "torrent", posterSet: set, episodeImages: ep };
      changesCall("");
    }
  }
  assert.ok([...kv.keys()].filter((k) => k.startsWith("snap:")).length <= 10);
});
