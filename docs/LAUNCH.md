# Launch status

Checked 2026-12-03. The website is an independent Santo Desmadre music discovery site at `https://santodesmother.com/`.

## Ready

- Brand name, visual direction, two documented palettes and the supplied brand board are recorded in `BRAND.md`; the original board and optimized derivatives are in `public/brand/`.
- All 18 Spotify playlist candidates are included in the site. Their names, links and descriptions were recovered from Spotify; Omar approved publishing the candidates. The exact match to the original list remains unconfirmed.
- Astro generates a homepage, playlist directory and 18 playlist pages. Titles, descriptions, canonical links, social previews, robots.txt and a sitemap are included.
- GitHub Pages uses GitHub Actions. The apex domain points to GitHub Pages and serves HTTPS with enforcement enabled.

## Follow-up

- HTTPS at `www.santodesmother.com` failed hostname certificate validation during the launch check. The current `www` CNAME points at `santodesmother.com`; update it to `omac049.github.io` at the DNS provider, then recheck GitHub's domain diagnostics and HTTPS certificate. See `DEPLOYMENT.md`. The root domain is the canonical URL.
- Check that playlist links work for signed-out listeners. Spotify's public oEmbed endpoint returned metadata for all 18 links, but this does not prove public playback availability in every region or account.
- Add Search Console and analytics only once accounts, IDs and privacy requirements are available. Submit `https://santodesmother.com/sitemap-index.xml` to Search Console.
- Add separately provided source logo and font files when available. Validate full Spanish translations before publishing localized routes or hreflang.
- Audit real-user Core Web Vitals and accessibility after launch; local build and link checks do not replace those measurements.
