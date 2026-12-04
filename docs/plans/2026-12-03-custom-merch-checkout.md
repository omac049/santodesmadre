# Custom merchandise checkout

Status: in progress — next step: prepare a Printful API-store catalog and configure Cloudflare and Stripe test credentials.

## Direction

The customer-facing Astro site remains static on GitHub Pages. A separate Cloudflare Worker will talk to Stripe Checkout and the Printful API using server-side secrets. The existing Printful Quick Store is a separate store from the API store and its products do not appear in the API store automatically. The three Quick Store listings are currently hidden while artwork and checkout are reviewed.

The `/merch/` page is a coming-soon preview with manually maintained proposed prices; it does not offer checkout or perform API synchronization.

## Work remaining before accepting orders

- Prepare the shirt, hoodie and sticker in the Printful API store with approved print files, sizes, shipping regions and prices. Verify availability and mockups.
- Configure a Cloudflare account and Stripe test account, and store API keys and the Stripe webhook secret as Worker secrets; never publish them to the site or repository.
- Implement a server-owned product and price catalog. Validate variant IDs and quantities on the server; never accept a browser-supplied price as authoritative. Determine shipping and tax treatment before creating Checkout Sessions.
- Use Stripe-hosted Checkout to collect payment and delivery information. Verify Stripe webhook signatures against the raw request body and only process successful payments.
- Persist order state and idempotency keys durably. Prevent duplicate Printful submissions on webhook retries; reconcile uncertain requests before retrying and provide a failure and refund workflow.
- Confirm that payment, shipping charges, fulfillment costs, taxes, refunds, privacy and delivery policies match the actual setup. Test declined payments, repeated webhooks, unavailable variants, fulfillment failures and refunds in test mode before switching to live credentials.
- Replace coming-soon cards with tested catalog and checkout flows. Confirm storefront behavior and ensure no private API token appears in generated assets.

## Artwork constraint

The existing 4500 × 3000 PNG was enlarged from a 1536 × 1024 raster source. Upscaling and DPI metadata do not restore detail. The shirt editor currently shows a 15 × 10 inch image placement; the original source contains about 102 pixels per inch at that width before considering transparent margins. Obtain a higher-resolution or carefully redrawn vector master, review small lettering and edges, and order physical samples before launch.
