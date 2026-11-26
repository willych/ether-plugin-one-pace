# Changelog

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
- **Usenet only** now explains why a play can't start: the search is still running, the search failed (with the indexer's error), or your indexers have no release of the episode. It answers before Ether stops waiting (25 seconds), where 1.0.0 could leave the play to time out.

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
