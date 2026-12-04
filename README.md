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

The supplied brand identity board and refined standalone logo are in `public/brand/`. The homepage uses the refined logo; original editable vector and font files are not yet available. The site publishes 18 recovered Spotify playlists from `src/data/playlists.ts`; their membership in the original approved set is still unconfirmed.
