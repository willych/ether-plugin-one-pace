# One Pace for Ether

[One Pace](https://onepace.net) is a fan edit of the One Piece anime that follows the manga's pacing: it cuts filler and padding, so arcs run far shorter than the original episodes. Because it's a fan project, it isn't listed on TMDB or TheTVDB. Ether finds and plays movies and shows through those catalogues, so on its own it can't show One Pace as a show, and can't find or match its releases.

This plugin fills that gap. It adds a **One Pace** library to Ether with the show, every arc as a season (Specials are season 0), and every episode, with their titles, descriptions, manga chapters and posters. Metadata comes from the [OnePacerr API](https://onepacerr.com/api/v1/docs/), and new episodes appear as One Pace releases them. Episodes play through the providers you've set up in Ether, and show up in Plex, Jellyfin, Emby and Ether's own apps like any other show.

Needs Ether 0.3.22 or later. The plugin's only outbound requests go to `onepacerr.com`.

## Install

Install **One Pace** from **Plugins › Marketplace** in Ether once it's listed there, or download the `.etherpkg` from this project's releases and add it in **Server › Plugins › Add**. Review the permissions and enable it. The One Pace library appears after the first sync.

For Usenet you need indexers and a Usenet provider set up in Ether. For torrents you need a debrid service. With **Cached torrents only** turned off, Ether sends uncached torrents to your debrid service and answers "preparing" until they are ready.

## Settings

| Setting | Effect |
|---|---|
| Play from | `Usenet, then torrents` (default), `Torrents, then Usenet`, `Usenet only` or `Torrents only`. With both, Ether tries the second when the first fails. |
| Preferred version | `Extended cut` (default) or `Standard`. The other version is still offered. Episodes you already played keep their version: see [Switching versions for episodes you already played](#switching-versions-for-episodes-you-already-played). |
| Placeholder episodes | `Hide` (default) or `Show`: episodes One Pace hasn't released yet. That's episodes with no file, such as most Specials, shown as unavailable, and the fan-made stand-in cuts OnePacerr lists for parts of an arc One Pace hasn't edited yet, titled `[ONI]` (Wano) or `[SHAVED]` (Egghead), which play. Hidden, they're left out of the library, and so is an arc with nothing else. A change shows in the library at Ether's next sync (within 15 minutes); for it to show at once, use **Sync now** on the library. |
| Posters | `By piratezekk` (default), `By mizzoufan523`, `Official` or `None`. |
| Episode images | Which image an episode shows, in order of preference: `Catalogue still, then arc poster` (default), `Arc poster, then catalogue still`, `Catalogue still only`, `Arc poster only` or `None`. A catalogue still is Ether's TMDB still of the first One Piece anime episode the episode covers that has one; an arc poster is a 16:9 piece of the artwork in its arc's poster from **Posters**, without the border. |
| Update catalogue | `Every 15 minutes`, `Every 30 minutes`, `Every hour`, `Every 12 hours`, `Daily` (default) or `Weekly`. Hourly or more often, the plugin asks OnePacerr for the time of its last change and downloads the episode data only when that changed. Every 12 hours, daily and weekly download it on that schedule. |
| Update time | For `Every 12 hours`, `Daily` and `Weekly`: `Any time` (default: a period after the last update) or an hour from `00:00 UTC` to `23:00 UTC`. Plugins run on a UTC clock, and Ether doesn't tell them the server's time zone. It runs at Ether's first library sync after that hour, so within 15 minutes of it. `Every 12 hours` runs at that hour and 12 hours later. |

### Refresh catalogue now

The plugin adds a **One Pace** page to Ether's console (under Plugins) with what the catalogue holds: arcs, episodes, anime stills found, when it last read OnePacerr and when OnePacerr last changed. Its **Refresh catalogue now** button reads OnePacerr's episode data again at once, whatever the schedule, and looks up anime stills again that weren't found. The same command is in the console's search (⌘K or Ctrl+K) as **Refresh the One Pace catalogue**. The library shows the changes at Ether's next sync, or at once with **Sync** on the library. Ether's own **Sync now** and **Full re-sync** only re-read what the plugin already holds; they don't make it read OnePacerr again.

## How it works

- **Catalogue.** The plugin reads the OnePacerr API as **Update catalogue** says. Every 15 minutes, 30 minutes or hour, it asks OnePacerr for the time of its last change (a request of a few bytes) and reads the episode data again only when that changed, plus once a week regardless. OnePacerr looks for new One Pace releases every 15 minutes, so new arcs and episodes reach the library about as soon as OnePacerr has them, with their torrents, CRC32s and durations. Every 12 hours, daily and weekly read the episode data on that schedule, at **Update time**. If the API answers with an error, the plugin keeps serving what it has and asks again later (after an hour if it has nothing yet).
- **Sync.** Ether syncs the library every 15 minutes from the plugin's stored data; a sync makes no requests of its own. The plugin answers Ether's change feed, so a sync is one call that returns only the items that changed (none, most of the time), instead of a walk through every arc. That starts with a library's first sync: a library made by an earlier build keeps walking every arc, until the plugin is removed and installed again. Ether doesn't sync when you save settings, so a changed setting (such as **Posters**) reaches the library at the next sync, within 15 minutes. **Sync** on the One Pace library in Ether's Libraries page applies it at once.
- **Episodes.** Each episode carries its manga chapters, anime episodes, duration, release date and versions (standard, extended cut, alternate).
- **Torrents.** Episodes play from One Pace's torrents through Ether's debrid pipeline. Most episodes are inside arc bundles, so the plugin picks the episode's file by the CRC32 One Pace puts in every file name. The plugin ships the file lists of the bundles it knows about (516 of 517 playable episodes). For a newer bundle, it asks Ether for the torrent's file list when you play and picks the file with the episode's CRC32. If neither works, it refuses to play rather than guess a file.
- **Usenet.** One Pace doesn't post to Usenet itself, so the plugin searches your indexers the first time any episode of an arc is played. That play waits up to about 18 seconds while the search runs, then later plays of that arc start at once. The search looks for `One Pace <arc>` and the arc's release names (for example `Onigashima Paced`), at most three queries, at most once a day per arc. An episode's file is found by the CRC32 or exact file name One Pace published first, then by One Pace's naming (`<arc> <episode number>`, as in `[One Pace][69-71] Arlong Park 01 [1080p][En Sub][565515E3].mp4`), also inside posted RAR, 7z and ZIP archives. Up to four multi-episode posts are opened per arc, two of them extended-cut posts when the arc has extended cuts. If you have no Usenet indexers enabled in Ether, there's no search and no wait. If the search takes too long, or your indexers fail or find nothing, that play goes on with torrents. With `Usenet only`, a play during the search waits, and Ether shows the episode as being prepared; once the search is done, the next play uses what it found. When there's nothing to play, the reason (no Usenet indexers, a failed search, or no release of the episode) is in the plugin's log under Plugins; Ether's apps show their own message.
- **Versions.** 15 episodes have an extended cut. For those, both versions are offered and the preferred one comes first, whether it plays from Usenet or a torrent; within a version, **Play from** decides between Usenet and torrents. A Usenet file is the extended cut when its name says "Extended", or when it is in a post titled "Extended" and the episode has an extended cut. Ether asks the plugin again every 15 minutes, so a changed **Preferred version** or **Play from** reaches the next play within 15 minutes, without a resync.
- **Posters.** Posters come from the OnePacerr poster sets: piratezekk (the default) has the show and all 37 arcs, Specials included. mizzoufan523 has 36 arcs (no Specials) and no show poster, so the official show poster is used with it. Official has the show and 33 of 37 arcs (no Specials, 7, 11 or 25). An arc with no poster in the set shows the show's poster. Which posters each set has ships with the plugin, so changing the set makes no request.
- **Episode images.** One Pace episodes have no images of their own. The API lists the One Piece anime episodes each one covers, and Ether's own catalogue holds One Piece from TMDB, so the plugin asks it for the still of the first of those episodes, moving on to the next one when the first has none; it needs no TMDB key of its own and picks up newly aired episodes by itself. Each still is looked up once and kept; a lookup that finds nothing, or an episode TMDB has no still for yet, is tried again a day later, and if Ether refuses lookups the plugin leaves them for a day. The first syncs fill the stills in a few arcs at a time. The other kind of episode image is a 16:9 piece of the artwork in the arc's poster from the chosen set, cut inside the poster's border, frame and title, or of the show's poster for an arc the set has no poster for. **Episode images** sets which comes first.
- **Where poster images come from.** Ether only accepts artwork as public image links, which it downloads itself, so poster images can't be stored inside the plugin. Each poster is a link to [wsrv.nl](https://wsrv.nl), a free image cache. Ether downloads each poster once and keeps it in its own disk cache.

## Switching versions for episodes you already played

Changing **Preferred version** applies to episodes you haven't played yet. For an episode you already played, Ether reuses the copy it saved from that play and doesn't ask the plugin again: for up to 15 minutes from a torrent, and with no time limit from Usenet. Resyncing the library or clearing caches doesn't change it.

To switch an episode you already played:

1. In Plex, open the episode and choose **… › Play Version**, then the version you want (the extended cut or the standard version).
2. Let it play for about 2 minutes (5% of the episode).

Ether then remembers that version for you on that episode, and later plays use it. Each viewer picks for themselves, and each episode is picked once.

## Updating posters in Plex apps

After you change **Posters**, Ether has the new posters by the next sync (or at once with **Sync** in Ether's Libraries page). Plex apps can still show the old ones, because they keep images on the device by link.

- **With poster overlays or Custom posters (a poster source such as RPDB) on in Ether,** each poster's link changes with the poster, so apps fetch the new one by themselves. Reopen the library.
- **With both off,** Ether's link for a plugin item's poster never changes. The show, the arcs and the episodes keep their old images in each app until that app's image cache is cleared:

| App | How to clear its images |
|---|---|
| Plex Web (app.plex.tv in a browser) | Reload with the cache skipped (Ctrl+Shift+R on Windows and Linux, Cmd+Shift+R on macOS). If posters stay old, clear the browser's cached images and files. |
| Android phones and tablets, Android TV, Google TV, NVIDIA Shield | Device **Settings › Apps › Plex › Storage › Clear cache**. Don't use **Clear data** or **Clear storage**, which signs you out. |
| Amazon Fire TV | **Settings › Applications › Manage Installed Applications › Plex › Clear cache**. |
| iPhone, iPad, Apple TV | iOS and tvOS have no cache button. Delete the Plex app and install it again, then sign in. |
| Roku | Remove the Plex channel, restart the Roku (**Settings › System › Power › System restart**), then add Plex again. |
| Samsung, LG and other smart TVs, game consoles | Uninstall the Plex app and install it again. |
| Plex desktop app and Plex HTPC | Quit the app fully and open it again. If posters stay old, uninstall and reinstall it. |

Ether itself always serves the current poster, so only the app's own copy is out of date.

## Permissions

- **Network:** `onepacerr.com`, for the One Pace metadata. Poster and episode images are links to wsrv.nl and TMDB's image server that Ether downloads with its own image service, not through the plugin, so they aren't plugin permissions.
- **Catalog: read:** looks up One Piece's anime episodes in Ether's catalogue, for their stills.
- **Sources: search:** Usenet searches and file lists through your indexers, and torrent file lists through your debrid service. No indexer links or keys reach the plugin, and Ether keeps each NZB it fetches, so repeat plays don't ask your indexers again. Each arc's Usenet search costs up to three indexer searches and four NZB downloads, at most once a day.

## Limits

- **One Pace has its own library.** Ether keeps a plugin's content in a library of its own: a plugin library holds only that plugin's items, and a TV library only takes TV sources from TMDB, TheTVDB or catalogue lists, which identify shows by their TMDB, TheTVDB or IMDb ids. One Pace has none of those ids, so it can't be added to an existing TV library. Plex shows it as a separate TV section, and Jellyfin and Emby as a separate TV shows library. You can rename the library in Ether's Libraries page.
- **Episode stills are the anime's.** An episode's still is TMDB's image for the first One Piece anime episode it covers that has one, not a frame from One Pace's own edit. onepace.net has its own stills, but no API serves them, and the image links on its pages change with every site update, so they can't be linked to reliably. Stills need TMDB in Ether: with TMDB turned off, or with One Piece's details or episode order from TheTVDB, Ether's catalogue lays out One Piece's episodes differently and episodes use the arc poster crop.
- **No live push.** OnePacerr also offers a WebSocket for live updates, but Ether's hosted plugins only run while Ether calls them and can only make plain HTTP requests, so the plugin checks for changes on a schedule instead.
- **New posters arrive with plugin updates.** A poster added to a set later (for example for a new arc) appears with the next plugin update. Until then that arc shows the show's poster.
- One Pace itself only releases torrents. Usenet playback depends on someone having posted the release and your indexers carrying it. Posts with obfuscated names inside unreadable archives can't be matched to an episode.
- The Usenet search is per arc and runs on demand, never as a library-wide sweep, to stay inside indexer API limits.
- Episodes with no released file (most Specials) and stand-in cuts (`[ONI]`, `[SHAVED]`) are left out unless **Placeholder episodes** is set to `Show`. Shown, episodes with no file are unavailable and stand-in cuts play. Stand-in cuts have no anime episodes, so they show the arc poster crop.
- Item ids are `one-pace`, `arc-<n>` and `ep-<arc>-<episode>`. They follow One Pace's arc and episode numbers. If One Pace renumbers an arc, watch state for that arc's episodes moves with the numbers.
- This plugin is not affiliated with One Pace or OnePacerr.

## Credits

This plugin wouldn't be possible without the work of the One Pace community:

- **[One Pace](https://onepace.net):** the team behind the fan edit itself.
- **[One Pace public API](https://github.com/eltharynd/one-pace-api)** by [eltharynd](https://github.com/eltharynd): the metadata, release files and bundle file lists this plugin reads, served at onepacerr.com.
- The custom poster artwork sets:
  - `piratezekk` (the default) by **[/u/piratezekk](https://reddit.com/user/piratezekk)**, with name spelling fixes and a matching Elbaph poster by **@3** from [One Pace's Discord](https://discord.com/invite/pacing).
  - `mizzoufan523` by **[/u/Mizzoufan523](https://reddit.com/user/Mizzoufan523)**.
  - `official` by **[One Pace's team](https://onepace.net)**.

## Contributing

Building, testing and releasing the plugin are described in [CONTRIBUTING.md](CONTRIBUTING.md).
