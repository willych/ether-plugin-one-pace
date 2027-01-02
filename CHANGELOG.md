# Changelog

## 1.0.7

### New

Ether's search now also asks the plugin, so it finds arcs and episodes by more than their titles. Thanks to [EsmailELBoBDev2](https://github.com/EsmailELBoBDev2) for this.

- **By number.** `arc 12`, `arc 12 episode 3`, `s12e03`, `Arlong Park 03`, or an item's id (`arc-12`, `ep-12-3`).
- **By what an episode covers.** A One Piece anime episode (`episode 37`) or manga chapter (`chapter 100`) finds the One Pace episodes that cover it, or the arc when OnePacerr lists only the arc's range. A saga's name (`East Blue Saga`) finds its arcs.
- **By link, file or torrent.** A onepace.net watch link, a file's CRC32 or name, or a torrent's info hash, magnet link or name. A torrent search only compares what's typed with the hashes and names in OnePacerr's data and answers with library items. Episodes still play only from releases your own indexers find, and the plugin still ships no hashes and builds no magnet links.

## 1.0.6

### Changed

- **New plugin id.** The plugin's id is now `community.onepace` instead of `com.willych.onepace.catalogue`. Nothing else about how it works has changed.
- Tested with Ether 0.4.2.

### Upgrading from 1.0.5 or earlier

Ether treats a new id as a different plugin, so this version doesn't arrive as an update to the one you have:

1. Note your One Pace settings, then install **One Pace** (`community.onepace`) and set them again.
2. Uninstall the old plugin (`com.willych.onepace.catalogue`). Until you do, you have two One Pace libraries.

The new plugin makes a new library, so watch history and favourites from the old one don't carry over. Uninstalling the old plugin deletes its library and that library's watch history.

## 1.0.5

### Changed

- **Another copy when one won't open.** When Ether can't open a release and asks again during the same press of Play (Ether 0.3.30 or later), the plugin offers the next matching release instead of the same one. Each version keeps up to four copies of each kind from the arc's search.
- **Clearer errors.** When OnePacerr can't be reached, Ether shows the reason on the library and the plugin's page, retries later, and doesn't count it toward switching the plugin off.
- **Faster Usenet listings.** Multi-episode posts are listed straight from the NZB when their file names are readable (Ether 0.3.29 or later). A post whose episode is inside an archive is listed again in full.
- **Posters hosted with the plugin.** Posters are now unchanged copies of OnePacerr's poster sets (MIT License) on this project's `posters` branch, linked straight from GitHub (`raw.githubusercontent.com`) instead of through the wsrv.nl image cache, so the plugin no longer uses wsrv.nl and a poster renamed or removed upstream keeps working. An episode with no anime still now shows its arc's whole poster instead of a 16:9 piece cut from it, since cutting the piece needed wsrv.nl; apps fit the poster into the episode's image themselves. Plex apps fetch every poster again once, under its new link.
- **Updating.** The README explains **Update from file…** (Ether 0.3.32 or later), which keeps the plugin's settings and stored data.
- Tested with Ether 0.3.35.

## 1.0.4

### Changed

- **Torrents only when they can play.** With Ether 0.3.23 or later, the plugin asks Ether whether you have a debrid service enabled. Without one, it skips torrents: plays come from Usenet, no torrent release is opened, and with only torrent indexers a play fails at once instead of searching. On Ether 0.3.22, nothing changes.
- Tested with Ether 0.3.23.

## 1.0.3

### Changed

- **Torrents come from your own indexers.** Episodes now play only from releases your indexers find, the way any title plays in Ether. The first play of an arc searches your indexers once for Usenet and torrent releases together. One Pace's own torrents are recognised by name (or info hash) and the episode's file is picked inside them, as before. You need a torrent indexer for torrents.
- The plugin no longer ships torrent info hashes or builds magnet links. Its file lists are keyed by torrent name, and episodes' details in Ether carry no torrent hashes or links.
- With no Usenet or torrent indexer enabled, plays fail at once instead of searching.
- **Quicker syncs.** A sync with nothing new answers at once instead of building the whole library again (about 4 seconds before).
- **Fewer indexer requests.** An arc's search stops once every episode has an exact match of each kind your indexers can return, instead of always running every query.
- A play reads only what's stored, so it never waits for the catalogue to be read again.
- Searches store only the files of a release that could be the arc's episodes, so the plugin keeps less data.
- Each search logs what every indexer returned, under **Plugins › One Pace**.

### New

- **Follow Ether's source order.** **Play from** has a new option, `Follow Ether's source order`, now the default: Ether orders an episode's Usenet and torrent releases by its own **Which source goes first** setting, which with **Start fastest** puts the one with the lower measured start time first. The preferred version still comes first.
- **Play from** has Ether's source order choices: `Follow Ether's source order`, `Usenet first`, `Debrid first`, `Always Usenet` and `Always cached debrid`. `Always Usenet` and `Always cached debrid` put every release of that kind first, even ahead of the preferred version from the other kind; `Always cached debrid` plays only torrents your debrid service already has cached. Ether falls back to the other kind in every choice.

### Upgrading from 1.0.2 or earlier

- Without a torrent indexer, plays come only from Usenet.
- If you never changed **Play from**, it becomes `Follow Ether's source order`. `Usenet, then torrents` and `Torrents, then Usenet` become `Usenet first` and `Debrid first`; `Usenet only` and `Torrents only` are gone, and become `Always Usenet` and `Always cached debrid`, which fall back to the other kind.
- Each arc is searched again at its first play after the update, now for torrents as well.

## 1.0.2

### Changed

- **No Usenet indexers, no wait.** When no Usenet indexer is enabled in Ether, the plugin skips the Usenet search, so the first play of an arc starts at once from torrents. With **Usenet only**, the play fails at once instead of waiting for a search.

### Fixed

- **Usenet only** while the search runs: the play stays pending, so Ether shows the episode as being prepared. 1.0.1 gave up after 20 seconds with an error, which Ether's apps showed as "temporarily unavailable".
- An episode inside a multi-episode bundle torrent whose file isn't known yet no longer answers "not found". Ether remembered that answer as "not available"; the episode is now tried again at the next play.
- The 1.0.1 notes said **Usenet only** explains why a play can't start. That explanation is only in the plugin's log; Ether's apps show their own message.

## 1.0.1

### New

- **Episode stills from Ether's catalogue.** Episodes now show the TMDB still of a One Piece anime episode they cover, read from Ether's own catalogue, with no TMDB key needed. If the first anime episode has no still, the plugin tries the next one the episode covers. Episodes without a still fall back to the arc poster.
- **Episode images setting.** Choose the order: `Catalogue still, then arc poster` (default), `Arc poster, then catalogue still`, `Catalogue still only`, `Arc poster only` or `None`.
- **Faster catalogue updates.** **Update catalogue** adds `Every 15 minutes`, `Every 30 minutes` and `Every hour`. These ask OnePacerr only for the time of its last change, and download the episode data only when something changed.
- **Refresh catalogue now.** A new **One Pace** page in Ether's console (under Plugins) shows the arc and episode counts, the stills found and when OnePacerr was last read. Its button reads OnePacerr again at once. The same action is in the console's search (⌘K or Ctrl+K) as **Refresh the One Pace catalogue**.
- **Placeholder episodes setting.** `Hide` (default) or `Show`. Placeholders are episodes One Pace hasn't released yet: Specials with no file, and the fan-made stand-in cuts OnePacerr lists in place of unreleased episodes (`[ONI]` in Wano, `[SHAVED]` in Egghead). Arcs with nothing else in them are hidden too.
- **One call per sync.** The plugin answers Ether's change feed, so a sync is a single call that returns only what changed, instead of a walk through all 37 arcs.

### Changed

- **Preferred version** now defaults to `Extended cut`.
- **Update catalogue** still defaults to `Daily`. **Update time** is now in UTC, and the **Time zone** setting is gone.
- Arc poster crops for episodes sit lower and are zoomed in, so the poster's border and title no longer show.
- **Usenet only** records why a play can't start in the plugin's log: the search is still running, the search failed (with the indexer's error), or your indexers have no release of the episode. Ether's apps show their own message, not the plugin's.

### Fixed

- With Usenet first, an episode stored inside a multi-episode bundle torrent now keeps its torrent as a fallback when Usenet has the episode too.

### Permissions

- New: **Catalog: read**, used to look up One Piece's anime episodes in Ether's catalogue for their stills.
- New capability: **UI**, for the One Pace console page and the refresh command.

### Upgrading from 1.0.0

- Ether asks you to approve the new permissions when you update.
- Settings you never changed take the new defaults. In particular, the extended cut becomes the preferred version, and placeholder episodes are hidden.
- A library created by 1.0.0 keeps walking every arc at each sync, because Ether only starts using the change feed on a library's first sync. To get the one-call syncs, remove the plugin and install it again.
- Plex apps may keep old episode images until their image cache is cleared. The README's **Updating posters in Plex apps** section explains how for each app.

## 1.0.0

First release.
