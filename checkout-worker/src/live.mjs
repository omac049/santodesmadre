import {offerCheckout, shippingEstimate} from './offers.mjs';
import {RULE} from './offer-policy.mjs';
import {recordPaidBuyer} from './first-orders.mjs';
import {reviewRuidoCart} from './ruido-review.mjs';
// LIVE PRODUCTION WORKER (separate from santo-desmadre-checkout-test).
// Strictly enforces live Stripe keys/events only and refuses any test credentials or events.
// Prices, catalog snapshots, and shipping quotes are controlled server-side.
import { catalog, catalogSnapshot, getTaxCode } from './catalog.mjs';
import { getCustomerShippingQuote, validateDestination, withTimeout } from './shipping.mjs';
import {
  verifyStripeSignature,
  createDraft,
  cancelDraftOrder,
  deriveExternalId,
  OrderReviewError,
  TransientFulfillmentError,
} from './fulfillment.mjs';
import { confirmPaidLiveDraft } from './automatic-confirmation.mjs';
import { recordOrderEvent } from './order-events.mjs';
import { checkRateLimit } from './rate-limit.mjs';

const origin = 'https://santodesmother.com';
const SESSION_TTL_SECONDS = 30 * 60;
const SHIPPING_RATE_LIMIT_PER_MIN = 30;
const CHECKOUT_RATE_LIMIT_PER_MIN = 10;

const reply = (body, status = 200, cors = true, extraHeaders = {}) => {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };
  if (cors) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
};

async function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) diff |= bytesA[i] ^ bytesB[i];
  return diff === 0;
}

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

export function validateCart(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 10) return null;
  const seen = new Set();
  for (const item of items) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      !Object.hasOwn(catalog, item.id) ||
      seen.has(item.id) ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 5
    ) {
      return null;
    }
    seen.add(item.id);
  }
  return items;
}

// Stripe sets `refunded: true` on a charge only when it is refunded in full.
export function isFullRefund(charge) {
  if (charge?.refunded === true) return true;
  const amount = Number(charge?.amount);
  const refundedAmount = Number(charge?.amount_refunded);
  return Number.isInteger(amount) && amount > 0 && Number.isInteger(refundedAmount) && refundedAmount >= amount;
}

async function handleStripeRefundOrDispute(event, eventId, env, stripeFetch) {
  const obj = event.data?.object || {};
  const paymentIntent = typeof obj.payment_intent === 'string' && /^pi_[A-Za-z0-9_]+$/.test(obj.payment_intent)
    ? obj.payment_intent
    : null;
  if (!paymentIntent) return reply({ received: true, ignored: true }, 200, false);

  let sessionsRes;
  try {
    sessionsRes = await stripeFetch(
      `https://api.stripe.com/v1/checkout/sessions?payment_intent=${encodeURIComponent(paymentIntent)}&limit=1`,
      withTimeout({ headers: { Authorization: `Bearer ${env.STRIPE_LIVE_SECRET_KEY}` } }),
    );
  } catch {
    return reply({ error: 'Unable to look up session for refund/dispute' }, 502, false);
  }
  if (!sessionsRes.ok) return reply({ error: 'Unable to look up session for refund/dispute' }, 502, false);
  const list = await sessionsRes.json();
  const session = Array.isArray(list.data) ? list.data[0] : null;
  if (!session || !/^cs_live_[A-Za-z0-9_-]{8,128}$/.test(session.id || '')) {
    return reply({ received: true, ignored: true }, 200, false);
  }

  const externalId = await deriveExternalId(session.id);
  const outcome = event.type === 'charge.dispute.created' ? 'disputed' : 'refunded';
  try {
    await recordOrderEvent(env.ORDER_EVENTS, { sessionId: session.id, eventId, outcome, reason: event.type });
  } catch {
    console.error(JSON.stringify({ event: 'order_event_write_failed', session_id: session.id }));
    return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
  }

  // A partial refund (e.g. one item, or shipping) must not cancel the whole order.
  // Only a full refund cancels an unconfirmed draft; partial refunds go to an operator.
  if (outcome === 'refunded' && !isFullRefund(obj)) {
    try {
      await recordOrderEvent(env.ORDER_EVENTS, {
        sessionId: session.id,
        eventId,
        outcome: 'review_required',
        reason: 'partial_refund',
      });
    } catch {
      console.error(JSON.stringify({ event: 'order_review_write_failed', session_id: session.id }));
      return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
    }
    console.error(JSON.stringify({ event: 'order_review_required', session_id: session.id, external_id: externalId, code: 'partial_refund' }));
    return reply({ received: true, fulfillment: 'review_required', code: 'partial_refund' }, 202, false);
  }

  let cancelResult;
  try {
    cancelResult = await cancelDraftOrder(externalId, env.PRINTFUL_API_KEY, stripeFetch);
  } catch (err) {
    if (err instanceof OrderReviewError) {
      try {
        await recordOrderEvent(env.ORDER_EVENTS, { sessionId: session.id, eventId, outcome: 'review_required', reason: err.code });
      } catch {
        return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
      }
      console.error(JSON.stringify({ event: 'order_review_required', session_id: session.id, code: err.code }));
      return reply({ received: true, fulfillment: 'review_required', code: err.code }, 202, false);
    }
    return reply({ error: 'Temporary fulfillment error; retry scheduled' }, 503, false);
  }

  if (cancelResult.status === 'canceled') {
    try {
      await recordOrderEvent(env.ORDER_EVENTS, {
        sessionId: session.id,
        eventId,
        outcome: 'printful_canceled',
        reason: outcome,
        draftId: cancelResult.id,
      });
    } catch {
      // The draft is already canceled; a retry finds it canceled and records nothing new.
      console.error(JSON.stringify({ event: 'order_event_write_failed', session_id: session.id }));
    }
    console.log(JSON.stringify({ event: 'printful_draft_canceled', session_id: session.id, external_id: externalId, cause: outcome }));
    return reply({ received: true, action: 'draft_canceled', external_id: externalId }, 200, false);
  }

  if (cancelResult.status === 'already_submitted') {
    const code = outcome === 'disputed' ? 'dispute_after_submission' : 'refund_after_submission';
    try {
      await recordOrderEvent(env.ORDER_EVENTS, {
        sessionId: session.id,
        eventId,
        outcome: 'review_required',
        reason: code,
        draftId: cancelResult.id,
      });
    } catch {
      return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
    }
    console.error(JSON.stringify({
      event: 'order_review_required',
      session_id: session.id,
      external_id: externalId,
      code,
      printful_status: cancelResult.orderStatus,
    }));
    return reply({ received: true, fulfillment: 'review_required', code }, 202, false);
  }

  return reply({ received: true, action: cancelResult.status, external_id: externalId }, 200, false);
}

async function handleStripeWebhook(request, env, stripeFetch) {
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405, false);
  if (
    !env.STRIPE_LIVE_WEBHOOK_SECRET ||
    !env.PRINTFUL_API_KEY ||
    !env.ORDER_EVENTS ||
    !/^(sk|rk)_live_/.test(env.STRIPE_LIVE_SECRET_KEY || '')
  ) {
    return reply({ error: 'Live fulfillment is not configured' }, 503, false);
  }

  const bodyResult = await readBodyLimited(request, 65536);
  if (bodyResult.error === 'too_large') return reply({ error: 'Request too large' }, 413, false);
  if (bodyResult.error) return reply({ error: 'Invalid request' }, 400, false);

  const raw = bodyResult.text;
  if (!await verifyStripeSignature(raw, request.headers.get('Stripe-Signature'), env.STRIPE_LIVE_WEBHOOK_SECRET)) {
    return reply({ error: 'Invalid signature' }, 400, false);
  }

  let event;
  try { event = JSON.parse(raw); } catch { return reply({ error: 'Invalid event' }, 400, false); }
  if (event.livemode !== true) return reply({ error: 'Test events are not supported on live webhook' }, 400, false);

  const eventId = typeof event.id === 'string' && /^evt_[A-Za-z0-9_-]{1,128}$/.test(event.id) ? event.id : null;
  if (!eventId) return reply({ error: 'Invalid event ID' }, 400, false);

  if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
    return handleStripeRefundOrDispute(event, eventId, env, stripeFetch);
  }

  if (!['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
    return reply({ received: true, ignored: true }, 200, false);
  }

  const id = event.data?.object?.id;
  if (!/^cs_live_[A-Za-z0-9_-]{8,128}$/.test(id || '')) return reply({ error: 'Invalid live session' }, 400, false);

  let session;
  try {
    const response = await stripeFetch(
      `https://api.stripe.com/v1/checkout/sessions/${id}?expand[]=payment_intent.latest_charge`,
      withTimeout({ headers: { Authorization: `Bearer ${env.STRIPE_LIVE_SECRET_KEY}` } }),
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

  if (session.id !== id || session.livemode !== true) return reply({ error: 'Non-live session rejected' }, 400, false);
  if (session.payment_status !== 'paid') return reply({ received: true, payment: 'pending' }, 200, false);

  try {
    await recordOrderEvent(env.ORDER_EVENTS, { sessionId: id, eventId, outcome: 'received' });
  } catch {
    console.error(JSON.stringify({ event: 'order_event_write_failed', session_id: id }));
    return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
  }

  const autoConfirm = env.LIVE_AUTOMATIC_FULFILLMENT === 'true';

  try {
    if ((session.metadata?.sd_rule || (env.SD_OFFERS === RULE && session.metadata?.item_0)) &&
        !await recordPaidBuyer(env, session)) throw new OrderReviewError('buyer_mismatch','Check buyer history');
    if (session.metadata?.sd_rule) {
      const pi = session.payment_intent, charge = pi?.latest_charge;
      if (pi?.status !== 'succeeded' || charge?.captured !== true || charge.paid !== true ||
          charge.disputed !== false || charge.amount_refunded !== 0 || charge.amount_captured !== session.amount_total ||
          charge.amount !== session.amount_total || charge.currency !== 'usd') {
        throw new OrderReviewError('payment_needs_review','Check capture, refund or dispute');
      }
    }
    const draftResult = await createDraft(session, env.PRINTFUL_API_KEY, stripeFetch, {
      expectedMode: 'live',
      allowSubmitted: autoConfirm, couponId: env.SD_COUPON_ID,
    });

    if (!draftResult.alreadySubmitted) {
      await recordOrderEvent(env.ORDER_EVENTS, {
        sessionId: id,
        eventId,
        outcome: 'draft',
        draftId: draftResult.id,
      });
    }

    // One unconfirmed draft for the whole cart, including any Sacred Heart lines.
    if (session.metadata?.sd_rule === RULE &&
        (session.metadata.sd_coupon || session.total_details?.amount_shipping === 0)) {
      draftResult.review ||= 'promotion_manual_review';
    }
    if (draftResult.review) {
      if (draftResult.alreadySubmitted) {
        return reply({ received: true, fulfillment: 'submitted', reconciled: true }, 200, false);
      }
      await recordOrderEvent(env.ORDER_EVENTS, {
        sessionId: id, eventId, outcome: 'review_required',
        reason: draftResult.review, draftId: draftResult.id,
      });
      return reply({ received: true, fulfillment: 'review_required', code: draftResult.review }, 202, false);
    }

    if (autoConfirm) {
      const confirmed = await confirmPaidLiveDraft({ sessionId: id, env, request: stripeFetch });
      await recordOrderEvent(env.ORDER_EVENTS, {
        sessionId: id,
        eventId,
        outcome: 'confirmed',
        reason: confirmed.status,
        draftId: confirmed.orderId ?? draftResult.id,
      });
      console.log(JSON.stringify({
        event: 'printful_order_confirmed',
        session_id: id,
        external_id: draftResult.external_id,
        order_id: confirmed.orderId ?? draftResult.id,
        status: confirmed.status,
        reconciled: confirmed.reconciled,
      }));
      return reply({
        received: true,
        fulfillment: 'confirmed',
        status: confirmed.status,
        reconciled: confirmed.reconciled,
        external_id: draftResult.external_id,
      }, 200, false);
    }

    console.log(JSON.stringify({
      event: 'printful_draft_reconciled',
      session_id: id,
      external_id: draftResult.external_id,
      draft_id: draftResult.id,
      created: draftResult.created,
      destination_changed: draftResult.destinationChanged,
    }));
    return reply({
      received: true,
      fulfillment: 'draft',
      created: draftResult.created,
      external_id: draftResult.external_id,
    }, 200, false);
  } catch (err) {
    if (err instanceof OrderReviewError) {
      try {
        await recordOrderEvent(env.ORDER_EVENTS, {
          sessionId: id,
          eventId,
          outcome: 'review_required',
          reason: err.code,
        });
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

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// Printful API v2 webhooks sign the raw body with HMAC-SHA256. The signature arrives as hex in
// `x-pf-webhook-signature`; the key is the hex-encoded secret returned when the webhook is configured.
export async function verifyPrintfulSignature(raw, signature, hexKey) {
  const keyBytes = hexToBytes(hexKey);
  if (!keyBytes || typeof signature !== 'string' || !signature) return false;
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const expected = Array.from(mac, b => b.toString(16).padStart(2, '0')).join('');
  return constantTimeEqual(signature.trim().toLowerCase(), expected);
}

// Accepts either a signed Printful v2 delivery, or a v1 delivery to a URL carrying the shared
// token (`/api/printful-webhook?token=...`), because v1 webhooks send no auth header of their own.
async function isAuthorizedPrintfulDelivery(request, raw, env) {
  const signature = request.headers.get('x-pf-webhook-signature');
  if (signature && env.PRINTFUL_WEBHOOK_SIGNING_KEY) {
    return verifyPrintfulSignature(raw, signature, env.PRINTFUL_WEBHOOK_SIGNING_KEY);
  }
  if (!env.PRINTFUL_WEBHOOK_SECRET) return false;
  const token = new URL(request.url).searchParams.get('token') || '';
  if (token) return constantTimeEqual(token, env.PRINTFUL_WEBHOOK_SECRET);
  const authHeader = request.headers.get('Authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const supplied = bearer || (request.headers.get('X-Printful-Webhook-Secret') || '').trim();
  return constantTimeEqual(supplied, env.PRINTFUL_WEBHOOK_SECRET);
}

async function handlePrintfulWebhook(request, env) {
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405, false);
  if ((!env.PRINTFUL_WEBHOOK_SECRET && !env.PRINTFUL_WEBHOOK_SIGNING_KEY) || !env.ORDER_EVENTS) {
    return reply({ error: 'Printful webhook is not configured' }, 503, false);
  }

  const bodyResult = await readBodyLimited(request, 65536);
  if (bodyResult.error === 'too_large') return reply({ error: 'Request too large' }, 413, false);
  if (bodyResult.error) return reply({ error: 'Invalid request' }, 400, false);

  if (!await isAuthorizedPrintfulDelivery(request, bodyResult.text, env)) {
    return reply({ error: 'Unauthorized' }, 401, false);
  }

  let payload;
  try { payload = JSON.parse(bodyResult.text); } catch { return reply({ error: 'Invalid JSON' }, 400, false); }

  const type = typeof payload?.type === 'string' ? payload.type : '';
  const order = payload?.data?.order || payload?.data?.shipment?.order || {};
  const rawExternalId = order.external_id ?? payload?.data?.external_id;
  const externalId = typeof rawExternalId === 'string' ? rawExternalId : '';
  if (!/^sd-[0-9a-f]{28}$/.test(externalId)) {
    return reply({ received: true, ignored: true }, 200, false);
  }

  const outcomeMap = {
    order_failed: { outcome: 'printful_failed', alert: true },
    order_put_hold: { outcome: 'printful_hold', alert: true },
    order_canceled: { outcome: 'printful_canceled', alert: false },
    package_shipped: { outcome: 'printful_shipped', alert: false },
    // API v2 event names.
    shipment_sent: { outcome: 'printful_shipped', alert: false },
  };
  const mapping = outcomeMap[type];
  if (!mapping) return reply({ received: true, ignored: true }, 200, false);

  const eventId = `pf_${type}_${order.id ?? 'unknown'}_${payload.created ?? Math.floor(Date.now() / 1000)}`;
  const reason = typeof payload?.data?.reason === 'string' ? payload.data.reason.slice(0, 120) : type;

  try {
    await recordOrderEvent(env.ORDER_EVENTS, {
      sessionId: externalId,
      eventId,
      outcome: mapping.outcome,
      reason,
      draftId: order.id ?? null,
    });
  } catch {
    console.error(JSON.stringify({ event: 'printful_event_write_failed', external_id: externalId, type }));
    return reply({ error: 'Order tracking unavailable; retry scheduled' }, 503, false);
  }

  if (mapping.alert) {
    console.error(JSON.stringify({
      event: 'order_review_required',
      external_id: externalId,
      order_id: order.id ?? null,
      code: mapping.outcome,
    }));
  } else {
    console.log(JSON.stringify({
      event: mapping.outcome,
      external_id: externalId,
      order_id: order.id ?? null,
    }));
  }

  return reply({ received: true, outcome: mapping.outcome, external_id: externalId }, 200, false);
}

async function handleAdminOrders(request, env) {
  if (request.method !== 'GET') return reply({ error: 'Method not allowed' }, 405, false);
  if (!env.ADMIN_API_TOKEN || !env.ORDER_EVENTS) {
    return reply({ error: 'Operator API is not configured' }, 503, false);
  }
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!await constantTimeEqual(token, env.ADMIN_API_TOKEN)) {
    return reply({ error: 'Unauthorized' }, 401, false);
  }

  try {
    const [reviewRows, recentRows, claimRows] = await Promise.all([
      env.ORDER_EVENTS.prepare(
        "SELECT id, session_id, event_id, outcome, reason, draft_id, created_at FROM order_events WHERE outcome IN ('review_required', 'printful_failed', 'printful_hold', 'disputed') ORDER BY id DESC LIMIT 50",
      ).all(),
      env.ORDER_EVENTS.prepare(
        'SELECT id, session_id, event_id, outcome, reason, draft_id, created_at FROM order_events ORDER BY id DESC LIMIT 50',
      ).all(),
      env.ORDER_EVENTS.prepare(
        'SELECT session_id, external_id, claimed_at FROM confirmation_claims ORDER BY claimed_at DESC LIMIT 50',
      ).all(),
    ]);
    return reply({
      review_required: reviewRows.results || [],
      recent_events: recentRows.results || [],
      confirmation_claims: claimRows.results || [],
    }, 200, false);
  } catch {
    return reply({ error: 'Unable to query order tracking database' }, 503, false);
  }
}

export async function handleLive(request, env, stripeFetch = fetch) {
  const url = new URL(request.url);

  if (url.pathname === '/api/stripe-webhook') {
    return handleStripeWebhook(request, env, stripeFetch);
  }
  if (url.pathname === '/api/printful-webhook') {
    return handlePrintfulWebhook(request, env);
  }
  if (url.pathname === '/api/admin/orders') {
    return handleAdminOrders(request, env);
  }

  if (!['/api/checkout', '/api/shipping'].includes(url.pathname)) {
    return reply({ error: 'Not found' }, 404);
  }
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Vary': 'Origin',
      },
    });
  }
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  if (request.headers.get('Origin') !== origin) return reply({ error: 'Origin not allowed' }, 403);
  if (!/^(sk|rk)_live_/.test(env.STRIPE_LIVE_SECRET_KEY || '')) {
    return reply({ error: 'Checkout is not configured' }, 503);
  }
  if (!env.PRINTFUL_API_KEY) return reply({ error: 'Shipping is not configured' }, 503);
  if (!(request.headers.get('Content-Type') || '').toLowerCase().startsWith('application/json')) {
    return reply({ error: 'JSON required' }, 415);
  }

  const isCheckout = url.pathname === '/api/checkout';
  const rateCheck = await checkRateLimit(env.ORDER_EVENTS, {
    bucket: isCheckout ? 'live-checkout' : 'live-shipping',
    request,
    limit: isCheckout ? CHECKOUT_RATE_LIMIT_PER_MIN : SHIPPING_RATE_LIMIT_PER_MIN,
  });
  if (!rateCheck.allowed) {
    return reply(
      { error: 'Too many requests. Please wait a moment and try again.' },
      429,
      true,
      { 'Retry-After': String(rateCheck.retryAfter) },
    );
  }

  const bodyResult = await readBodyLimited(request, 4096);
  if (bodyResult.error === 'too_large') return reply({ error: 'Request too large' }, 413);
  if (bodyResult.error) return reply({ error: 'Invalid request' }, 400);

  let payload;
  try { payload = JSON.parse(bodyResult.text); } catch { return reply({ error: 'Invalid request' }, 400); }

  const items = validateCart(payload?.items);
  if (!items) return reply({ error: 'Invalid cart' }, 400);
  const hasRuido = items.some(({id})=>catalog[id].ruido);
  if (hasRuido && (env.SD_RUIDO_RELEASE !== 'enabled' || items.some(({id})=>catalog[id].proofHold))) {
    return reply({error:'Collection on hold'},409);
  }
  if (url.pathname === '/api/shipping' && payload.estimate === true) {
    return shippingEstimate({items, env, request: stripeFetch, reply});
  }
  const destination = validateDestination(payload?.destination);
  if (!destination) return reply({ error: 'Valid US state and five-digit ZIP required' }, 400);

  if (env.SD_OFFERS === RULE || payload.ruleset !== undefined || payload.coupon !== undefined) {
    return offerCheckout({items, destination, payload, env, request: stripeFetch, reply,
      live: true, checkout: isCheckout});
  }
  const address1 = payload.destination.address1;
  const city = payload.destination.city;
  const validField = (s,min,max) => typeof s === 'string' && s.trim().length >= min && s.length <= max && !/[\x00-\x1f\x7f]/.test(s);
  if (isCheckout && hasRuido && (!validField(address1,3,120) || !validField(city,2,80))) {
    return reply({error:'Street and city required'},400);
  }
  let quote;
  try { quote = await getCustomerShippingQuote(items, destination, env.PRINTFUL_API_KEY, stripeFetch); }
  catch { return reply({ error: 'Shipping quote unavailable' }, 502); }
  if (!isCheckout) return reply({ shipping_cents: quote.cents, currency: 'usd' });

  if (hasRuido) {
    try {
      if (!await reviewRuidoCart(items, destination, quote.cents, env.PRINTFUL_API_KEY, stripeFetch, {address1:address1.trim(), city:city.trim()}))
        return reply({error:'Item needs review'},409);
    } catch { return reply({error:'Cost check unavailable'},502); }
  }
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const form = new URLSearchParams({
    mode: 'payment',
    expires_at: String(expiresAt),
    success_url: `${origin}/merch/?checkout=success`,
    cancel_url: `${origin}/merch/?checkout=cancelled`,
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
    form.set(`line_items[${i}][price_data][product_data][tax_code]`, getTaxCode(item.id));
    form.set(`line_items[${i}][quantity]`, String(item.quantity));
    form.set(`metadata[item_${i}]`, `${item.id}:${item.quantity}`);
    form.set(`metadata[catalog_snapshot_${i}]`, catalogSnapshot(item.id));
  });

  let response;
  try {
    response = await stripeFetch('https://api.stripe.com/v1/checkout/sessions', withTimeout({
      method: 'POST',
      headers: { Authorization: `Bearer ${env.STRIPE_LIVE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
    }));
  } catch { return reply({ error: 'Unable to start checkout' }, 502); }
  if (!response.ok) return reply({ error: 'Unable to start checkout' }, 502);
  const session = await response.json();
  let checkoutUrl;
  try { checkoutUrl = new URL(session.url); } catch { return reply({ error: 'Invalid checkout response' }, 502); }
  if (session.livemode !== true || checkoutUrl.protocol !== 'https:' || checkoutUrl.hostname !== 'checkout.stripe.com') {
    return reply({ error: 'Invalid checkout response' }, 502);
  }
  return reply({ url: checkoutUrl.href });
}

export default { fetch(request, env) { return handleLive(request, env); } };
