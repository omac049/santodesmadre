// Production helper for confirming a verified live Printful draft after payment.
// Never imported by the test-only Worker (src/index.mjs).
import { APPROVED_ARTWORK_FILE_ID, catalog } from './catalog.mjs';
import { makeDraft, OrderReviewError, SUBMITTED_STATUSES, TransientFulfillmentError } from './fulfillment.mjs';
import { getCustomerShippingQuote, isSticker, MAX_STICKER_SHIPPING_SUBSIDY_CENTS, withTimeout } from './shipping.mjs';

export async function confirmPaidLiveDraft({ sessionId, env, request = fetch, expectedArtworkFileId = APPROVED_ARTWORK_FILE_ID }) {
  if (env.LIVE_AUTOMATIC_FULFILLMENT !== 'true' || !/^(sk|rk)_live_/.test(env.STRIPE_LIVE_SECRET_KEY || '') || !env.PRINTFUL_API_KEY) {
    throw new TransientFulfillmentError('live_fulfillment_disabled', 'Live fulfillment is not configured');
  }
  if (!/^cs_live_[A-Za-z0-9_-]{8,128}$/.test(sessionId || '')) {
    throw new OrderReviewError('invalid_session', 'Invalid live session');
  }
  let stripeResponse;
  try {
    stripeResponse = await request(`https://api.stripe.com/v1/checkout/sessions/${sessionId}?expand[]=payment_intent.latest_charge`, withTimeout({
      headers: { Authorization: `Bearer ${env.STRIPE_LIVE_SECRET_KEY}` },
    }));
  } catch { throw new TransientFulfillmentError('stripe_unavailable', 'Unable to verify live payment'); }
  if (!stripeResponse.ok) throw new TransientFulfillmentError('stripe_unavailable', 'Unable to verify live payment');
  const session = await stripeResponse.json();
  if (session.id !== sessionId) throw new OrderReviewError('invalid_session', 'Unexpected Stripe session');
  if (session.metadata?.sd_rule && (session.metadata.sd_coupon || session.total_details?.amount_shipping === 0)) {
    throw new OrderReviewError('promotion_manual_review', 'Verify the final supplier quote before confirming');
  }
  const intent = session.payment_intent;
  const charge = intent?.latest_charge;
  if (!Number.isSafeInteger(session.amount_total) || session.amount_total <= 0 || intent?.status !== 'succeeded' || charge?.paid !== true || charge?.captured !== true || charge?.disputed !== false ||
      charge?.amount_refunded !== 0 || charge?.amount !== session.amount_total || charge?.amount_captured !== session.amount_total || charge?.currency !== 'usd') {
    throw new OrderReviewError('payment_needs_review', 'Payment is refunded, disputed, or could not be verified');
  }
  const { draft, cartItems, destination, quotedShipping } = await makeDraft(session, { allowAddressChange: true, expectedMode: 'live' });
  if (cartItems.some(({ id }) => catalog[id].manualReview)) {
    throw new OrderReviewError('tanda_manual_review', 'This cart needs manual approval');
  }
  const headers = { Authorization: `Bearer ${env.PRINTFUL_API_KEY}`, 'X-PF-Store-Id': '19178238', 'Content-Type': 'application/json' };
  const lookup = async () => {
    let response;
    try { response = await request(`https://api.printful.com/orders/@${draft.external_id}`, withTimeout({ headers })); }
    catch { throw new TransientFulfillmentError('printful_lookup_unavailable', 'Unable to verify Printful order'); }
    if (!response.ok) throw new TransientFulfillmentError('printful_lookup_unavailable', 'Unable to verify Printful order');
    const order = (await response.json()).result;
    if (!order || order.external_id !== draft.external_id) throw new OrderReviewError('order_mismatch', 'Unexpected Printful order');
    return order;
  };
  const order = await lookup();
  const expectedItems = draft.items.map(x => `${x.sync_variant_id}:${x.quantity}`).sort();
  const actualItems = Array.isArray(order.items) ? order.items.map(x => `${x.sync_variant_id}:${x.quantity}`).sort() : [];
  const actualAddress = order.recipient || {};
  if (order.shipping !== draft.shipping || JSON.stringify(expectedItems) !== JSON.stringify(actualItems) ||
      ['name', 'address1', 'address2', 'city', 'state_code', 'country_code', 'zip'].some(key => String(actualAddress[key] || '').trim().toUpperCase() !== String(draft.recipient[key] || '').trim().toUpperCase())) {
    throw new OrderReviewError('order_mismatch', 'Printful order differs from the paid order');
  }
  // Every auto-confirmable variant uses the same reviewed Printful file. Any new
  // placement or changed file must be explicitly reviewed before confirmation.
  if (order.items.some(item => {
    if (!Array.isArray(item.files)) return true;
    const printFiles = item.files.filter(file => file.type !== 'preview');
    return printFiles.length !== 1 || printFiles[0].type !== 'default' || printFiles[0].id !== expectedArtworkFileId || printFiles[0].status !== 'ok';
  })) throw new OrderReviewError('artwork_changed', 'Printful artwork needs review');
  if (SUBMITTED_STATUSES.has(order.status)) return { status: order.status, reconciled: true };
  if (order.status !== 'draft') throw new OrderReviewError('order_needs_review', 'Printful order cannot be automatically confirmed');
  const parseMoney = value => {
    if (typeof value !== 'string' || !/^\d{1,6}\.\d{2}$/.test(value)) return null;
    const [dollars, cents] = value.split('.').map(Number);
    return dollars * 100 + cents;
  };
  const productionCost = parseMoney(order.costs?.total);
  const draftShipping = parseMoney(order.costs?.shipping);
  if (order.costs?.currency !== 'USD' || productionCost === null || draftShipping === null) {
    throw new OrderReviewError('production_cost_unavailable', 'Printful cost could not be verified');
  }
  // Sticker shipping is partly covered by the shop, so Printful may charge a bit more than the customer paid.
  const allowedSubsidy = cartItems.some(item => isSticker(item.id)) ? MAX_STICKER_SHIPPING_SUBSIDY_CENTS : 0;
  if (draftShipping > quotedShipping + allowedSubsidy) {
    throw new OrderReviewError('shipping_undercharged', 'Printful draft shipping exceeds the amount paid');
  }
  if (productionCost > session.amount_subtotal + quotedShipping) {
    throw new OrderReviewError('production_cost_exceeds_revenue', 'Printful cost exceeds collected item and shipping revenue');
  }
  let rate;
  try { rate = await getCustomerShippingQuote(cartItems, destination, env.PRINTFUL_API_KEY, request); }
  catch { throw new TransientFulfillmentError('shipping_unavailable', 'Unable to verify current shipping'); }
  if (rate.cents > quotedShipping) throw new OrderReviewError('shipping_undercharged', 'Shipping costs exceed the amount paid');

  // One durable claim per session. A claim is never automatically released: a crash
  // or ambiguous response must be investigated rather than resubmitted blindly.
  let claim;
  try {
    if (!env.ORDER_EVENTS) throw Error('Missing order database');
    claim = await env.ORDER_EVENTS.prepare(
      'INSERT OR IGNORE INTO confirmation_claims (session_id, external_id) VALUES (?1, ?2)',
    ).bind(sessionId, draft.external_id).run();
    if (!claim.success || !Number.isInteger(claim.meta?.changes)) throw Error('Invalid claim result');
  } catch { throw new TransientFulfillmentError('confirmation_claim_unavailable', 'Unable to secure confirmation'); }
  if (claim.meta.changes !== 1) {
    const current = await lookup();
    if (SUBMITTED_STATUSES.has(current.status)) return { status: current.status, reconciled: true };
    throw new OrderReviewError('confirmation_claimed', 'Confirmation already attempted; review its outcome');
  }

  try {
    const response = await request(`https://api.printful.com/orders/@${draft.external_id}/confirm`, withTimeout({ method: 'POST', headers }));
    if (response.ok) {
      const confirmed = (await response.json()).result;
      if (confirmed?.external_id === draft.external_id && SUBMITTED_STATUSES.has(confirmed.status)) {
        return { status: confirmed.status, reconciled: false };
      }
    }
  } catch { /* Reconcile uncertain outcomes; never assume a timeout means failure. */ }
  const after = await lookup();
  if (SUBMITTED_STATUSES.has(after.status)) return { status: after.status, reconciled: true };
  if (after.status === 'draft') throw new OrderReviewError('confirmation_uncertain', 'Confirmation outcome is uncertain; manual review required');
  throw new OrderReviewError('order_needs_review', 'Confirmed order needs attention');
}
