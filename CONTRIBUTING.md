# Contributing

## Layout

- `src/plugin.ts`: the plugin, a hosted TypeScript plugin that Ether compiles and runs in its QuickJS runtime.
- `data/filelists.json` and `data/posters.json`: the bundle file lists and poster set lists shipped with the plugin. The poster list carries each poster's pixel size, which the arc poster crop (`POSTER_CROPS` in `src/plugin.ts`, per set) is measured in.
- `scripts/update-data.mjs`: rebuilds `data/` from the one-pace-api and OnePacerr repositories. `scripts/data-format.mjs` holds the formats, shared with the tests.
- `tests/plugin.test.ts`: offline tests that replay recorded OnePacerr data (`tests/fixtures/`) through the handler with a mocked host. `tests/fixtures.json` holds the resolve cases `ether plugin test` runs in Ether's runtime.

## Test

```sh
npm test
```

Node 22.18 or later runs the TypeScript tests directly. CI uses Node 26.

With an Ether CLI (from Ether's releases or an Ether checkout):

```sh
ether plugin check .
ether plugin test .
ether plugin pack -o com.willych.onepace.catalogue-<version>.etherpkg .
```

## Refresh the shipped lists

Before a release, refresh `data/` so new bundles and posters are included:

```sh
npm run update-data
```

## Re-sending stored items

Every item's etag carries an item format version (`ITEMS_VERSION` in `src/plugin.ts`). Ether's sync only re-stores items whose etag changed, so bumping it makes an update re-send the whole library.

## CI and releases

`.github/workflows/ci.yml` runs the offline tests, `ether plugin check` and `ether plugin test` on every push and pull request, once with Ether 0.3.22 and once with 0.3.21, the release the [Ether plugin marketplace](https://github.com/braedonsaunders/ether-plugins) checks packages with. The Ether CLI comes from Ether's releases, checked against their published SHA-256.

To release, bump `version` in `manifest.json` and `package.json`, commit, then push a tag with that version:

```sh
git tag v1.0.1
git push origin v1.0.1
```

`.github/workflows/release.yml` checks that the tag matches the manifest, runs the same checks, packs `com.willych.onepace.catalogue-<version>.etherpkg` from that commit and attaches it to a GitHub release. The run's summary holds the `plugins/com.willych.onepace.catalogue.yaml` entry for the marketplace, with the package's SHA-256 and `minEther: 0.3.22`. Submit it by pull request to the marketplace (see its `CONTRIBUTING.md`); for later versions, add the new `versions` entry to the existing file.
