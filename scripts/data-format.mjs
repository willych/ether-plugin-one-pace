// The formats of the lists shipped in data/, shared by update-data.mjs and
// the tests.

const text = (v) => (typeof v === "string" ? v.trim() : "");
const basename = (p) => p.split(/[\/]/).pop() || p;
const hashOf = (m) => (/btih:([0-9a-fA-F]{40})/.exec(m)?.[1] || "").toLowerCase();

/**
 * data/filelists.json: torrent info hash -> [[file name, CRC32], ...], from
 * one-pace-api's pre-processed magnetURIs.json and the batch lists
 * (onigashima.json, shaved.json).
 */
export function buildFileLists(magnetURIs, batches) {
  const files = {};
  const add = (hash, name, crc) => {
    hash = hash.toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(hash) || !name) return;
    const list = (files[hash] ||= []);
    if (!list.some((f) => f[0] === name)) list.push(crc ? [name, crc.toUpperCase()] : [name]);
  };
  for (const m of magnetURIs || []) for (const f of m.files || []) add(hashOf(text(m.magnetURI)), basename(text(f.name) || text(f.path)), text(f.crc32));
  for (const batch of batches || []) for (const f of batch || []) add(text(f.hash) || hashOf(text(f.magnetURI)), basename(text(f.filename)), text(f.CRC32));
  return files;
}

/** data/posters.json: one set's poster files [{name, sha}], from a GitHub folder listing. */
export function buildPosterList(listing) {
  return (listing || [])
    .filter((f) => (!f.type || f.type === "file") && /^(poster|Season\d+)\.(png|jpe?g|webp)$/i.test(f.name))
    .map((f) => (f.sha ? { name: f.name, sha: f.sha } : { name: f.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
}
