// The formats of the lists shipped in data/, shared by update-data.mjs and
// the tests.

const text = (v) => (typeof v === "string" ? v.trim() : "");
const basename = (p) => p.split(/[\/]/).pop() || p;
// A torrent's name, from its magnet.
const nameOf = (m) => {
  const x = /[?&]dn=([^&]*)/.exec(m || "");
  if (!x) return "";
  try {
    return decodeURIComponent(x[1].replace(/\+/g, " ")).trim();
  } catch {
    return "";
  }
};

/**
 * data/filelists.json: torrent name -> [[file name, CRC32], ...], from
 * one-pace-api's pre-processed magnetURIs.json and the batch lists
 * (onigashima.json, shaved.json). Keyed by name, not info hash: the plugin
 * ships no torrent hashes or links, and recognises a torrent in the owner's
 * indexer results by its name.
 */
export function buildFileLists(magnetURIs, batches) {
  const files = {};
  const add = (torrent, name, crc) => {
    if (!torrent || !name) return;
    const list = (files[torrent] ||= []);
    if (!list.some((f) => f[0] === name)) list.push(crc ? [name, crc.toUpperCase()] : [name]);
  };
  for (const m of magnetURIs || []) for (const f of m.files || []) add(nameOf(text(m.magnetURI)) || text(m.name), basename(text(f.name) || text(f.path)), text(f.crc32));
  for (const batch of batches || []) for (const f of batch || []) add(nameOf(text(f.magnetURI)), basename(text(f.filename)), text(f.CRC32));
  return files;
}

/** data/posters.json: one set's poster files [{name, sha}], from a GitHub folder listing. */
export function buildPosterList(listing) {
  return (listing || [])
    .filter((f) => (!f.type || f.type === "file") && /^(poster|Season\d+)\.(png|jpe?g|webp)$/i.test(f.name))
    .map((f) => (f.sha ? { name: f.name, sha: f.sha } : { name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}
