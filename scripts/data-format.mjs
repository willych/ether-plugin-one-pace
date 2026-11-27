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

/** An image's [width, height] from the first bytes of a PNG or JPEG, or undefined. */
export function imageSize(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const u16 = (i) => (b[i] << 8) | b[i + 1];
  const u32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return [u32(16), u32(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xc3) return [u16(i + 7), u16(i + 5)];
      i += 2 + u16(i + 2);
    }
  }
  return undefined;
}
