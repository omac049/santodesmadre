# Launch status

> **Historical.** This page records the 2026-12-04 launch check. The shop has since gone live with 86 products. See `checkout-worker/README.md` and `checkout-worker/ops/README.md` for the current shop and order desk.

Checked 2026-12-04. The website is an independent Santo Desmadre music discovery site at `https://santodesmother.com/`.

## Ready

- Brand name (`Santo Desmadre`), domain (`santodesmother.com`), visual direction, palettes, taglines ("In good music we trust." / "Bendito sea el desmadre."), and sacred-heart vinyl artwork are intact in `BRAND.md` and `public/brand/`.
- All 18 Spotify playlists are published from `src/data/playlists.ts` with clean `https://open.spotify.com/playlist/<id>` URLs (inherited ChatGPT/share query parameters stripped) in both outbound buttons and JSON-LD `sameAs`.
  - **17 of 18 playlists match the original set.**
  - **`Barras & bass` is the only exception:** it keeps the approved current 40-track ID `2ZFGtchrjQgEszKBkdphfp` (the original 50-track ID was `0zC25GcfdJdmH38D9XlRwA`; do not swap without owner approval).
- Astro builds 22 static pages (`/`, `/playlists/`, 18 playlist detail pages, `/merch/`, `/404.html`) with apex canonicals (`https://santodesmother.com/...`), social previews, `robots.txt`, and `sitemap-index.xml` / `sitemap-0.xml`.
- GitHub Pages deploys via GitHub Actions. Apex DNS (`A` records to `185.199.108-111.153`) and apex HTTPS (`https://santodesmother.com/` → `200`, `https_enforced: true`) are active.
- Public merch page (`/merch/`) remains a coming-soon preview only; Stripe and Printful checkout (`santo-desmadre-checkout-test`) stays isolated and test-only for a separate release.

## QA Results (2026-12-04)

- **Build & tests (Node v22.23.4):** `npm ci` (0 vulnerabilities), `npm run check` (26 files, 0 errors/warnings/hints), `npm run build` (22 pages built), and `node --test checkout-worker/test/*.test.mjs` (21/21 passing).
- **Clean Spotify links & signed-out check:** 0 tracking/query parameters (`utm_source`, `request_id`, `nap_web`) across all generated `dist/` files; all 18/18 playlist detail pages emit clean Spotify URLs in both `<a href>` and JSON-LD `sameAs`; all 18/18 URLs returned HTTP `200` on direct signed-out fetch and Spotify public oEmbed.
- **Canonicals, robots, sitemap, merch preview:** All site pages emit `https://santodesmother.com/...` canonicals; `robots.txt` points to `https://santodesmother.com/sitemap-index.xml`; `sitemap-0.xml` lists 21 canonical URLs; `/merch/` shows the 3 coming-soon pieces and links cleanly to `/playlists/`.
- **Mobile & keyboard smoke test:** Verified `/`, `/playlists/`, `/playlists/barras-bass/`, and `/merch/` at mobile width (`0px` horizontal overflow), skip-to-content link, `aria-current` navigation states, `:focus-visible` outlines, zero positive `tabindex`, and working genre filter (`?genre=hip-hop`).

## Open Blockers & Owner Follow-ups

- **`https://www.santodesmother.com/` HTTPS certificate (owner check in GitHub Pages Settings):**
  - DNS is already fixed (`dig CNAME www.santodesmother.com` → `omac049.github.io.`), and `http://www.santodesmother.com/` redirects `301` → `https://santodesmother.com/`. **Do not change DNS.**
  - However, `https://www.santodesmother.com/` still fails SSL hostname validation (`no alternative certificate subject name matches target host name 'www.santodesmother.com'`) because GitHub Pages' approved certificate (`expires_at: 2027-03-03`) currently covers only `["santodesmother.com"]`. Trigger a certificate re-check/re-provision in GitHub **Settings → Pages → Custom domain**.
- **Google Search Console sitemap acceptance (owner check):** `santodesmother.com` is not accessible in the connected GSC account (`user-gsc` only lists `sc-domain:uagc.edu`). Verify `https://santodesmother.com/sitemap-index.xml` acceptance in the owner Search Console property.
- **Merch live release (separate release — keep test-only for now):**
  - Rotate the Stripe test secret key (`santo-desmadre-checkout-test` stays isolated; do not touch `corral-checkout`).
  - Complete physical Printful sample proofs and lock the transparent artwork master.
  - Enable and verify Stripe Tax registration/settings.
  - Pick the dedicated commerce host before enabling live sales.
- **Post-launch backlog:**
  - Add GA4 outbound click tracking once account/ID and privacy requirements are set.
  - Add separately provided editable logo vector and font files when available.
  - Validate full Spanish translations before publishing localized routes or `hreflang`.
  - Expand genre hubs/editorial copy and audit real-user Core Web Vitals after launch.
