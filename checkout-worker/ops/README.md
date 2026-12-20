# Order desk

The storefront’s /admin/ page is a sign-in link only. Only the named Operations service entrypoint serves dashboard assets, finance data and order summaries. The isolated admin Worker uses WebAuthn passkeys with a fixed HTTPS origin, single-use challenges, required user verification and an explicit owner allowlist. Both Workers independently check the same host-only, 15-minute, server-revocable session against the separate authentication database. The dashboard calls the existing GET /api/admin/orders in process. The browser never needs the operator bearer token. Public checkout and webhook paths stay on the original Worker.

## Validation

Run from the repository root using Node 22.23.4 or newer.

```sh
npm ci
npm ci --prefix checkout-worker/ops --ignore-scripts
node --test checkout-worker/test/*.test.mjs checkout-worker/ops/*.test.mjs
npm run check
PUBLIC_MERCH_LIVE=true PUBLIC_CHECKOUT_API=https://santo-desmadre-checkout.omar-seogears.workers.dev npm run build
cd checkout-worker
for target in live metrics admin; do
  ops/node_modules/.bin/wrangler deploy --dry-run --config wrangler.$target.jsonc
done
```

Use an isolated CLI profile. Keep credentials and exports out of Git.

## Release sequence

1. Use a dedicated empty auth database, initialized with ops/auth.sql. The pairing-only config has no order bindings. Open a temporary enrollment window only if no owner exists. A new passkey must first be registered, then verified with a fresh WebAuthn assertion. A verified pending key has no privileges. Match its public reference with the owner over the original trusted channel. Pin only that verified credential in the single owner row, close enrollment, remove pending credentials and revoke stale sessions. Never choose the first or most recent credential automatically. For recovery, verify the account owner through Cloudflare first and require explicit authorization to unpair and re-enroll. Keep sessions and references out of logs.
2. Check the current checkout deployment and verify the sole pending production migration is 0004_activity.sql. Apply it to the orders database only after verification. Preserve all existing Worker secrets. Confirm the checkout Worker version, original order bindings, auth binding and shipping response. The public checkout host must never serve /ops/.
3. Deploy the admin gateway and the separate metrics Worker with their respective configurations. Verify unauthenticated requests cannot read orders. The metrics origin has no secrets. It receives a sanitized path, product IDs, cents and quantities via postMessage only after consent. Its tag container is GTM-P6M3LX33 with GA4 destination G-VY0PCEJE0N. Verify delivery in GA4 Realtime with consent. Third-party blocking and navigation can reduce event counts. Never infer payment from a redirect.
4. Publish the storefront and verify /admin/, shop, playlists, opt-in, withdrawal, CSV and checkout. To disable tracking at build time set PUBLIC_SHOP_METRICS=off or set PUBLIC_GOOGLE_METRICS=off for Google only. To roll back restore the previous frontend and checkout versions, disconnect the service by deploying wrangler.pair.jsonc with enrollment closed, and preserve order data and mappings.

## Daily checks

Use the feed as a rolling work queue. Each source has an independent limit of 50. Printful-only records are joined by the existing external ID derivation. Overlaps and retries do not add sales. Lookup runs in batches of four. Older refunds, status changes or claims can fall outside the view. Reconcile against Stripe and Printful before approval. CSV is limited to the current view. Checkmarks are per-view and clear on refresh or lock.

Reported contribution uses a completed paid USD session, buyer tax excluded, shipping included, matching fulfilled Printful total and actual Stripe balance transaction fee. A provisional Printful status or missing fee is estimated with a 2.9% plus $0.30 fee fallback on the charged amount. Missing or mismatched totals, refunds, disputes and fulfillment exceptions are excluded from contribution. A 25% threshold flags all exceptions, even if pricing was approved. This is contribution before overhead and any later credits.

Analytics compares 7 or 30 UTC calendar days of opt-in events. Daily aggregates expire after 90 days. Treat counts as directional. There are no unique visitor IDs, conversions inferred from checkout URLs, or personally identifying fields in the activity table. The anti-abuse limiter reuses the existing hashed network key. The sign-in area has no analytics.
