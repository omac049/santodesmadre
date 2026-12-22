# Test checkout Worker

**Current status (2026-12-04):** Test Stripe Tax and an end-to-end test-card payment were verified. The Worker is deployed with the dedicated `santo-desmadre-orders-test` D1 database and records test-order outcomes. A replay of a canceled synthetic draft correctly produced a durable review record. This does not create alerts or an operator dashboard, and the test Worker is not suitable for live orders. Later historical notes below describe earlier stages of the setup.

For a manual test review, inspect recent events using `wrangler d1 execute santo-desmadre-orders-test --remote --config checkout-worker/wrangler.jsonc --command "SELECT session_id, outcome, reason, draft_id, created_at FROM order_events ORDER BY id DESC LIMIT 100"`. Treat repeated events as retries, not separate orders, and verify each session in Stripe and Printful. Never store customer addresses, email addresses, payment details, or secrets in the event table.

This is an isolated **test-mode prototype**. The local code requests Printful shipping quotes and Stripe Tax, and includes a signed test webhook that can create Printful draft orders only when explicitly enabled. It never confirms orders. The website does not call it. Do not use it for launch.

Run `node --test checkout-worker/test/*.test.mjs` from the repository root. The Worker uses `STRIPE_TEST_SECRET_KEY` (a Stripe test-only secret) and `STRIPE_TEST_SHIPPING_RATE_ID` as Cloudflare secrets. Do not put credentials in this repository or client-side code. The shipping rate must be created in the correct Stripe test account and must be treated as a test value. Set neither secret until the account owner is verified.

Before deployment, provision and configure Cloudflare access, review Cloudflare costs, and run a proper Worker integration test. Test sessions do not create or fulfill Printful orders. The server-side catalog is only a test fixture and must be replaced by a verified, server-owned catalog with real Printful variant mapping, tax, shipping, idempotent fulfillment, webhook verification, refunds, and reconciliation before live checkout can be considered.

In the personal Stripe account's test environment, a zero-dollar placeholder rate named `Santo Desmadre TEST shipping — placeholder` was created. Its test identifier is `shr_1Uik7A2C7zsUNMtUSUOMkmrw`. A separate test checkout session was created from Stripe's dashboard to verify that a $29 test shirt and this rate are accepted. It remained unpaid; this did not exercise this Worker, create a Printful order, or validate tax and shipping for real sales.

The local Worker was exercised against Stripe test mode and successfully created a test session. The same source is deployed to the separate `santo-desmadre-checkout-test` Cloudflare Worker, with the Stripe CLI test credential and test shipping rate stored as Worker secrets. A deployed test session was created and its Stripe-hosted checkout showed the correct shirt, price and test shipping; no payment was completed. The CLI credential expires after 90 days and must be replaced with a suitable dedicated test credential. The Worker is not linked from the website and must remain test-only. Keep the existing `corral-checkout` Worker untouched.

Printful API store `19178238` contains a black T-shirt and hoodie (S–3XL) and a 3-inch satin die-cut sticker, each synced to the existing file `1131766359`. The Printful API returned `ok` for the files, which confirms processing, not print quality. The artwork still requires review and physical proofs. The local catalog maps those variants and excludes unavailable XS.

The hardened shipping, 30-minute session TTL, and draft-webhook code is deployed to `santo-desmadre-checkout-test` with `STRIPE_TEST_SECRET_KEY`, `PRINTFUL_API_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`, and `PRINTFUL_DRAFTS_ENABLED` configured as Worker secrets, and Stripe test webhook `we_1UikYp2C7zsUNMtU2IH1H11L` registered for `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Before creating a new draft, the webhook checks Printful's current shipping rate against the amount paid, including when the address has not changed. It records `review_required` if shipping is undercharged or tax is incomplete. Existing drafts are reconciled before re-quoting on retries. Test Tax is active and a paid test-card checkout has been verified end to end. A real Printful order must not be confirmed or paid for during testing.

Before any live rollout, complete Stripe Tax setup and product tax codes, rotate the exposed test key to a dedicated restricted key, update Stripe branding, add durable order/review storage and failure alerts, finalize refund and privacy policies, approve physical print proofs, add checkout abuse controls, and run end-to-end failure testing. The test-only design must not be relabeled as production-ready.

## Live Worker and shop settings

The live Worker (`src/live.mjs`, `wrangler.live.jsonc`) is separate from the test Worker and refuses test keys and test events.

- **Stripe webhook** `/api/stripe-webhook`: subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded` and `charge.dispute.created`. A full refund cancels an unconfirmed Printful draft. A partial refund never cancels anything; it records `review_required / partial_refund` for an operator.
- **Printful webhook** `/api/printful-webhook`: Printful API v1 webhooks send no auth header, so register the URL with the shared secret as a query string: `https://<live-worker>/api/printful-webhook?token=<PRINTFUL_WEBHOOK_SECRET>`. For API v2 webhooks, store the hex secret key Printful returns as `PRINTFUL_WEBHOOK_SIGNING_KEY`; deliveries are then verified with HMAC-SHA256 over the raw body against `x-pf-webhook-signature`. Recorded events: `order_failed`, `order_put_hold`, `order_canceled`, `package_shipped` (v1) and `shipment_sent` (v2). Send one real Printful test event after setup and confirm it appears in `/api/admin/orders`; the v2 signing details come from developer reports, not Printful's reference page.
- **Secrets**: `STRIPE_LIVE_SECRET_KEY`, `STRIPE_LIVE_WEBHOOK_SECRET`, `PRINTFUL_API_KEY`, `PRINTFUL_WEBHOOK_SECRET` and/or `PRINTFUL_WEBHOOK_SIGNING_KEY`, `ADMIN_API_TOKEN`, and `LIVE_AUTOMATIC_FULFILLMENT=true` only when automatic confirmation is approved.
- **Shop page**: `/merch/` stays a coming-soon page by default. Build with `PUBLIC_MERCH_LIVE=true` and `PUBLIC_CHECKOUT_API=https://<live-worker-origin>` to render the live shop; the build fails if the API origin is missing. `PUBLIC_MERCH_TEST_PREVIEW=true` still renders the noindex test shop against the test Worker. Stripe returns shoppers to `/merch/?checkout=success` or `?checkout=cancelled`, which the page acknowledges.

## Tanda 01 live catalog · December 12, 2026

The public shop uses the live Worker. The test setup above is historical. The release adds 21 products with 81 variants to the original 13 variants. The private studio exports `src/tanda.json` and 21 WebP images to the site's `public/tanda/` directory. Keep supplier costs, source art, review files, API credentials and customer data out of Git. Regenerate the manifest from verified Printful records and test both the site and Worker together. Astro selects display fields at build time. The Worker derives amounts, tax categories and fulfillment IDs from its own copy.

**Review paid orders daily.** A cart containing any Tanda item stays at a Printful draft even if automatic confirmation is turned on for the originals. Check the authenticated admin orders view and match each draft with its paid Stripe session. A `tanda_manual_review` event requires operator approval. An `artwork_changed` event also requires investigating files, thread options, quantities or placement. Hold any discrepancies. Check for refunds, disputes, shipping changes, address, production cost and embroidery digitization before any separately authorized submission. Never confirm during testing.

Run `node --test checkout-worker/test/*.test.mjs`, `npm run check` and `npm run build` with the live Pages variables. Verify the release in an isolated browser. Deploy the live Worker with existing bindings before updating Pages, then check live shipping and an unpaid Stripe session. To roll back, stop new sales first and keep the released catalog available for existing webhooks until open sessions and outstanding orders have been reconciled.

## Returning buyers, address prefill and shipping estimate · December 21, 2026

- A first-time buyer who leaves Stripe without paying can check out again right away in the same browser. Checkout returns a private `resume` value, and the shop sends the values it holds as a list with the next request. `replaced` names the one that was closed, so other tabs can drop its link. The Worker expires the old unpaid session first, so only one payment page stays open.
- An email address alone never closes a payment page. Without the matching `resume` value the buyer gets `session_open` until the old session expires, about 35 minutes.
- This covers returning customers too. `sd_payment_pages` (migration 0006) records every payment page, so one email, or one browser using several emails, has only one that can be paid. `closed` lists every page a checkout closed; `replaced` is its first entry, for shop pages loaded earlier.
- `next` in that table links a page to the checkout that took over from it. A slower request that still holds the old code gets `already_paid` or `session_open` instead of a second page.
- If a checkout fails after closing an old page, the answer has `closed` and a `code` that the shop keeps in place of the closed ones.
- **Apply migration 0006 before deploying the Worker.** Without the table every quote and checkout answers `offers_unavailable`. The previous Worker ignores the table, so rolling back needs no database change.
- If the earlier session was paid in the meantime, the Worker answers `already_paid` and creates nothing. If Stripe's answer is unclear, it also creates nothing.
- Return URLs carry a random `ref`, also in the checkout response. The shop removes items from the bag only when the two match.
- A hold with no Stripe session attached clears after one hour.
- `/api/shipping` with `"estimate": true` returns a typical rate for the bag without an address. The buyer's own address still sets the final rate.
- `destination.name` and `destination.address2` are optional. When a name is present, the address is saved on the Stripe customer so Stripe can prefill its shipping form.

The new shop page works with the previous Worker, and the previous shop page works with this one. Deploy the Worker first anyway, because the buyer lockout is fixed there. Before release, confirm in Stripe test mode that cancelling and checking out again works and that the shipping form is prefilled.

## New-order alerts

`src/order-alerts.mjs` emails the owner once for each new paid order: total, items, whether it needs approval, and a link to the order desk. It leaves out the buyer's name, email and address. It covers new orders only, not later refunds, disputes or Printful problems.

- The alert goes out right after Stripe's webhook has been answered, so it can't delay or change an order. A run every 10 minutes retries failed alerts for up to 7 days, waiting 5 minutes and then longer between tries.
- `sd_order_alerts` (migration 0007) records which orders were alerted. The migration marks existing orders as already sent. Resend also refuses to send the same order's alert twice within 24 hours.
- Failures are logged as `order_alert_failed` with Resend's error code. `order_alert_unrecorded` means the email went out but saving that failed.
- Alerts are off, and nothing else changes, until both `RESEND_API_KEY` and `ALERT_EMAIL_TO` are set.

Email goes through [Resend](https://resend.com) because the domain's DNS is at GoDaddy, and Cloudflare's own email service needs Cloudflare DNS (checked 2026-12-22).

To turn them on:

1. Open a free Resend account with the address that should get the alerts, and create an API key with sending access only. Without a verified domain, Resend delivers only to that address, from `onboarding@resend.dev`, which it describes as a testing sender.
2. Run migration `0007_order_alerts.sql` on the live database as a single file, before deploying. Never use the normal migrate command there.
3. Deploy the Worker with `--keep-vars`. This adds a third cron trigger for the shop; the Workers Free plan allows five per account.
4. Run `wrangler secret put RESEND_API_KEY` and `wrangler secret put ALERT_EMAIL_TO`, each with `--config wrangler.live.jsonc`. Delete either secret to turn alerts off.

To send from the shop's own domain later, verify it in Resend by adding its records at GoDaddy, then set `ALERT_EMAIL_FROM`.
