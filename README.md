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
| Preferred version | `Standard` (default) or `Extended cut`. The other version is still offered. Episodes you already played keep their version: see [Switching versions for episodes you already played](#switching-versions-for-episodes-you-already-played). |
| Posters | `By piratezekk` (default), `By mizzoufan523`, `Official` or `None`. |
| Update catalogue | `Every 12 hours`, `Daily` (default) or `Weekly`. |
| Update time | `Any time` (default: a period after the last update) or an hour from `00:00` to `23:00` in **Time zone**. It runs at Ether's first library sync after that hour, so within 15 minutes of it. `Every 12 hours` runs at that hour and 12 hours later. |
| Time zone | The time zone for **Update time**, `UTC` by default. Plugins run on a UTC clock and Ether doesn't tell them the server's time zone, so pick your server's here. Zones with daylight saving follow the US, EU, Australian or New Zealand rules. |

## How it works

- **Catalogue.** The plugin reads the OnePacerr API on the schedule in **Update catalogue**, **Update time** and **Time zone**. Arcs and episodes the API adds appear in the library at the next update, with their torrents, CRC32s and durations. If the API answers with an error, the plugin keeps serving what it has and asks again at the next update (after an hour if it has nothing yet).
- **Sync.** Ether syncs the library every 15 minutes from the plugin's stored data; a sync makes no requests of its own. Ether doesn't sync when you save settings, so a changed setting (such as **Posters**) reaches the library at the next sync, within 15 minutes. **Sync** on the One Pace library in Ether's Libraries page applies it at once.
- **Episodes.** Each episode carries its manga chapters, anime episodes, duration, release date and versions (standard, extended cut, alternate).
- **Torrents.** Episodes play from One Pace's torrents through Ether's debrid pipeline. Most episodes are inside arc bundles, so the plugin picks the episode's file by the CRC32 One Pace puts in every file name. The plugin ships the file lists of the bundles it knows about (516 of 517 playable episodes). For a newer bundle, it asks Ether for the torrent's file list when you play and picks the file with the episode's CRC32. If neither works, it refuses to play rather than guess a file.
- **Usenet.** One Pace doesn't post to Usenet itself, so the plugin searches your indexers the first time any episode of an arc is played. That play waits up to about 18 seconds while the search runs, then later plays of that arc start at once. The search looks for `One Pace <arc>` and the arc's release names (for example `Onigashima Paced`), at most three queries, at most once a day per arc. An episode's file is found by the CRC32 or exact file name One Pace published first, then by One Pace's naming (`<arc> <episode number>`, as in `[One Pace][69-71] Arlong Park 01 [1080p][En Sub][565515E3].mp4`), also inside posted RAR, 7z and ZIP archives. Up to four multi-episode posts are opened per arc, two of them extended-cut posts when the arc has extended cuts. If the search takes too long, that play goes on with torrents.
- **Versions.** 15 episodes have an extended cut. For those, both versions are offered and the preferred one comes first, whether it plays from Usenet or a torrent; within a version, **Play from** decides between Usenet and torrents. A Usenet file is the extended cut when its name says "Extended", or when it is in a post titled "Extended" and the episode has an extended cut. Ether asks the plugin again every 15 minutes, so a changed **Preferred version** or **Play from** reaches the next play within 15 minutes, without a resync.
- **Posters.** Posters come from the OnePacerr poster sets: piratezekk (the default) has the show and all 37 arcs, Specials included. mizzoufan523 has 36 arcs (no Specials) and no show poster, so the official show poster is used with it. Official has the show and 33 of 37 arcs (no Specials, 7, 11 or 25). An arc with no poster in the set shows the show's poster. Which posters each set has ships with the plugin, so changing the set makes no request.
- **Episode images.** Episodes have no images of their own, so each episode gets a 16:9 image cut from the top of its arc's poster in the chosen set (the artwork above the arc's title). An arc with no poster in the set uses the show's poster. With **Posters** set to `None`, episodes have no image.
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

- **Network:** `onepacerr.com`, for the One Pace metadata. Poster and episode images are links to wsrv.nl that Ether downloads with its own image service, not through the plugin, so wsrv.nl isn't a plugin permission.
- **Sources: search:** Usenet searches and file lists through your indexers, and torrent file lists through your debrid service. No indexer links or keys reach the plugin, and Ether keeps each NZB it fetches, so repeat plays don't ask your indexers again. Each arc's Usenet search costs up to three indexer searches and four NZB downloads, at most once a day.

## Limits

- **One Pace has its own library.** Ether keeps a plugin's content in a library of its own: a plugin library holds only that plugin's items, and a TV library only takes TV sources from TMDB, TheTVDB or catalogue lists, which identify shows by their TMDB, TheTVDB or IMDb ids. One Pace has none of those ids, so it can't be added to an existing TV library. Plex shows it as a separate TV section, and Jellyfin and Emby as a separate TV shows library. You can rename the library in Ether's Libraries page.
- **No real episode stills.** Each episode shows a crop of its arc's poster. onepace.net has episode stills, but no API serves them, and the image links on its pages change with every site update, so they can't be linked to reliably.
- **New posters arrive with plugin updates.** A poster added to a set later (for example for a new arc) appears with the next plugin update. Until then that arc shows the show's poster.
- One Pace itself only releases torrents. Usenet playback depends on someone having posted the release and your indexers carrying it. Posts with obfuscated names inside unreadable archives can't be matched to an episode.
- The Usenet search is per arc and runs on demand, never as a library-wide sweep, to stay inside indexer API limits.
- Episodes with no released file (most Specials) are shown as unavailable.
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
