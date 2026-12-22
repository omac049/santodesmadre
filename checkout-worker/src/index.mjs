import {offerCheckout, shippingEstimate} from './offers.mjs';
import {RULE} from './offer-policy.mjs';
import {recordPaidBuyer} from './first-orders.mjs';
// TEST ONLY: this Worker creates Stripe test sessions and Printful drafts; it never confirms orders.
// Prices are controlled here, never accepted from the browser.
import { catalog, catalogSnapshot, getTaxCode } from './catalog.mjs';
import { getCustomerShippingQuote, validateDestination, withTimeout } from './shipping.mjs';
import { verifyStripeSignature, createDraft, OrderReviewError, TransientFulfillmentError } from './fulfillment.mjs';
import { recordOrderEvent } from './order-events.mjs';

const origin = 'https://santodesmother.com';
const SESSION_TTL_SECONDS = 30 * 60;

const reply = (body, status = 200, cors = true) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (cors) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
};

async function readBodyLimited(request, maxBytes) {
  if (Number(request.headers.get('Content-Length') || 0) > maxBytes) {
    return { error: 'too_large' };
  }
  try {
    const reader = request.body?.getReader();
    if (!reader) return { error: 'invalid' };
    let size = 0;
    const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return { error: 'too_large' };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { text: new TextDecoder().decode(bytes) };
  } catch {
    return { error: 'invalid' };
  }
}

export function validateCart(items, allowCollection = false) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 10) return null;
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !Object.hasOwn(catalog, item.id) || catalog[item.id].proofHold || (catalog[item.id].ruido && !allowCollection) || seen.has(item.id) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 5) return null;
    seen.add(item.id);
  }
  return items;
}

export async function handle(request, env, stripeFetch = fetch) {
  const url = new URL(request.url);
  if (url.pathname === '/api/test-stripe-webhook') {
    if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405, false);
    if (!env.STRIPE_TEST_WEBHOOK_SECRET || !env.PRINTFUL_API_KEY || (env.PRINTFUL_DRAFTS_ENABLED !== 'true' && env.SD_OFFERS !== RULE) || !/^(sk|rk)_test_/.test(env.STRIPE_TEST_SECRET_KEY || '')) {
      return reply({ error: 'Test fulfillment is not configured' }, 503, false);
    }
    const bodyResult = await readBodyLimited(request, 65536);
    if (bodyResult.error === 'too_large') return reply({ error: 'Request too large' }, 413, false);
    if (bodyResult.error) return reply({ error: 'Invalid request' }, 400, false);

    const raw = bodyResult.text;
    if (!await verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_TEST_WEBHOOK_SECRET)) {
      return reply({ error: 'Invalid signature' }, 400, false);
    }

    let event;
    try { event = JSON.parse(raw); } catch { return reply({ error: 'Invalid event' }, 400, false); }
    if (event.livemode !== false) return reply({ error: 'Live events are not supported' }, 400, false);
    if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
      return reply({ received: true, ignored: true }, 200, false);
    }

    const id = event.data?.object?.id;
    if (!/^cs_test_[A-Za-z0-9_-]{8,128}$/.test(id || '')) return reply({ error: 'Invalid session' }, 400, false);

    let session;
    try {
      const response = await stripeFetch(
        `https://api.stripe.com/v1/checkout/sessions/${id}`,
        withTimeout({ headers: { Authorization: `Bearer ${env.STRIPE_TEST_SECRET_KEY}` } }),
      );
      if (!response.ok) {
        console.error(JSON.stringify({ event: 'stripe_session_fetch_failed', session_id: id, status: response.status }));
        return reply({ error: 'Unable to verify payment' }, 502, false);
      }
      session = await response.json();
    } catch {
      console.error(JSON.stringify({ event: 'stripe_session_fetch_error', session_id: id }));
      return reply({ error: 'Unable to verify payment' }, 502, false);
    }

    if (session.id !== id || session.livemode !== false) return reply({error:'Session mismatch'},400,false);
    if (session.payment_status !== 'paid') {
      return reply({ received: true, payment: 'pending' }, 200, false);
    }

    const eventId = typeof event.id === 'string' && /^evt_[A-Za-z0-9_-]{1,128}$/.test(event.id) ? event.id : null;
    if (!eventId) return reply({ error: 'Invalid event ID' }, 400, false);
    try {
      await recordOrderEvent(env.ORDER_EVENTS, { sessionId: id, eventId, outcome: 'received' });
    } catch {
      console.error(JSON.stringify({ event: 'order_event_write_failed', session_id: id }));
      return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
    }

    try {
      if (session.metadata?.sd_rule || env.SD_OFFERS === RULE) {
        if (session.metadata?.sd_rule !== RULE) return reply({received:true, ignored:true},200,false);
        if (!await recordPaidBuyer(env,session)) throw new OrderReviewError('buyer_mismatch','Check buyer history');
        await createDraft(session,env.PRINTFUL_API_KEY,stripeFetch,{couponId:env.SD_COUPON_ID});
        await recordOrderEvent(env.ORDER_EVENTS, {sessionId:id,eventId,outcome:'received',reason:'sd65_validated'});
        return reply({received:true,fulfillment:'validated'},200,false);
      }
      const result = await createDraft(session, env.PRINTFUL_API_KEY, stripeFetch);
      await recordOrderEvent(env.ORDER_EVENTS, { sessionId: id, eventId, outcome: 'draft', draftId: result.id });
      console.log(JSON.stringify({
        event: 'printful_draft_reconciled',
        session_id: id,
        external_id: result.external_id,
        draft_id: result.id,
        created: result.created,
        destination_changed: result.destinationChanged,
      }));
      return reply({ received: true, fulfillment: 'draft', created: result.created, external_id: result.external_id }, 200, false);
    } catch (err) {
      if (err instanceof OrderReviewError) {
        try {
          await recordOrderEvent(env.ORDER_EVENTS, { sessionId: id, eventId, outcome: 'review_required', reason: err.code });
        } catch {
          console.error(JSON.stringify({ event: 'order_review_write_failed', session_id: id }));
          return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
        }
        console.error(JSON.stringify({ event: 'order_review_required', session_id: id, code: err.code, ...err.details }));
        return reply({ received: true, fulfillment: 'review_required', code: err.code }, 202, false);
      }
      const code = err instanceof TransientFulfillmentError ? err.code : 'fulfillment_retry';
      console.error(JSON.stringify({ event: 'fulfillment_transient_error', session_id: id, code }));
      return reply({ error: 'Temporary fulfillment error; retry scheduled', code }, 503, false);
    }
  }

  if (!['/api/test-checkout', '/api/test-shipping'].includes(url.pathname)) return reply({ error: 'Not found' }, 404);
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' },
    });
  }
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  if (request.headers.get('Origin') !== origin) return reply({ error: 'Origin not allowed' }, 403);
  if (!/^(sk|rk)_test_/.test(env.STRIPE_TEST_SECRET_KEY || '')) return reply({ error: 'Test checkout is not configured' }, 503);
  if (!env.PRINTFUL_API_KEY) return reply({ error: 'Test shipping is not configured' }, 503);
  if (!(request.headers.get('Content-Type') || '').toLowerCase().startsWith('application/json')) return reply({ error: 'JSON required' }, 415);

  const bodyResult = await readBodyLimited(request, 4096);
  if (bodyResult.error === 'too_large') return reply({ error: 'Request too large' }, 413);
  if (bodyResult.error) return reply({ error: 'Invalid request' }, 400);

  let payload;
  try { payload = JSON.parse(bodyResult.text); } catch { return reply({ error: 'Invalid request' }, 400); }

  if (payload?.ruleset === RULE && env.SD_OFFERS !== RULE) return reply({error:'offers_unavailable'},503);
  const items = validateCart(payload?.items, env.SD_OFFERS === RULE && env.SD_RUIDO_RELEASE === 'enabled');
  if (!items) return reply({ error: 'Invalid cart' }, 400);
  if (url.pathname === '/api/test-shipping' && payload.estimate === true) {
    return shippingEstimate({items, env, request: stripeFetch, reply});
  }
  const destination = validateDestination(payload?.destination);
  if (!destination) return reply({ error: 'Valid US state and five-digit ZIP required' }, 400);

  if (env.SD_OFFERS === RULE || payload.ruleset !== undefined || payload.coupon !== undefined) {
    return offerCheckout({items, destination, payload, env, request: stripeFetch, reply,
      live: false, checkout: url.pathname === '/api/test-checkout'});
  }
  let quote;
  try { quote = await getCustomerShippingQuote(items, destination, env.PRINTFUL_API_KEY, stripeFetch); }
  catch { return reply({ error: 'Shipping quote unavailable' }, 502); }
  if (url.pathname === '/api/test-shipping') return reply({ shipping_cents: quote.cents, currency: 'usd' });

  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const form = new URLSearchParams({
    mode: 'payment',
    expires_at: String(expiresAt),
    success_url: `${origin}/merch/?checkout=test-success`,
    cancel_url: `${origin}/merch/?checkout=test-cancelled`,
    'shipping_address_collection[allowed_countries][0]': 'US',
    'shipping_options[0][shipping_rate_data][type]': 'fixed_amount',
    'shipping_options[0][shipping_rate_data][display_name]': 'Standard shipping',
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]': String(quote.cents),
    'shipping_options[0][shipping_rate_data][fixed_amount][currency]': 'usd',
    'automatic_tax[enabled]': 'true',
    'metadata[quoted_state]': destination.state,
    'metadata[quoted_zip]': destination.zip,
    'metadata[quoted_shipping_cents]': String(quote.cents),
    'metadata[shipping_method]': quote.method,
    'payment_method_types[0]': 'card',
  });
  items.forEach((item, i) => {
    form.set(`line_items[${i}][price_data][currency]`, 'usd');
    form.set(`line_items[${i}][price_data][unit_amount]`, String(catalog[item.id].cents));
    form.set(`line_items[${i}][price_data][product_data][name]`, catalog[item.id].title);
    // The account default is for digital services; these items are physical goods.
    form.set(`line_items[${i}][price_data][product_data][tax_code]`, getTaxCode(item.id));
    form.set(`line_items[${i}][quantity]`, String(item.quantity));
    form.set(`metadata[item_${i}]`, `${item.id}:${item.quantity}`);
    form.set(`metadata[catalog_snapshot_${i}]`, catalogSnapshot(item.id));
  });

  let response;
  try {
    response = await stripeFetch('https://api.stripe.com/v1/checkout/sessions', withTimeout({
      method: 'POST',
      headers: { Authorization: `Bearer ${env.STRIPE_TEST_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    }));
  } catch { return reply({ error: 'Unable to start test checkout' }, 502); }
  if (!response.ok) return reply({ error: 'Unable to start test checkout' }, 502);
  const session = await response.json();
  let checkoutUrl;
  try { checkoutUrl = new URL(session.url); } catch { return reply({ error: 'Invalid checkout response' }, 502); }
  if (session.livemode !== false || checkoutUrl.protocol !== 'https:' || checkoutUrl.hostname !== 'checkout.stripe.com') {
    return reply({ error: 'Invalid checkout response' }, 502);
  }
  return reply({ url: checkoutUrl.href });
}

export default { fetch(request, env) { return handle(request, env); } };
