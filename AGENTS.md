# Santo Desmadre

Independent bilingual music discovery brand. Brand: Santo Desmadre; domain: santodesmother.com.

## Commands
- Install: `npm ci` (Node 22.23.4 or newer and npm 10.8.2 or newer)
- Develop: `npm run dev`
- Type-check: `npm run check`
- Build: `npm run build`; preview: `npm run preview`

## Structure
Astro builds `src/pages/` into static files. Playlist records live in `src/data/playlists.ts`; `public/` is copied unchanged. GitHub Actions deploys `dist/` to Pages.

## Constraints
- Read `docs/BRAND.md`, `docs/PROJECT.md`, and `docs/DEPLOYMENT.md` before related changes.
- Keep the approved brand name and domain distinct; do not invent approved assets, playlist names, descriptions, or links. 17 of the 18 published Spotify playlists match the original set; `Barras & bass` is the only exception (keep the approved current 40-track ID `2ZFGtchrjQgEszKBkdphfp`; the original 50-track ID was `0zC25GcfdJdmH38D9XlRwA` — do not swap without asking).
- The supplied brand identity board is in `public/brand/`; preserve it as the source reference. Separate logo and font files are not yet available.
- Preserve existing files and user changes. Do not commit or push unless explicitly asked.
- Use canonical URLs under https://santodesmother.com/; only emit hreflang for real translated counterparts.
- Use the existing npm lockfile and static hosting. No secrets in client code or the repository.
