import {RULE, totals, couponAllowed} from './offer-policy.mjs';
import {matchesRuido} from './ruido-art.mjs';
import {reviewRuidoCart} from './ruido-review.mjs';
// Fulfillment helpers for creating unconfirmed Printful drafts and reconciling order state.
import { catalog, catalogSnapshot, APPROVED_ARTWORK_FILE_ID } from './catalog.mjs';
import { getCustomerShippingQuote, validateDestination, withTimeout } from './shipping.mjs';

export const SUBMITTED_STATUSES = Object.freeze(new Set(['pending', 'inreview', 'inprocess', 'partial', 'fulfilled']));

export async function deriveExternalId(sessionId) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionId)));
  return `sd-${Array.from(hash.slice(0, 14), b => b.toString(16).padStart(2, '0')).join('')}`;
}

export class OrderReviewError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'OrderReviewError';
    this.code = code;
    this.details = details;
  }
}

export class TransientFulfillmentError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'TransientFulfillmentError';
    this.code = code;
    this.details = details;
  }
}

export async function verifyStripeSignature(raw, header, secret, now = Date.now()) {
  if (!secret || typeof header !== 'string') return false;
  const timestamps = [];
  const signatures = [];
  for (const segment of header.split(',')) {
    const trimmed = segment.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (key === 't') timestamps.push(value);
    else if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) signatures.push(value);
  }
  if (timestamps.length !== 1 || !/^\d{1,12}$/.test(timestamps[0]) || Math.abs(now / 1000 - Number(timestamps[0])) > 300 || !signatures.length) {
    return false;
  }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = new TextEncoder().encode(`${timestamps[0]}.${raw}`);
  for (const hex of signatures) {
    const signature = Uint8Array.from(hex.match(/../g), pair => parseInt(pair, 16));
    if (await crypto.subtle.verify('HMAC', key, signature, bytes)) return true;
  }
  return false;
}

function parseOrderItems(meta) {
  const itemKeys = Object.keys(meta).filter(k => k.startsWith('item_'));
  if (!itemKeys.length || itemKeys.length > 10) {
    throw new OrderReviewError('invalid_items', 'Invalid order items');
  }
  const cartItems = [];
  const printfulItems = [];
  const seen = new Set();
  let subtotal = 0;

  for (const key of itemKeys.sort()) {
    if (!/^item_[0-9]$/.test(key)) {
      throw new OrderReviewError('invalid_items', 'Unexpected item metadata key');
    }
    const value = meta[key];
    const match = /^([a-z0-9-]+):([1-5])$/.exec(String(value || ''));
    if (!match || !Object.hasOwn(catalog, match[1]) || seen.has(match[1])) {
      throw new OrderReviewError('invalid_items', 'Invalid order items');
    }
    seen.add(match[1]);
    const id = match[1];
    const quantity = Number(match[2]);
    const product = catalog[id];
    const snapshotKey = `catalog_snapshot_${key.slice(5)}`;
    if (meta[snapshotKey] !== catalogSnapshot(id)) {
      throw new OrderReviewError('catalog_changed', 'The catalog changed after checkout');
    }
    subtotal += product.cents * quantity;
    cartItems.push({ id, quantity });
    printfulItems.push({ sync_variant_id: product.sync, quantity });
  }

  return { cartItems, printfulItems, subtotal };
}

export async function makeDraft(session, options = {}) {
  const { allowAddressChange = false } = options;
  const live = options.expectedMode === 'live';
  if (
    !session ||
    !(live ? /^cs_live_[A-Za-z0-9_-]{8,128}$/ : /^cs_test_[A-Za-z0-9_-]{8,128}$/).test(session.id || '') ||
    session.livemode !== live ||
    session.status !== 'complete' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'usd'
  ) {
    throw new OrderReviewError('invalid_session', 'Session is not a paid order in the expected mode');
  }

  const meta = {...session.metadata};
  const sandboxKeys = Object.keys(meta).filter(k => k.startsWith('sandbox_item_'));
  if ((meta.sd_rule !== undefined && meta.sd_rule !== RULE) ||
      (sandboxKeys.length && (live || meta.sd_rule !== RULE)) ||
      (!live && meta.sd_rule && Object.keys(meta).some(k => k.startsWith('item_')))) {
    throw new OrderReviewError('invalid_offer', 'Invalid shop or mode');
  }
  for (const k of sandboxKeys) meta[k.slice(8)] = meta[k];
  if (session.automatic_tax?.enabled !== true || session.automatic_tax?.status !== 'complete') {
    throw new OrderReviewError('tax_incomplete', 'Stripe Tax calculation is not complete', {
      tax_status: session.automatic_tax?.status ?? null,
    });
  }
  if (!/^\d{1,6}$/.test(meta.quoted_shipping_cents || '')) {
    throw new OrderReviewError('shipping_quote_missing', 'Quoted shipping metadata is missing');
  }
  const quotedShipping = Number(meta.quoted_shipping_cents);
  if (session.total_details?.amount_shipping !== quotedShipping) {
    throw new OrderReviewError('shipping_amount_mismatch', 'Paid shipping does not match quoted shipping', {
      quoted_shipping_cents: quotedShipping,
      paid_shipping_cents: session.total_details?.amount_shipping ?? null,
    });
  }
  if (!meta.sd_rule && (session.total_details?.amount_discount ?? 0) !== 0) {
    throw new OrderReviewError('unexpected_discount', 'Unexpected discount on test checkout');
  }

  // Support both newer Stripe API versions (collected_information.shipping_details) and legacy shipping_details.
  const shipping = session.collected_information?.shipping_details ?? session.shipping_details;
  const address = shipping?.address;
  const destination = validateDestination({ state: address?.state, zip: address?.postal_code });
  if (!destination || address?.country !== 'US' || meta.shipping_method !== 'STANDARD') {
    throw new OrderReviewError('unsupported_destination', 'Shipping destination must be a valid US address');
  }
  if (![shipping?.name, address?.line1, address?.city].every(v => typeof v === 'string' && v.trim())) {
    throw new OrderReviewError('address_incomplete', 'Shipping address incomplete');
  }

  const quotedDestination = validateDestination({ state: meta.quoted_state, zip: meta.quoted_zip });
  const destinationChanged = !quotedDestination || destination.state !== quotedDestination.state || destination.zip !== quotedDestination.zip;
  if (destinationChanged && !allowAddressChange) {
    throw new OrderReviewError('shipping_destination_changed', 'Shipping destination changed');
  }

  const { cartItems, printfulItems, subtotal } = parseOrderItems(meta);
  let offer;
  if (meta.sd_rule === RULE) {
    const coupon = Boolean(meta.sd_coupon);
    const discounts = session.discounts ?? [];
    offer = totals(cartItems, Number(meta.sd_standard), coupon);
    if (!/^[1-9]\d{0,5}$/.test(meta.sd_standard) ||
        !Number.isSafeInteger(session.amount_total) || !Number.isSafeInteger(session.total_details?.amount_tax) ||
        session.total_details.amount_tax < 0 || session.total_details.amount_discount !== offer.discount ||
        quotedShipping !== offer.shipping || !Array.isArray(discounts) || discounts.length !== Number(coupon) ||
        (coupon && (!couponAllowed(cartItems) || !meta.sd_claim || meta.sd_coupon !== options.couponId ||
          discounts[0]?.coupon !== meta.sd_coupon || discounts[0]?.promotion_code))) {
      throw new OrderReviewError('invalid_offer','Offer does not match the paid order');
    }
  }
  if (session.amount_subtotal !== subtotal) {
    throw new OrderReviewError('amount_mismatch', 'Order subtotal mismatch');
  }
  if (typeof session.amount_total === 'number') {
    const expectedTotal = subtotal - (offer?.discount || 0) + quotedShipping + (session.total_details?.amount_tax ?? 0);
    if (session.amount_total !== expectedTotal) {
      throw new OrderReviewError('total_mismatch', 'Order total mismatch');
    }
  }

  const external_id = await deriveExternalId(session.id);

  const draft = {
    external_id,
    shipping: 'STANDARD',
    recipient: {
      name: shipping.name.trim(),
      address1: address.line1.trim(),
      address2: typeof address.line2 === 'string' && address.line2.trim() ? address.line2.trim() : undefined,
      city: address.city.trim(),
      state_code: destination.state,
      country_code: 'US',
      zip: destination.zip,
      email: typeof session.customer_details?.email === 'string' && session.customer_details.email.trim() ? session.customer_details.email.trim() : undefined,
    },
    items: printfulItems,
  };

  if (allowAddressChange) {
    return { draft, cartItems, destination, destinationChanged, quotedShipping, offer };
  }
  return draft;
}

// A new collection or mixed order always stops for the operator. Distinguish a
// mismatched draft from a verified draft waiting for permission to produce.
export function draftReview(cart, items) {
  if (!cart.some(line => catalog[line.id].manualReview)) return {};
  const mismatch = { review: 'artwork_changed' };
  if (!Array.isArray(items) || cart.length !== items.length) return mismatch;
  for (const { id, quantity } of cart) {
    const product = catalog[id];
    const item = items.find(i => i?.sync_variant_id === product.sync);
    if (product.ruido) {
      if (item?.quantity !== quantity || !matchesRuido(product, item)) return mismatch;
      continue;
    }
    const art = Array.isArray(item?.files) && item.files.filter(f => f?.type !== 'preview');
    if (item?.quantity !== quantity || item.variant_id !== product.variant ||
        art.length !== 1 || art[0]?.status !== 'ok' ||
        art[0].id !== (product.file ?? APPROVED_ARTWORK_FILE_ID) ||
        art[0].type !== (product.fileType ?? 'default')) return mismatch;
    const thread = {
      'sd01-aguja': ['thread_colors_front_large', ['#FFFFFF', '#CC3333']],
      'sd01-maguey': ['thread_colors', ['#01784E', '#FFCC00', '#CC3333']],
    }[id];
    if (thread) {
      const option = key => Array.isArray(item.options) && item.options.find(o => o.id === key)?.value;
      const colors = option(thread[0]);
      if (option('embroidery_type') !== 'flat' || !Array.isArray(colors) ||
          [...colors].sort().join() !== [...thread[1]].sort().join()) return mismatch;
    }
  }
  return { review: cart.some(line=>catalog[line.id].ruido) ? 'sin_tanto_ruido_manual_review' : 'tanda_manual_review' };
}

export async function createDraft(session, token, request = fetch, options = {}) {
  const { expectedMode = 'test', allowSubmitted = false } = options;
  if (!token) throw new TransientFulfillmentError('printful_not_configured', 'Printful not configured');

  const { draft, cartItems, destination, destinationChanged, quotedShipping, offer } = await makeDraft(session, {
    allowAddressChange: true, couponId: options.couponId,
    expectedMode,
  });

  let requotedShippingCents = null;

  const headers = { Authorization: `Bearer ${token}`, 'X-PF-Store-Id': '19178238', 'Content-Type': 'application/json' };
  const lookup = async () => {
    let response;
    try {
      response = await request(`https://api.printful.com/orders/@${draft.external_id}`, withTimeout({ headers }));
    } catch {
      throw new TransientFulfillmentError('printful_lookup_network', 'Could not reach Printful to check existing draft');
    }
    if (response.status === 404) return null;
    if (response.status === 429 || response.status >= 500 || response.status === 401 || response.status === 403) {
      throw new TransientFulfillmentError('printful_lookup_failed', 'Could not verify existing draft', { status: response.status });
    }
    if (!response.ok) {
      throw new TransientFulfillmentError('printful_lookup_failed', 'Could not verify existing draft', { status: response.status });
    }
    const data = await response.json();
    const status = data.result?.status;
    const validStatus = status === 'draft' || (allowSubmitted && SUBMITTED_STATUSES.has(status));
    if (data.result?.external_id !== draft.external_id || !validStatus) {
      throw new OrderReviewError('existing_order_non_draft', 'Existing order needs review', {
        existing_status: status ?? null,
      });
    }
    return data.result;
  };

  const validateOnly = expectedMode === 'test' && Boolean(offer);
  const existing = validateOnly ? null : await lookup();
  if (existing) {
    return {
      created: false,
      alreadySubmitted: SUBMITTED_STATUSES.has(existing.status),
      status: existing.status,
      id: existing.id,
      ...draftReview(cartItems, existing.items),
      external_id: draft.external_id,
      destinationChanged,
      requotedShippingCents,
    };
  }

  // Rates can change even when the customer leaves their address untouched.
  // Existing drafts are reconciled first so retries do not change an order's outcome.
  let liveQuote;
  try {
    liveQuote = await getCustomerShippingQuote(cartItems, destination, token, request);
  } catch (err) {
    if (err?.transient || !err?.status) {
      throw new TransientFulfillmentError('shipping_requote_unavailable', 'Could not verify current shipping');
    }
    throw new OrderReviewError('shipping_requote_failed', 'Shipping address could not be quoted');
  }
  requotedShippingCents = liveQuote.cents;
  if (!offer?.free && liveQuote.cents > quotedShipping) {
    throw new OrderReviewError('shipping_undercharged', 'Current shipping costs more than paid shipping', {
      quoted_shipping_cents: quotedShipping,
      live_shipping_cents: liveQuote.cents,
    });
  }

  if (offer?.free || offer?.discount || cartItems.some(({id})=>catalog[id].ruido)) {
    // Reconcile existing drafts first. Recheck the final address before making a new draft.
    try {
      const ok = await reviewRuidoCart(cartItems, destination, quotedShipping, token, request,
        {offer:offer?.free ? {...offer,standard:liveQuote.cents} : offer, city:draft.recipient.city, address1:draft.recipient.address1, buyerTax:session.total_details?.amount_tax ?? 0});
      if (!ok) throw new Error('Hold');
    } catch {
      throw new OrderReviewError('ruido_manual_check', 'Recheck stock, artwork and delivered costs');
    }
  }
  if (validateOnly) return {validated:true,created:false};
  let response;
  try {
    response = await request('https://api.printful.com/orders?confirm=false', withTimeout({
      method: 'POST',
      headers,
      body: JSON.stringify(draft),
    }));
  } catch {
    // Network drop or timeout after POST: attempt immediate reconciliation before asking Stripe to retry.
    try {
      const reconciled = await lookup();
      if (reconciled) {
        return {
          created: false,
          alreadySubmitted: SUBMITTED_STATUSES.has(reconciled.status),
          status: reconciled.status,
          id: reconciled.id,
          ...draftReview(cartItems, reconciled.items),
          external_id: draft.external_id,
          destinationChanged,
          requotedShippingCents,
        };
      }
    } catch {
      // Fall through to transient retry error below.
    }
    throw new TransientFulfillmentError('printful_post_uncertain', 'Draft creation outcome uncertain; retry for reconciliation');
  }

  if (!response.ok) {
    // Reconcile first in case a concurrent webhook delivery created the same external_id.
    const found = await lookup();
    if (found) {
      return {
        created: false,
        alreadySubmitted: SUBMITTED_STATUSES.has(found.status),
        status: found.status,
        id: found.id,
        ...draftReview(cartItems, found.items),
        external_id: draft.external_id,
        destinationChanged,
        requotedShippingCents,
      };
    }
    if (response.status === 429 || response.status >= 500 || response.status === 401 || response.status === 403) {
      throw new TransientFulfillmentError('printful_create_unavailable', 'Printful temporarily unavailable', { status: response.status });
    }
    throw new OrderReviewError('printful_rejected', 'Printful rejected draft order', { status: response.status });
  }

  const data = await response.json();
  if (data.result?.external_id !== draft.external_id || data.result?.status !== 'draft') {
    throw new OrderReviewError('draft_status_unexpected', 'Draft needs review', {
      status: data.result?.status ?? null,
    });
  }
  return {
    created: true,
    alreadySubmitted: false,
    status: 'draft',
    id: data.result.id,
    ...draftReview(cartItems, data.result.items),
    external_id: draft.external_id,
    destinationChanged,
    requotedShippingCents,
  };
}

// Cancels a Printful order ONLY if it is still an unconfirmed draft.
// Orders already submitted for production are never auto-canceled and require manual review.
export async function cancelDraftOrder(externalId, token, request = fetch) {
  if (!token) throw new TransientFulfillmentError('printful_not_configured', 'Printful not configured');
  const headers = { Authorization: `Bearer ${token}`, 'X-PF-Store-Id': '19178238' };
  let lookupRes;
  try {
    lookupRes = await request(`https://api.printful.com/orders/@${externalId}`, withTimeout({ headers }));
  } catch {
    throw new TransientFulfillmentError('printful_lookup_network', 'Could not reach Printful');
  }
  if (lookupRes.status === 404) return { status: 'not_found', id: null };
  if (!lookupRes.ok) {
    throw new TransientFulfillmentError('printful_lookup_failed', 'Could not check Printful order', { status: lookupRes.status });
  }
  const order = (await lookupRes.json()).result;
  if (!order || order.external_id !== externalId) {
    throw new OrderReviewError('order_mismatch', 'Unexpected Printful order');
  }
  if (order.status === 'canceled') return { status: 'already_canceled', id: order.id ?? null };
  if (order.status !== 'draft') {
    return { status: 'already_submitted', orderStatus: order.status, id: order.id ?? null };
  }

  let deleteRes;
  try {
    deleteRes = await request(`https://api.printful.com/orders/@${externalId}`, withTimeout({ method: 'DELETE', headers }));
  } catch {
    throw new TransientFulfillmentError('printful_cancel_network', 'Could not cancel Printful draft');
  }
  if (!deleteRes.ok) {
    throw new TransientFulfillmentError('printful_cancel_failed', 'Failed to cancel Printful draft', { status: deleteRes.status });
  }
  return { status: 'canceled', id: order.id ?? null };
}
