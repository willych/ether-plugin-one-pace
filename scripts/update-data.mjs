// Refreshes the lists shipped with the plugin (data/*.json) from the
// one-pace-api and OnePacerr repos on GitHub. Run before a release:
//   npm run update-data
// The plugin itself never contacts GitHub; these files are its only copy.
import { writeFileSync } from "node:fs";
import { buildFileLists, buildPosterList } from "./data-format.mjs";

const UA = { "User-Agent": "ether-plugin-one-pace data script" };
const CDN = (repo, path) => `https://cdn.jsdelivr.net/gh/eltharynd/${repo}@main/${path}`;
const SETS = ["official", "piratezekk", "mizzoufan523"];

async function json(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

const files = buildFileLists(await json(CDN("one-pace-api", "pre-processed/magnetURIs.json")), [
  await json(CDN("one-pace-api", "pre-processed/onigashima.json")),
  await json(CDN("one-pace-api", "pre-processed/shaved.json")),
]);
const posters = {};
// The posters the plugin links to: its own copies on the `posters` branch
// (scripts/sync-posters.mjs fills them from OnePacerr).
for (const set of SETS) posters[set] = buildPosterList(await json(`https://api.github.com/repos/willych/ether-plugin-one-pace/contents/${set}?ref=posters`));

const at = new Date().toISOString();
writeFileSync(new URL("../data/filelists.json", import.meta.url), JSON.stringify({ at, files }) + "\n");
writeFileSync(new URL("../data/posters.json", import.meta.url), JSON.stringify({ at, posters }, null, 1) + "\n");
console.log(`${Object.keys(files).length} torrents, ${Object.values(files).flat().length} files; posters: ${SETS.map((s) => `${s} ${posters[s].length}`).join(", ")}`);
