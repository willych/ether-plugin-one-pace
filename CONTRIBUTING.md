# Contributing

Thanks for helping with the One Pace plugin for Ether. Bug reports, fixes and new poster or data sources are all welcome.

## Ground rules

These keep the plugin listable in the [Ether plugin marketplace](https://github.com/braedonsaunders/ether-plugins). A change that breaks one won't be merged.

- **The owner brings their own sources.** Episodes play only from releases the owner's indexers find, through Ether's Usenet and debrid pipelines. The plugin never ships torrent info hashes, magnet links or NZB links, and never builds one. `data/filelists.json` is keyed by torrent name for that reason, and episode hints carry no hashes or links. Hashes from the OnePacerr API are used only for matching: to recognise One Pace's torrents among the owner's search results, and to find the episode when someone searches the library for a torrent's hash or magnet link. They are never returned or played from.
- **One network host.** The plugin only contacts `onepacerr.com`. Posters are links to GitHub (`raw.githubusercontent.com`) that Ether fetches itself, and anime stills come from Ether's own catalogue. A new host is a new permission and needs a good reason.
- **Minimum permissions.** `network: onepacerr.com`, `sources: search` and `catalog: read`, and the `ui` capability for the console page. Explain any change in the pull request.
- **Bounded work.** Indexer searches run once per arc per day, in a job, only when someone plays an episode; never as a library-wide sweep. Keep requests to OnePacerr, indexers and Ether's catalogue capped as they are now.

## Reporting a problem

Open an issue with:

- your Ether version and the plugin's version (**Plugins › Installed**),
- the episode (arc and episode number, or its id such as `ep-35-62`),
- the plugin's log lines and recent calls for it (**Plugins › One Pace**). Each search logs what every indexer returned, which usually shows why an episode didn't play,
- your **Play from** and **Preferred version** settings.

Leave out indexer names you'd rather not share, API keys and links.

## Layout

- `src/plugin.ts`: the whole plugin, a hosted TypeScript plugin that Ether compiles and runs in QuickJS. Its sections, in order: the catalogue (OnePacerr's metadata, kept in KV and refreshed on the **Update catalogue** schedule), items and browse, live search, the change feed, episode images, playback (the per-arc indexer search and release matching), resolve, and the console page.
- `manifest.json`, `settings.schema.json` and `i18n/en.json`: the plugin's identity, permissions, settings and every visible string.
- `data/filelists.json`: the files inside One Pace's torrents, keyed by torrent name, so an episode's file in an arc bundle is known without opening it.
- `data/posters.json`: each poster set's files with their Git blob ids, listed from the `posters` branch. A poster's link carries its blob id, so a poster changed on GitHub gets a new link.
- The `posters` branch: unchanged copies of OnePacerr's poster sets (MIT, with its license), which the poster links point to. It holds only images, so they never end up in the plugin package.
- `scripts/update-data.mjs`: rebuilds `data/` from the one-pace-api repository and the `posters` branch. `scripts/sync-posters.mjs` copies new and changed posters from OnePacerr into a checkout of the `posters` branch. `scripts/data-format.mjs` holds the formats, shared with the tests.
- `tests/plugin.test.ts`: offline tests that replay recorded OnePacerr data (`tests/fixtures/`) through the handler with a mocked Ether host, including a fake indexer.
- `tests/fixtures.json`: the recorded cases `ether plugin test` runs in Ether's own runtime, offline.

## How a play finds its release

1. The first play of an arc answers `pending` and starts `/ether/job/search`.
2. The job searches the owner's indexers once for the arc: `One Pace <arc>`, then the arc's torrent names, at most three queries.
3. Results are matched to episode versions: One Pace's own torrent by name or hash (its file from `data/filelists.json`), then by the CRC32 or exact file name in a release's title or files, then by One Pace's naming (`<arc> <episode>`). Up to four multi-episode releases of each kind are listed per arc.
4. Later plays read the stored matches and answer at once, ordered by **Play from** and **Preferred version**. With **Follow Ether's source order**, each version's Usenet and debrid releases share a `tier`, so Ether's own source router orders them.

Ether shows the viewer its own message for a failed play, not the plugin's, so reasons go to the plugin's log. A 404 tells Ether the episode isn't available and Ether remembers it, so use it only when that's true; use 502 for anything temporary.

## Develop and test

```sh
npm test
```

Node 22.18 or later runs the TypeScript tests directly; CI uses Node 26. Add or update a test with every change in behaviour.

Then check the package with the Ether CLI, from [Ether's releases](https://github.com/braedonsaunders/ether/releases), with both versions CI uses:

```sh
ether plugin check .
ether plugin test .
ether plugin pack -o community.onepace-<version>.etherpkg .
```

To try a build, upload the `.etherpkg` on an Ether server of your own under **Server › Plugins › Add**, or, if One Pace is already installed there, with **Update from file…** in its menu (Ether 0.3.32 or later), which keeps its settings and stored data. Use a server of your own, not one other people use. Offline tests can't show that playback works: play an episode with a Usenet and a torrent indexer set up, then read the plugin's log.

## Wording

Ether checks visible text, and so does the marketplace:

- Every label, option and hint is an `$t:` key with its English text in `i18n/en.json`.
- Sentence case, no exclamation marks, no em or en dashes, and no "just", "simply" or "easily".
- A setting's label is at most 40 characters; its hint is one sentence of at most 120.
- Names follow Ether's own where they mean the same thing, as **Play from** follows Ether's source order.

Keep the README in step with behaviour: settings, how it works, permissions and limits.

## Data

Before a release, copy any new or changed posters from OnePacerr to the `posters` branch, then refresh `data/`, so new torrents and posters are included:

```sh
git worktree add ../one-pace-posters posters
npm run sync-posters -- ../one-pace-posters
# commit and push the posters branch if anything was copied, then:
npm run update-data
```

Push the `posters` branch before releasing a version that lists a new poster, or its link won't load. Posters removed upstream are kept, so older versions' links keep working.

A torrent missing from the list still plays: its file is found by CRC32 in a listing at play time.

## Stored data

- Every item's etag carries an item format version (`ITEMS_VERSION`). Bump it when items change shape, so an update re-sends the whole library.
- The stored catalogue carries a format (`STORE_FORMAT`). Bump it when stored episodes gain a field, so an update reads OnePacerr again once.
- Search results are kept per arc under a versioned key (`search3:`). Change the prefix when their shape changes.

## Versions and releases

Versions follow SemVer, in small steps: most releases are a patch. Add the changes to `CHANGELOG.md` under the new version, with upgrade notes when settings or behaviour change for existing owners.

`.github/workflows/ci.yml` runs the offline tests, `ether plugin check` and `ether plugin test` on every push and pull request, with Ether 0.4.2 (the latest, and the release the marketplace checks packages with) and 0.3.22 (the oldest the plugin supports, which packs releases). The Ether CLI is downloaded from Ether's releases and checked against their SHA-256.

To release, bump `version` in `manifest.json` and `package.json`, commit, and push a tag with that version:

```sh
git tag v<version>
git push origin v<version>
```

`.github/workflows/release.yml` checks that the tag matches the manifest, runs the same checks, packs `community.onepace-<version>.etherpkg` and attaches it to a GitHub release. Packing is reproducible, so the asset's SHA-256 matches a local build of the same commit. Paste the version's changelog section into the release notes above the `minEther:` line, and keep that line: the marketplace's release sync reads it.

## Marketplace

The plugin is listed through `plugins/community.onepace.yaml` in [braedonsaunders/ether-plugins](https://github.com/braedonsaunders/ether-plugins). It's also in that repository's `community.txt`, so a pull request for each new release is opened there within about an hour, and a maintainer merges it. If that doesn't happen, the release run's summary prints the new version's entry, with its SHA-256 and `minEther: 0.3.22`: add it at the top of `versions:` by pull request, keeping the older versions. Changes to the plugin's name, description or icon always need a pull request. Follow that repository's `CONTRIBUTING.md` and pull request template; a release that widens permissions is reviewed like a new plugin.
