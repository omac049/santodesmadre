# Santo Desmadre

A static-first, bilingual music discovery project for **Santo Desmadre**, intended for [santodesmother.com](https://santodesmother.com). This repository contains the static site and the GitHub Pages deployment workflow.

## Get started

Requires Node 22.23.4 or later and npm 10.8.2 or later.

```sh
npm ci
npm run dev
npm run check
npm run build
npm run preview
```

- [Project brief](docs/PROJECT.md)
- [Brand guide](docs/BRAND.md)
- [GitHub Pages and DNS](docs/DEPLOYMENT.md)
- [Launch status](docs/LAUNCH.md)
- [Playlist data](src/data/playlists.ts)

The supplied brand identity board and refined standalone logo are in `public/brand/`. The homepage uses the refined logo; original editable vector and font files are not yet available. The site publishes 18 Spotify playlists from `src/data/playlists.ts` with clean Spotify URLs (17 of 18 match the original set; `Barras & bass` keeps the approved current 40-track ID `2ZFGtchrjQgEszKBkdphfp`, while the original 50-track ID was `0zC25GcfdJdmH38D9XlRwA`).
