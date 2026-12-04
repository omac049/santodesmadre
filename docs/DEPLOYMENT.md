# GitHub Pages deployment

The workflow builds on pushes to `main` and supports manual runs. It deploys the static `dist/` output using GitHub Actions. The configured production site is `https://santodesmother.com` at the domain root. Before the custom domain works, the repository's default `github.io/santodesmadre/` project URL is not a reliable preview because this build uses root paths.

## Setup and launch

1. Commit and push the project when authorized. In the repository's **Settings → Pages**, choose **GitHub Actions** as the source. Confirm Actions can deploy to the `github-pages` environment.
2. Verify ownership of `santodesmother.com` in GitHub account Pages settings using the TXT record GitHub provides; retain that record. See [GitHub's domain verification guide](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/verifying-your-custom-domain-for-github-pages).
3. In repository **Settings → Pages → Custom domain**, enter `santodesmother.com` and save **before changing DNS**. GitHub Actions deployments do not require `CNAME`; the included file documents intent and does not configure Pages by itself.
4. At the DNS provider, point the apex `@` to GitHub Pages with these four A records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, and `185.199.111.153`. Configure `www` as a CNAME to `omac049.github.io` for redirect support. Review existing conflicting records and mail settings before changing anything; do not add a wildcard record. See [GitHub's current instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).
5. Wait for DNS and the certificate, then enable **Enforce HTTPS** in Pages. Verify both apex and `www`, redirects, canonical URLs, sitemap, robots, and an actual successful workflow. DNS can take up to 24 hours.
6. Add the site to Search Console, verify ownership and submit `https://santodesmother.com/sitemap-index.xml`. Add analytics only after IDs and privacy requirements are agreed.

As checked on 2026-12-04, the apex domain points to GitHub Pages, HTTPS is enforced (`https://santodesmother.com/` returns 200), and Pages deploys via GitHub Actions. Public DNS for `www.santodesmother.com` already resolves to `omac049.github.io.` and `http://www.santodesmother.com/` redirects `301` to `https://santodesmother.com/`. However, `https://www.santodesmother.com/` still fails SSL hostname validation because GitHub Pages' approved certificate currently lists only `santodesmother.com` (not `www.santodesmother.com`). Do not change DNS; re-check or trigger certificate re-provisioning in GitHub **Settings → Pages → Custom domain**. See `LAUNCH.md` for details.
