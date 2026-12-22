import { createHmac } from 'node:crypto';
import { withTimeout } from './shipping.mjs';
export function emailOf(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().normalize('NFC').toLowerCase();
  return email.length <= 254 && /^[^\s@\u0000-\u001f]+@[^\s@\u0000-\u001f]+\.[^\s@\u0000-\u001f]+$/u.test(email)
    ? email
    : '';
}
export function identity(email, key) {
  if (!emailOf(email) || typeof key !== 'string' || key.length < 32) throw Error('Identity unavailable');
  return createHmac('sha256', key)
    .update('sd-first:' + emailOf(email))
    .digest('hex');
}
export async function stripeCall(key, request, path, body, idempotency) {
  const headers = { 'Stripe-Version': '2026-09-30.endive', Authorization: 'Bearer ' + key };
  if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  if (idempotency) headers['Idempotency-Key'] = idempotency;
  const res = await request(
    'https://api.stripe.com/v1/' + path,
    withTimeout({
      method: body ? 'POST' : 'GET',
      redirect: 'manual',
      headers,
      ...(body ? { body: new URLSearchParams(body).toString() } : {}),
    }),
  );
  if (!res.ok) {
    const err = Error('Stripe request unavailable');
    // Only a definitive rejection, never a timeout, permits another reservation.
    err.rejected = [400, 401, 403, 404, 422].includes(res.status);
    throw err;
  }
  const obj = await res.json();
  if (obj.livemode !== /^(sk|rk)_live_/.test(key)) throw Error('Stripe mode mismatch');
  return obj;
}
const find = (db, buyer) => db.prepare('SELECT * FROM sd_first_orders WHERE buyer=?').bind(buyer).first();
export async function release(db, claim) {
  await db.prepare("DELETE FROM sd_first_orders WHERE claim=? AND state='pending'").bind(claim).run();
}
// Stripe sessions last 35 minutes. After an hour, one whose creation never returned a URL cannot be paid.
const UNBOUND_HOLD_SECONDS = 3600;
const current = (row) => ({ state: row?.state, claim: row?.claim });
// Returns the buyer's state and the claim it belongs to. Pass `replace` with a claim to close that
// claim's unpaid payment page. A reservation made since then is never touched.
export async function buyerState(env, buyer, key, request, { replace } = {}) {
  const db = env.ORDER_EVENTS;
  const row = await find(db, buyer);
  if (!row || row.state === 'paid') return current(row);
  if (row.session) {
    // A missing webhook or clock drift cannot by itself reopen a paid reservation.
    const path = 'checkout/sessions/' + encodeURIComponent(row.session);
    let session = await stripeCall(key, request, path);
    if (session.id !== row.session) throw Error('Invalid session');
    if (replace && replace === row.claim && session.status === 'open' && session.payment_status === 'unpaid') {
      // The shopper came back to change something. Close the old payment page so only one can be paid.
      try {
        session = await stripeCall(key, request, path + '/expire', {});
      } catch (error) {
        if (!error.rejected) throw error;
        // Stripe refuses if the session was just paid or already expired. Trust its current status.
        session = await stripeCall(key, request, path);
      }
      if (session.id !== row.session) throw Error('Invalid session');
    }
    if (session.status === 'expired' && session.payment_status === 'unpaid') {
      await release(db, row.claim);
      return current(await find(db, buyer));
    }
    if (session.payment_status === 'paid') return { state: 'paid', claim: row.claim };
  } else if (row.created < Math.floor(Date.now() / 1000) - UNBOUND_HOLD_SECONDS) {
    await release(db, row.claim);
    return current(await find(db, buyer));
  }
  return current(row);
}
export async function reserve(db, buyer) {
  const claim = crypto.randomUUID();
  const row = await db
    .prepare(
      "INSERT INTO sd_first_orders(buyer,claim,state,created) VALUES(?,?,'pending',unixepoch()) ON CONFLICT(buyer) DO NOTHING RETURNING claim",
    )
    .bind(buyer, claim)
    .first();
  return row?.claim;
}
export async function bindSession(db, claim, id) {
  const row = await db
    .prepare(
      "UPDATE sd_first_orders SET session=? WHERE claim=? AND state='pending' AND session IS NULL RETURNING claim",
    )
    .bind(id, claim)
    .first();
  if (!row) throw Error('Reservation changed');
}
// A paid order counts once even if subsequent fulfillment goes to review or is refunded.
export async function recordPaidBuyer(env, session) {
  const db = env.ORDER_EVENTS;
  const buyer = identity(session.customer_details?.email, env.SD_IDENTITY_KEY);
  const claim = session.metadata?.sd_claim;
  if (claim) {
    const row = await db
      .prepare(
        "UPDATE sd_first_orders SET state='paid',session=? WHERE buyer=? AND claim=? AND (session IS NULL OR session=?) RETURNING claim",
      )
      .bind(session.id, buyer, claim, session.id)
      .first();
    return Boolean(row);
  }
  if (session.metadata?.sd_coupon) return false;
  await db
    .prepare(
      "INSERT INTO sd_first_orders(buyer,claim,state,session,created) VALUES(?,?,'paid',?,unixepoch()) ON CONFLICT(buyer) DO UPDATE SET state='paid',session=excluded.session,claim=excluded.claim WHERE sd_first_orders.state='pending'",
    )
    .bind(buyer, crypto.randomUUID(), session.id)
    .run();
  return true;
}
