// Tells the owner about each new paid order. Reads the order log after the webhook has finished,
// so an alert that fails can never delay or change an order.
import { catalog } from './catalog.mjs';
import { stripeCall } from './first-orders.mjs';
import { deriveExternalId, SUBMITTED_STATUSES } from './fulfillment.mjs';
import { withTimeout } from './shipping.mjs';

const APPROVAL_REASONS = new Set([
  'tanda_manual_review',
  'sin_tanto_ruido_manual_review',
  'promotion_manual_review',
]);
const BATCH = 10;
// Must match wrangler.live.jsonc. Retries failed alerts and catches orders whose webhook failed midway.
export const ALERT_CRON = '*/10 * * * *';

export const alertsConfigured = (env) =>
  Boolean(env.RESEND_API_KEY && env.ALERT_EMAIL_TO && env.ORDER_EVENTS);

// Orders for the schedule. Skips any logged in the last 2 minutes, whose webhook may still be running.
// Reads only the newest log entries, so the cost stays flat as order history grows.
async function pendingOrders(db) {
  const { results } = await db
    .prepare(
      `SELECT session_id FROM (
         SELECT id, session_id, created_at FROM order_events
         WHERE outcome = 'received' ORDER BY id DESC LIMIT 5000) e
       WHERE NOT EXISTS (SELECT 1 FROM sd_order_alerts a WHERE a.session_id = e.session_id
         AND (a.sent_at IS NOT NULL OR a.next_try > unixepoch()))
       GROUP BY session_id
       HAVING MIN(created_at) > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
         AND MAX(created_at) <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-120 seconds')
       ORDER BY MIN(id) LIMIT ${BATCH}`,
    )
    .all();
  return results.map((row) => row.session_id);
}

const isPaidOrder = (db, sessionId) =>
  db
    .prepare("SELECT 1 AS found FROM order_events WHERE session_id = ?1 AND outcome = 'received' LIMIT 1")
    .bind(sessionId)
    .first();

// Only one run can hold an order. Waits 5 minutes, then doubles up to about 5 hours between tries.
async function claimAlert(db, sessionId) {
  return Boolean(
    await db
      .prepare(
        `INSERT INTO sd_order_alerts (session_id, attempts, next_try) VALUES (?1, 1, unixepoch() + 300)
         ON CONFLICT(session_id) DO UPDATE SET
           next_try = unixepoch() + (300 << MIN(attempts, 6)), attempts = attempts + 1
         WHERE sent_at IS NULL AND next_try <= unixepoch()
         RETURNING session_id`,
      )
      .bind(sessionId)
      .first(),
  );
}

// Printful's current status for the order, 'none' if it has no such order, or 'unknown'.
async function printfulStatus(key, env, request) {
  try {
    const res = await request(`https://api.printful.com/orders/@${key}`, withTimeout({
      headers: { Authorization: `Bearer ${env.PRINTFUL_API_KEY}`, 'X-PF-Store-Id': '19178238' },
    }));
    if (res.status === 404) return 'none';
    const order = res.ok ? (await res.json()).result : null;
    return order?.external_id === key && typeof order.status === 'string' ? order.status : 'unknown';
  } catch {
    return 'unknown';
  }
}

// `claimed` means sending the order to Printful was started, whatever the log says happened next.
export function orderStatus(events, { claimed = false, printful = 'unknown' } = {}) {
  const has = (...outcomes) => events.some((event) => outcomes.includes(event.outcome));
  const latest = (...outcomes) => events.filter((event) => outcomes.includes(event.outcome)).at(-1);
  if (has('refunded', 'disputed', 'printful_canceled') || printful === 'canceled')
    return { label: 'refunded, disputed or canceled', detail: 'It was refunded, disputed or canceled after payment. Do not approve it before checking.' };
  // An order can ship in parts, so only the newest update counts.
  const update = latest('printful_shipped', 'printful_failed', 'printful_hold')?.outcome;
  if (['failed', 'onhold'].includes(printful) || (update && update !== 'printful_shipped'))
    return { label: 'has a problem', detail: 'Printful put it on hold or could not make it. Check it in Printful.' };
  if (update)
    return { label: 'shipped', detail: 'Printful has already shipped at least part of it. There is nothing to approve.' };
  if (has('confirmed') || SUBMITTED_STATUSES.has(printful))
    return { label: 'already sent to Printful', detail: 'It has already been sent to Printful. There is nothing to approve.' };
  if (claimed)
    return { label: 'check it in Printful', detail: 'It may already have been sent to Printful, but the result is unclear. Check it there before approving anything.' };
  const last = latest('draft', 'review_required');
  if (!last)
    return { label: 'no draft yet', detail: 'It is paid, but there is no Printful draft yet. Check it in the order desk.' };
  if (last.outcome === 'draft' || APPROVAL_REASONS.has(last.reason))
    return printful === 'draft'
      ? { label: 'needs your approval', detail: 'The Printful draft is waiting for your approval.' }
      : { label: 'check it in Printful', detail: 'It should be waiting for your approval, but Printful could not confirm that. Check it there first.' };
  return { label: 'has a problem', detail: `Something needs checking before you approve it (${last.reason || 'unknown'}).` };
}

async function orderAlert(sessionId, key, env, request) {
  const db = env.ORDER_EVENTS;
  let total = '';
  let items = ['Items: open the order desk to see them.'];
  try {
    const session = await stripeCall(
      env.STRIPE_LIVE_SECRET_KEY, request, 'checkout/sessions/' + encodeURIComponent(sessionId),
    );
    if (Number.isSafeInteger(session.amount_total)) total = `$${(session.amount_total / 100).toFixed(2)}`;
    const lines = Object.entries(session.metadata ?? {})
      .filter(([key]) => /^item_\d$/.test(key))
      .map(([, value]) => {
        const [id, quantity] = String(value).split(':');
        return Object.hasOwn(catalog, id) && /^[1-5]$/.test(quantity)
          ? `- ${quantity} x ${catalog[id].title}`
          : '- Unknown item';
      });
    if (lines.length) items = lines;
  } catch {
    // Stripe being down is no reason to stay silent about an order.
  }
  // Read last, so a refund or update that arrives during the lookups above is included.
  const printful = await printfulStatus(key, env, request);
  // Printful's own updates are logged under the order key, not the Stripe session.
  const { results: events } = await db
    .prepare('SELECT outcome, reason FROM order_events WHERE session_id IN (?1, ?2) ORDER BY id')
    .bind(sessionId, key)
    .all();
  const claim = await db
    .prepare('SELECT 1 AS found FROM confirmation_claims WHERE session_id = ?1')
    .bind(sessionId)
    .first();
  const status = orderStatus(events, { claimed: Boolean(claim), printful });
  return {
    subject: `New order${total && ` ${total}`}: ${status.label}`,
    text: [
      status.detail,
      '',
      ...items,
      ...(total ? ['', `Total paid: ${total}`] : []),
      '',
      `Order: ${key}`,
      ...(env.OPS_ORIGIN ? [`Order desk: ${env.OPS_ORIGIN}/`] : []),
    ].join('\n'),
  };
}

// Resend lets onboarding@resend.dev write only to the address its account was opened with.
async function sendEmail(env, alert, key, request) {
  const res = await request('https://api.resend.com/emails', withTimeout({
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': 'santo-desmadre-checkout',
      'Idempotency-Key': `new-order/${key}`,
    },
    body: JSON.stringify({
      from: env.ALERT_EMAIL_FROM || 'Santo Desmadre <onboarding@resend.dev>',
      to: [env.ALERT_EMAIL_TO],
      ...alert,
    }),
  }));
  if (res.ok) return;
  const name = (await res.json().catch(() => null))?.name;
  // The key was already used with other wording, so an earlier try did send this alert.
  if (name === 'invalid_idempotent_request') return;
  throw Object.assign(Error('Alert not accepted'), { code: name || `http_${res.status}` });
}

async function alertOrder(sessionId, env, request) {
  const db = env.ORDER_EVENTS;
  let step = 'order_alert_failed';
  try {
    if (!(await claimAlert(db, sessionId))) return false;
    const key = await deriveExternalId(sessionId);
    await sendEmail(env, await orderAlert(sessionId, key, env, request), key, request);
    // If this write fails, the next try repeats the request and Resend drops it as a duplicate.
    step = 'order_alert_unrecorded';
    await db.prepare('UPDATE sd_order_alerts SET sent_at = unixepoch() WHERE session_id = ?1').bind(sessionId).run();
    return true;
  } catch (error) {
    // The code only: provider messages can contain the email address.
    console.error(JSON.stringify({ event: step, session_id: sessionId, code: error?.code ?? 'unknown' }));
    return false;
  }
}

// The schedule's run: every order still waiting for an alert. One failure doesn't stop the rest.
export async function sendOrderAlerts(env, request = fetch) {
  if (!alertsConfigured(env)) return 0;
  let sent = 0;
  for (const sessionId of await pendingOrders(env.ORDER_EVENTS))
    if (await alertOrder(sessionId, env, request)) sent++;
  return sent;
}

// Pass a copy of the webhook request. Runs after the response is sent, and only for that webhook's own
// order, because another order's webhook may still be running. Failed webhooks are left to the schedule.
export function alertAfterWebhook(copy, response, env, ctx, request = fetch) {
  if (!response.ok || !alertsConfigured(env)) return;
  ctx.waitUntil(
    (async () => {
      // A successful response means the signature was verified.
      const sessionId = (await copy.json()).data?.object?.id;
      if (!/^cs_live_[A-Za-z0-9_-]{8,128}$/.test(sessionId || '')) return;
      if (await isPaidOrder(env.ORDER_EVENTS, sessionId)) await alertOrder(sessionId, env, request);
    })().catch(() => {
      console.error(JSON.stringify({ event: 'order_alerts_unavailable' }));
    }),
  );
}
