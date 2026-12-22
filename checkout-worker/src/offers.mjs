import { catalog, catalogSnapshot, getTaxCode } from './catalog.mjs';
import { CODE, RULE, totals, couponAllowed } from './offer-policy.mjs';
import { getCustomerShippingQuote } from './shipping.mjs';
import { reviewRuidoCart } from './ruido-review.mjs';
import { emailOf, identity, buyerState, reserve, sessionState, stripeCall } from './first-orders.mjs';
import { findPages, startPage, openPage, replacePage, bindPage, abandonPage } from './payment-pages.mjs';

const validAddress = (s, min, max) =>
  typeof s === 'string' && s.trim().length >= min && s.length <= max && !/[\x00-\x1f\x7f]/.test(s);
const meta = (name) => 'metadata[' + name + ']';
// Typical address for the early shipping estimate. The buyer's own address always sets the final rate.
export const ESTIMATE_DESTINATION = Object.freeze({ state: 'AZ', zip: '85003' });
export async function shippingEstimate({ items, env, request, reply }) {
  try {
    const { cents } = await getCustomerShippingQuote(items, ESTIMATE_DESTINATION, env.PRINTFUL_API_KEY, request);
    return reply({ estimate: true, shipping_cents: totals(items, cents, false).shipping, currency: 'usd' });
  } catch {
    return reply({ error: 'offers_unavailable' }, 503);
  }
}
// Stripe fills in its shipping form from the customer record, so buyers type their address once.
function customerForm(email, destination, { address1, address2, city, name }) {
  if (!name) return { email };
  return {
    email,
    'shipping[name]': name.trim(),
    'shipping[address][line1]': address1.trim(),
    ...(address2?.trim() ? { 'shipping[address][line2]': address2.trim() } : {}),
    'shipping[address][city]': city.trim(),
    'shipping[address][state]': destination.state,
    'shipping[address][postal_code]': destination.zip,
    'shipping[address][country]': 'US',
  };
}
export function checkoutForm(items, destination, offer, options) {
  const { live, customer, claim, couponId, now, ref } = options;
  const base = 'https://santodesmother.com/merch/?checkout=';
  const form = {
    mode: 'payment',
    expires_at: String(now + 2100),
    // `ref` ties the return page to the checkout this browser tab started.
    success_url: base + (live ? 'success' : 'test-success') + (ref ? '&ref=' + ref : ''),
    cancel_url: base + (live ? 'cancelled' : 'test-cancelled') + (ref ? '&ref=' + ref : ''),
    customer,
    'customer_update[shipping]': 'auto',
    'automatic_tax[enabled]': 'true',
    'allowed_payment_method_types[0]': 'card',
    'shipping_address_collection[allowed_countries][0]': 'US',
    'shipping_options[0][shipping_rate_data][type]': 'fixed_amount',
    'shipping_options[0][shipping_rate_data][display_name]': offer.free
      ? 'Free standard US shipping'
      : 'Standard shipping',
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]': String(offer.shipping),
    'shipping_options[0][shipping_rate_data][fixed_amount][currency]': 'usd',
    [meta('sd_rule')]: RULE,
    [meta('sd_standard')]: String(offer.standard),
    [meta('quoted_state')]: destination.state,
    [meta('quoted_zip')]: destination.zip,
    [meta('quoted_shipping_cents')]: String(offer.shipping),
    [meta('shipping_method')]: 'STANDARD',
  };
  if (claim) form[meta('sd_claim')] = claim;
  if (offer.discount) {
    form['discounts[0][coupon]'] = couponId;
    form[meta('sd_coupon')] = couponId;
  }
  items.forEach(({ id, quantity }, i) => {
    const k = 'line_items[' + i + ']';
    form[k + '[price_data][currency]'] = 'usd';
    form[k + '[price_data][unit_amount]'] = String(catalog[id].cents);
    form[k + '[price_data][product_data][name]'] = catalog[id].title;
    form[k + '[price_data][product_data][tax_code]'] = getTaxCode(id);
    form[k + '[quantity]'] = String(quantity);
    // Legacy test webhooks cannot fulfill these sessions.
    form[meta((live ? 'item_' : 'sandbox_item_') + i)] = id + ':' + quantity;
    form[meta('catalog_snapshot_' + i)] = catalogSnapshot(id);
  });
  return form;
}

export async function offerCheckout({ items, destination, payload, env, request, live, checkout, reply }) {
  const key = live ? env.STRIPE_LIVE_SECRET_KEY : env.STRIPE_TEST_SECRET_KEY;
  const reject = (reason, status = 409) => reply({ error: reason }, status);
  if (payload.ruleset !== RULE) return reject('refresh_shop');
  if (
    env.SD_HISTORY_READY !== 'yes' ||
    !env.ORDER_EVENTS ||
    env.SD_OFFERS !== RULE ||
    !env.SD_IDENTITY_KEY ||
    env.SD_IDENTITY_KEY.length < 32
  )
    return reject('offers_unavailable', 503);
  const raw = payload.coupon ?? '';
  if (typeof raw !== 'string' || raw.length > 40) return reject('invalid_coupon', 400);
  const coupon = raw.trim().toUpperCase();
  if (coupon && coupon !== CODE) return reject('invalid_coupon', 400);
  if (coupon && !couponAllowed(items)) return reject('coupon_excluded');
  const { address1, address2, city, name } = payload.destination;
  if (
    !validAddress(address1, 3, 120) ||
    !validAddress(city, 2, 80) ||
    (address2 !== undefined && !validAddress(address2, 0, 120)) ||
    (name !== undefined && !validAddress(name, 1, 100))
  )
    return reject('address_required', 400);
  const email = emailOf(payload.email);
  if (!email) return reject('email_required', 400);
  // If a checkout fails after closing old payment pages, the shop drops their links and keeps `code`,
  // which stands in for them: a slower request that still holds an old code cannot open a second page.
  const closed = [];
  let page;
  let code;
  let session;
  const failed = (reason, status, extra) =>
    reply({ error: reason, ...extra, ...(closed.length && { closed, code }) }, status);
  try {
    const buyer = identity(email, env.SD_IDENTITY_KEY);
    // `resume` lists the private claims given to this browser for payment pages it opened.
    // An email address alone never closes a payment page.
    const resume = Array.isArray(payload.resume)
      ? payload.resume.slice(0, 8).filter((code) => typeof code === 'string' && code.length <= 64)
      : [];
    const owns = (hold) => Boolean(hold.claim) && resume.includes(hold.claim);
    const alreadyPaid = (hold) => failed('already_paid', 409, { resume: hold.claim });
    // Look at pages first: checking the buyer can delete an expired row that a code still refers to.
    const pages = await findPages(env, buyer, resume, key, request);
    if (pages.paid) return alreadyPaid({ claim: pages.paid });
    if (pages.blocked) return reject('session_open');
    let hold = await buyerState(env, buyer, key, request);
    // That page was just paid. Stop here so the same bag is not charged twice.
    if (hold.state === 'paid' && owns(hold)) return alreadyPaid(hold);
    if (hold.state === 'pending' && !owns(hold)) return reject('session_open');
    let { state } = hold;
    if (coupon && state === 'paid') return reject('coupon_unavailable');
    const couponId = env.SD_COUPON_ID;
    if (coupon) {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(couponId ?? '')) return reject('offers_unavailable', 503);
      const c = await stripeCall(key, request, 'coupons/' + couponId);
      if (
        c.id !== couponId ||
        c.valid !== true ||
        c.percent_off !== 10 ||
        c.duration !== 'once' ||
        c.applies_to?.products?.length ||
        c.applies_to?.billable_items?.length
      )
        return reject('coupon_unavailable');
    }
    const standard = (await getCustomerShippingQuote(items, destination, env.PRINTFUL_API_KEY, request)).cents;
    const offer = totals(items, standard, !!coupon);
    const promo = offer.free || offer.discount > 0;
    const valid =
      (!promo && !items.some(({ id }) => catalog[id].ruido)) ||
      (await reviewRuidoCart(items, destination, offer.shipping, env.PRINTFUL_API_KEY, request, {
        city: city.trim(),
        address1: address1.trim(),
        offer,
        buyerTax: promo ? Math.ceil(offer.revenue / 10) : 0,
      }));
    if (!valid) return reject(coupon ? 'coupon_unavailable' : 'offer_hold');
    const amounts = {
      shipping_cents: offer.shipping,
      discount_cents: offer.discount,
      subtotal_cents: offer.subtotal,
      due_cents: offer.revenue,
      currency: 'usd',
      ruleset: RULE,
    };
    if (!checkout) return reply(amounts);
    if (
      payload.expected_cents !== offer.revenue ||
      payload.expected_discount !== offer.discount ||
      payload.expected_shipping !== offer.shipping
    )
      return reject('requote');
    page = await startPage(env.ORDER_EVENTS, buyer, pages.ends);
    if (!page) return reject('session_open');
    code = page;
    for (const old of pages.replaceable) {
      const now = await replacePage(env.ORDER_EVENTS, old, key, request);
      if (now === 'paid') return alreadyPaid(old);
      if (now === 'open') return failed('session_open', 409);
      closed.push(old.claim);
    }
    // Never attach an existing customer's payment methods based on an unverified email.
    const customer = await stripeCall(
      key,
      request,
      'customers',
      customerForm(email, destination, payload.destination),
      'sd-email-' + page,
    );
    if (!/^cus_[a-zA-Z0-9]+$/.test(customer.id) || emailOf(customer.email) !== email)
      throw Error('Customer mismatch');
    if (!(await openPage(env.ORDER_EVENTS, buyer, page))) return failed('session_open', 409);
    if (state === 'pending') {
      // Only the page seen at the start may be closed, never one opened since.
      const old = hold.claim;
      hold = await buyerState(env, buyer, key, request, { replace: old });
      if (hold.state === 'paid' && owns(hold)) return alreadyPaid(hold);
      // Another tab replaced it first, or the old page could not be closed.
      if (hold.state) return failed('session_open', 409);
      if (!closed.includes(old)) closed.push(old);
      state = undefined;
    }
    const claim = state === 'paid' ? null : await reserve(env.ORDER_EVENTS, buyer, page);
    if (state !== 'paid' && !claim) return failed('session_open', 409);
    const ref = crypto.randomUUID();
    const form = checkoutForm(items, destination, offer, {
      ref,
      live,
      customer: customer.id,
      claim,
      couponId,
      now: Math.floor(Date.now() / 1000),
    });
    // From here Stripe may hold a payable page, so the record stays unless Stripe clearly refused.
    page = undefined;
    try {
      session = await stripeCall(
        key,
        request,
        'checkout/sessions',
        form,
        'sd-checkout-' + code,
      );
    } catch (error) {
      if (error.rejected) page = code;
      throw error;
    }
    if (!new RegExp('^cs_' + (live ? 'live' : 'test') + '_[a-zA-Z0-9_-]+$').test(session.id))
      throw Error('Session mismatch');
    await bindPage(env.ORDER_EVENTS, code, session.id, Boolean(claim));
    const url = new URL(session.url);
    if (
      url.origin !== 'https://checkout.stripe.com' ||
      url.username ||
      url.password ||
      session.status !== 'open' ||
      session.currency !== 'usd' ||
      session.automatic_tax?.enabled !== true ||
      session.allow_promotion_codes === true ||
      session.metadata?.sd_rule !== RULE ||
      (session.metadata.sd_claim || null) !== (claim || null) ||
      (session.discounts?.length || 0) !== Number(!!coupon) ||
      (coupon && session.discounts[0].coupon !== couponId) ||
      session.customer !== customer.id ||
      session.amount_subtotal !== offer.subtotal ||
      session.total_details?.amount_discount !== offer.discount ||
      session.shipping_options?.length !== 1 ||
      session.shipping_options[0].shipping_amount !== offer.shipping
    )
      throw Error('Session quote mismatch');
    // Every older code now leads to this page. `replaced` is for shop pages loaded before `closed` existed.
    const dropped = [...new Set([...closed, ...pages.known])];
    return reply({ url: url.href, resume: code, replaced: dropped[0] ?? null, closed: dropped, ref, ...amounts });
  } catch {
    // Stripe opened a page the buyer will never see. Close it so they can try again now.
    if (session?.id && !page) {
      const state = await sessionState(key, request, session.id, true).catch(() => 'open');
      if (state === 'closed') page = code;
    }
    return failed('offers_unavailable', 503);
  } finally {
    if (page) await abandonPage(env.ORDER_EVENTS, page).catch(() => {});
  }
}
