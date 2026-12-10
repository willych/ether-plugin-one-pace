// Copies new and changed posters from OnePacerr (MIT) into a checkout of
// this repository's `posters` branch, which the plugin's poster links point
// to. Posters OnePacerr removes are kept, so links in older plugin versions
// keep working.
//
//   git worktree add ../one-pace-posters posters
//   node scripts/sync-posters.mjs ../one-pace-posters
//   (then commit and push the posters branch, and run npm run update-data)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SETS = ["official", "piratezekk", "mizzoufan523"];
const UA = { "User-Agent": "ether-plugin-one-pace data script" };
const IMAGE = /\.(png|jpe?g|webp)$/i;

const dir = process.argv[2];
if (!dir || !existsSync(join(dir, ".git"))) {
  console.error("Usage: node scripts/sync-posters.mjs <checkout of the posters branch>");
  process.exit(1);
}

// Git's blob id for a file's bytes, the same id the GitHub listing gives.
const blobId = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

let changed = 0;
for (const set of SETS) {
  const r = await fetch(`https://api.github.com/repos/eltharynd/OnePacerr/contents/posters/${set}?ref=main`, { headers: UA });
  if (!r.ok) throw new Error(`OnePacerr ${set}: HTTP ${r.status}`);
  mkdirSync(join(dir, set), { recursive: true });
  for (const f of await r.json()) {
    if (f.type !== "file" || !IMAGE.test(f.name)) continue;
    const path = join(dir, set, f.name);
    if (existsSync(path) && blobId(readFileSync(path)) === f.sha) continue;
    const img = await fetch(f.download_url, { headers: UA });
    if (!img.ok) throw new Error(`${set}/${f.name}: HTTP ${img.status}`);
    const bytes = Buffer.from(await img.arrayBuffer());
    if (blobId(bytes) !== f.sha) throw new Error(`${set}/${f.name}: downloaded bytes don't match OnePacerr's blob id`);
    writeFileSync(path, bytes);
    console.log(`${set}/${f.name}`);
    changed++;
  }
}
console.log(changed ? `${changed} posters copied or updated; commit and push the posters branch.` : "Posters are up to date.");
