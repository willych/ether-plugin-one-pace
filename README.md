# One Pace poster sets

The poster images the [One Pace plugin for Ether](https://github.com/willych/ether-plugin-one-pace/tree/main) links to: `<set>/poster.png` for the show and `<set>/SeasonNN.png` (or `.jpg`) for each arc, numbered like the OnePacerr API's arcs.

They're copied unchanged from the `posters` folder of [eltharynd/OnePacerr](https://github.com/eltharynd/OnePacerr/tree/main/posters), which is released under the MIT License: see [LICENSE-OnePacerr](LICENSE-OnePacerr). This branch holds only images, so the plugin package stays small.

## Credits

- **piratezekk**, **mizzoufan523** and the **official** One Pace posters: the artists and the [One Pace](https://onepace.net) team, collected in [OnePacerr](https://github.com/eltharynd/OnePacerr) by [eltharynd](https://github.com/eltharynd). See OnePacerr's [poster sets](https://github.com/eltharynd/OnePacerr/blob/main/POSTER-SETS.md) to contribute a poster.

## Updating

`scripts/sync-posters.mjs` on the `main` branch copies new and changed posters from OnePacerr into a checkout of this branch. Commit and push them here before releasing a plugin version that lists them.
