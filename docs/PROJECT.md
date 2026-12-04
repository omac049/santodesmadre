# Project brief

## Goal

Build Santo Desmadre as an independent music media brand with minimal operating costs, extending beyond a list of Spotify playlists. Use Astro and TypeScript to generate a fast static site hosted on GitHub Pages. Support English and Spanish as real, reviewed content.

## Scope

1. A branded music discovery homepage and directory of the 18 existing Spotify playlists.
2. A useful, distinct landing page for each verified playlist, with its approved description and Spotify link.
3. Genre hubs including hip-hop, Latin, Mexican classics and R&B; editorial music discovery and artist reviews.
4. SEO: unique titles and descriptions, canonical URLs, sitemap, robots.txt, suitable structured data and hreflang only for genuinely equivalent translated pages.
5. GA4 and Search Console configuration, and Spotify outbound-click measurement once account IDs and measurement requirements are supplied. Respect applicable privacy choices.
6. Future AI-assisted curation, playlist validation, editorial workflows and compliant monetization; these are goals, not implemented features.

## Current status and outstanding inputs

- All 18 playlists are recorded in `src/data/playlists.ts` with clean Spotify URLs (inherited share/ChatGPT query parameters stripped). 17 of 18 match the original set. `Barras & bass` is the only exception: keep the approved current 40-track ID `2ZFGtchrjQgEszKBkdphfp` (the original 50-track ID was `0zC25GcfdJdmH38D9XlRwA`; do not swap without owner approval).
- The supplied brand identity board is preserved in `public/brand/` and its primary artwork appears on the homepage. It contains the sacred-heart vinyl icon and typography references; obtain separate original logo and font files for production use.
- The homepage, playlist directory and data-driven playlist page templates, metadata, sitemap, robots and deployment workflow are in place. Translations, editorial, analytics and automations remain to be built.
- Validate accessibility, search previews, links, mobile layout, analytics and performance before launch. Set up Search Console and submit the sitemap after deployment.
