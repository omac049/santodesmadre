# Santo Desmadre checkout handoff

Status: in progress — next step: finish live tax and business setup, replace the exposed test credential, and build and review the storefront and operational controls before launch.

## Automatic fulfillment decision 2026-12-04

- Omar chose automatic fulfillment after payment and declined a physical sample, based on previous Printful experience. A production-ready automatic confirmation flow still needs to be built and tested; do not change the test Worker into a live Worker.
- Omar added a billing method in Printful; the Billing Methods screen shows it as both the account primary and the `Santo Desmadre API` store method. Do not record payment details. Stripe account `acct_1U1uus2C7zsUNMtU` reports charges enabled, payouts enabled and details submitted; this alone does not validate the new store integration.
- `checkout-worker/src/automatic-confirmation.mjs` is an **unwired, undeployed prototype** for confirming an existing live Printful draft after independently retrieving the live Stripe payment, checking capture/refund/dispute, matching items and destination, checking provider cost and shipping, and reconciling an uncertain confirmation. A persistent per-session claim blocks duplicate confirmation attempts; ambiguous or abandoned claims require review and are never automatically released. Migration `0002_confirmation_claims.sql` is applied to the test database. Tests use mocked providers only, including concurrent calls and ambiguous responses. It does not create live drafts, expose an endpoint, implement a complete recovery process, verify artwork/options or handle provider status updates; it is not production-ready. Refund/cancellation races require further design and testing. The existing test Worker cannot confirm orders.
- Printful API read-only inspection of a canceled synthetic draft showed the helper's expected shipping, variant-ID, quantity and address field names exist. This does not validate an actual live confirmation.
- 2026-12-04 recheck: the apex HTTPS site returns 200 and GitHub Pages enforces HTTPS. `www` DNS now resolves to `omac049.github.io`, but HTTPS still fails hostname validation; GitHub reports an approved certificate covering the apex only. No Pages or DNS changes were made during this check.
- A transparent-background artwork candidate is saved at `docs/artwork/santo-desmadre-transparent-candidate.png`; it is still 1536×1024 and has not been applied to the Printful products or verified as a high-resolution print master. Original Printful files remain unchanged.

## Order tracking 2026-12-04

- Cloudflare monitor `Santo Desmadre test order needs review` is enabled for `order_review_required` on the test Worker, checking every minute over a 15-minute window and emailing the owner's Cloudflare account email. A Cloudflare sample notification arrived in the chosen inbox. This confirms sample delivery, not automatic event-triggered delivery; validate a fresh alert after the monitor returns to a non-triggered state. The monitor is test-only and does not cover all transient or storage failures; production alerting and escalation still need design and testing.
- Latest test Worker version is `9ccf52e3-bf66-4e22-835f-cc86599d7029`. Before creating a new draft, it re-quotes shipping even for an unchanged address and flags undercharges for review; existing drafts are reconciled first on retry. Local tests passed, including a same-address rate increase. A synthetic same-address test against the real Printful API re-quoted $4.95, created draft `192332652`, and canceled that draft immediately. This is post-payment detection, not a complete remedy for a changed shipping cost.
- New test sessions include per-item server-generated catalog snapshots. Fulfillment flags a change to price, Printful catalog variant or sync variant as `catalog_changed` rather than silently using changed data; old test sessions without snapshots also require review. Verified the deployed Worker creates a test session with the expected snapshot. This detection does not preserve or fulfill an old catalog automatically.
- Stripe's live Tax dashboard lists Arizona under collecting locations (Omar selected the start date). Automatic filing was offered, but has not been configured. This does not open the storefront or guarantee the business's filing obligations are met.
- Dedicated Cloudflare D1 test database `santo-desmadre-orders-test` is bound as `ORDER_EVENTS`; migration `0001_order_events.sql` was applied remotely. The Worker persists received, draft, and review outcomes without customer contact or address data. It returns a retryable error if the tracking write fails.
- Replayed the existing paid test event to this webhook only. The database recorded `received` followed by `review_required / existing_order_non_draft`, as expected because the prior synthetic Printful draft had been canceled. No new order was created. Local Worker tests pass (10/10), Astro check has zero errors/warnings, and the site builds.
- A durable log is not an alert or a complete queue. Operator monitoring, alerting, resolution and reconciliation remain required; so do safe shipping/rate changes, immutable checkout catalog snapshots, abuse controls, live-mode design and end-to-end tests. Never use this test Worker for real orders.

## Store preparation 2026-12-04

- Omar says the business is registered for sales tax in Arizona only. This is owner-provided information, not independent verification; live Stripe Tax still needs the correct registration details and start date.
- A storefront prototype is available in an explicitly enabled `PUBLIC_MERCH_TEST_PREVIEW=true` build. Default builds do not render its form. The test build is noindex and must not be published as a live shop. Its API currently accepts the production website origin only, so a localhost browser cannot complete a real quote or checkout; do not weaken CORS for a public deployment.
- Independent review found that review-required paid orders currently receive a successful webhook response with logs only (no durable queue or alert); shipping can be underquoted after an address or rate change; mutable catalog changes can invalidate or alter fulfillment; public endpoints lack effective abuse controls; and the Worker explicitly supports test mode and draft orders only. Resolve these before production, including reconciliation, alerts, refunds, and a reviewed live fulfillment design.
- The generated source logo found in the project and Downloads is 1536×1024. An enlarged export does not add original detail; a true print master and physical proof remain necessary.

## Test payment 2026-12-04

- With Omar's permission, the unrelated `corral-checkout` test webhook was briefly disabled and then re-enabled. Confirmed its final status is enabled.
- A Stripe test-card checkout completed with a shirt and sticker: subtotal $36.00, shipping $10.14, test sales tax $3.28, total $49.42. The session was test-mode, paid, and Stripe Tax reported complete.
- The webhook created one Printful draft, order `192329916`, with the expected shirt and sticker. The synthetic draft was canceled after verification; no Printful order was confirmed and no real payment was made.
- The store is not live: production tax registrations and account verification, credential rotation, a connected storefront, order monitoring and exception handling, artwork proofs, and a production readiness review remain.

## Update 2026-12-04

- Stripe Tax is active in test mode with a head-office address and an active Arizona test registration. This does not establish any live tax registration.
- Test Worker version `1bedec0d-c1e1-43ff-a287-9d0ad6bce2ec` explicitly assigns Stripe's clothing category to apparel and tangible-goods category to stickers. A deployed unpaid test session verified both categories and automatic tax; 10 Worker tests passed, Astro check passed, and the site built successfully.
- A separate enabled test webhook for `corral-checkout` also receives completed checkout events. Its behavior is unknown; isolate it safely before further account-wide tests.
- Live tax registrations and product classifications still need review for the business, and the exposed test key still needs rotation. The storefront and Worker remain test-only.

## Current state

- The site remains static on GitHub Pages. `/merch/` is a coming-soon preview; it is not connected to checkout.
- Cloudflare Worker `santo-desmadre-checkout-test` is deployed at `https://santo-desmadre-checkout-test.omar-seogears.workers.dev`; deployment version `e4a8f411-d9e9-4128-8d5f-1043834b50d0`. This is **test only**, and cannot accept live Stripe keys or live payment events. Do not modify the separate `corral-checkout` Worker.
- Worker secrets already exist for `STRIPE_TEST_SECRET_KEY`, `PRINTFUL_API_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`, and `PRINTFUL_DRAFTS_ENABLED` (plus legacy `STRIPE_TEST_SHIPPING_RATE_ID`). The Stripe secret is a CLI test credential that expires after 90 days. Never print or commit secret values.
- Stripe **test-mode** webhook `we_1UikYp2C7zsUNMtU2IH1H11L` is enabled for `checkout.session.completed` and `checkout.session.async_payment_succeeded` pointing to `/api/test-stripe-webhook` on the test Worker. Invalid signatures return HTTP `400`.
- Printful API store `19178238` has a black T-shirt and hoodie in S–3XL and a 3-inch satin die-cut sticker. Live Printful rate checks across 8 US states (AZ, CA, NY, TX, FL, AK, HI, DC) confirmed flat US Standard rates (`$4.95` tee, `$8.79` hoodie, `$5.19` sticker, `$16.18` combined). The API key is in `.env` under `POD_API_KEY-2` (ignored by Git; never expose). The distinct Quick Store remains separate and its products were hidden during review.
- Hardened Worker behavior verified on deployment `e4a8f411-d9e9-4128-8d5f-1043834b50d0`:
  - `POST /api/test-shipping` normalizes US state case and ZIP+4 (e.g., `az` / `85001-1234` → `495` cents).
  - `POST /api/test-checkout` sets a 30-minute `expires_at` window and requests Stripe Tax (`automatic_tax[enabled]=true`). Stripe Tax settings are still `pending` (`head_office` missing).
  - `POST /api/test-stripe-webhook` supports both `collected_information.shipping_details` and legacy `shipping_details`, verifies totals/discounts/item metadata strictly, re-quotes Printful if a shopper edits their US address inside Checkout (fulfilling when covered and flagging `202 review_required` with `shipping_undercharged` only if Printful costs more), distinguishes non-retryable review states (`202` + structured non-PII logs) from retryable upstream outages (`503`), and reconciles concurrent/uncertain Printful POSTs via deterministic `external_id`.
- Live Printful integration check against store `19178238` verified: changed US address (`AZ` → `NY 10001-0001`) re-quoted `$4.95`, created exactly 1 Printful draft (`?confirm=false`, never confirmed), duplicate retry reconciled idempotently (`created: false`), and the synthetic test draft was canceled afterward.
- Local tests: `PATH="$HOME/.nvm/versions/node/v22.23.4/bin:$PATH" node --test checkout-worker/test/*.test.mjs` passed 9/9 tests; `npm run check` passed (0 errors); `npm run build` built 22 static pages; Wrangler dry-run and deploy (`--keep-vars`) succeeded.

## Remaining work

1. **Live Stripe Tax setup:** Review the real business location, applicable registrations, product classifications, and tax behavior before live sales. Do not infer legal registrations or enter personal or financial details for Omar. Test-mode tax and one test-card payment were verified as described above; that does not configure live tax.
2. **Owner-only Stripe key rotation & branding:** Rotate the exposed **test** Stripe key and replace the expiring 90-day CLI key with a dedicated restricted test key in the Worker. Update Stripe statement descriptor (`OMAR CORRAL`) and checkout branding to Santo Desmadre.
3. **Storefront & operational readiness:** Replace coming-soon `/merch/` cards with tested catalog/size pickers, cart, accessible error states, and checkout outcomes. Add durable order/review storage (e.g., Cloudflare D1/KV) and failure alerts/refund workflow before live launch. Confirm Printful billing setup before any real fulfillment.
4. **Print artwork master & proofs:** The artwork file `1131766359` is an enlarged 1536×1024 original, not a true 4500-pixel master. Obtain or redraw a high-resolution/vector master, review Printful mockups and small lettering, and order physical samples before launch.
5. **Site DNS follow-up (`docs/LAUNCH.md`):** Update the `www.santodesmother.com` CNAME to `omac049.github.io` so `https://www.santodesmother.com` passes HTTPS certificate validation.

## Boundaries

Keep products unpublished and use test mode. Do not place or confirm real orders, accept live payments, or publish live checkout without explicit user approval. Preserve `docs/research/` and existing user changes. Never copy secret values into public assets, logs, or documentation.
