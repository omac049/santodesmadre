# Santo Desmadre checkout handoff

Status: in progress — next step: Omar completes Stripe Tax setup (head office, registrations, tax codes), rotates the exposed Stripe test key, updates Stripe branding, and runs a final paid test checkout once Stripe Tax is active.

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

1. **Owner-only Stripe Tax setup:** Help Omar complete Stripe Tax business location (`head_office`), relevant registrations, tax codes for apparel and stickers, and tax behavior. Do not infer legal registrations or enter personal or financial details for him. Once Stripe Tax status is `active`, complete one real **test-card** payment on a `/api/test-checkout` URL to verify `automatic_tax.status === "complete"` end-to-end through `we_1UikYp2C7zsUNMtU2IH1H11L` into one Printful **draft** (never confirmed).
2. **Owner-only Stripe key rotation & branding:** Rotate the exposed **test** Stripe key and replace the expiring 90-day CLI key with a dedicated restricted test key in the Worker. Update Stripe statement descriptor (`OMAR CORRAL`) and checkout branding to Santo Desmadre.
3. **Storefront & operational readiness:** Replace coming-soon `/merch/` cards with tested catalog/size pickers, cart, accessible error states, and checkout outcomes once tax + E2E test payment are verified. Add durable order/review storage (e.g., Cloudflare D1/KV) and failure alerts/refund workflow before live launch. Confirm Printful billing setup before any real fulfillment.
4. **Print artwork master & proofs:** The artwork file `1131766359` is an enlarged 1536×1024 original, not a true 4500-pixel master. Obtain or redraw a high-resolution/vector master, review Printful mockups and small lettering, and order physical samples before launch.
5. **Site DNS follow-up (`docs/LAUNCH.md`):** Update the `www.santodesmother.com` CNAME to `omac049.github.io` so `https://www.santodesmother.com` passes HTTPS certificate validation.

## Boundaries

Keep products unpublished and use test mode. Do not place or confirm real orders, accept live payments, or publish live checkout without explicit user approval. Preserve `docs/research/` and existing user changes. Never copy secret values into public assets, logs, or documentation.
