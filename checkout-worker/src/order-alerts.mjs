// Tells the owner about each new paid order. Reads the order log after the webhook has finished,
// so an alert that fails can never delay or change an order.
import { catalog } from './catalog.mjs';
import { stripeCall } from './first-orders.mjs';
import { deriveExternalId } from './fulfillment.mjs';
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

// `settledFor` skips orders logged in the last N seconds, whose webhook may still be running.
async function pendingOrders(db, settledFor) {
  const { results } = await db
    .prepare(
      `SELECT session_id FROM order_events e
       WHERE outcome = 'received'
         AND NOT EXISTS (SELECT 1 FROM sd_order_alerts a WHERE a.session_id = e.session_id
           AND (a.sent_at IS NOT NULL OR a.next_try > unixepoch()))
       GROUP BY session_id
       HAVING MIN(created_at) > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
         AND MAX(created_at) <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?1)
       ORDER BY MIN(id) LIMIT ${BATCH}`,
    )
    .bind(`-${settledFor} seconds`)
    .all();
  return results.map((row) => row.session_id);
}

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

export function orderStatus(events) {
  const has = (outcome) => events.some((event) => event.outcome === outcome);
  if (has('refunded') || has('disputed') || has('printful_canceled'))
    return { label: 'refunded, disputed or canceled', detail: 'It was refunded, disputed or canceled after payment. Do not approve it before checking.' };
  if (has('confirmed'))
    return { label: 'confirmed', detail: 'It was sent to Printful automatically. There is nothing to approve.' };
  const last = events.filter((event) => ['draft', 'review_required'].includes(event.outcome)).at(-1);
  if (!last)
    return { label: 'no draft yet', detail: 'It is paid, but there is no Printful draft yet. Check it in the order desk.' };
  if (last.outcome === 'draft' || APPROVAL_REASONS.has(last.reason))
    return { label: 'needs your approval', detail: 'The Printful draft is waiting for your approval.' };
  return { label: 'has a problem', detail: `Something needs checking before you approve it (${last.reason || 'unknown'}).` };
}

export async function orderAlert(sessionId, env, request) {
  const { results: events } = await env.ORDER_EVENTS
    .prepare('SELECT outcome, reason FROM order_events WHERE session_id = ?1 ORDER BY id')
    .bind(sessionId)
    .all();
  const status = orderStatus(events);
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
        return `- ${quantity} x ${Object.hasOwn(catalog, id) ? catalog[id].title : id}`;
      });
    if (lines.length) items = lines;
  } catch {
    // Stripe being down is no reason to stay silent about an order.
  }
  return {
    subject: `New order${total && ` ${total}`}: ${status.label}`,
    text: [
      status.detail,
      '',
      ...items,
      ...(total ? ['', `Total paid: ${total}`] : []),
      '',
      `Order: ${await deriveExternalId(sessionId)}`,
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

export async function sendOrderAlerts(env, { settledFor = 0, request = fetch } = {}) {
  if (!alertsConfigured(env)) return 0;
  const db = env.ORDER_EVENTS;
  let sent = 0;
  for (const sessionId of await pendingOrders(db, settledFor)) {
    if (!(await claimAlert(db, sessionId))) continue;
    try {
      const key = await deriveExternalId(sessionId);
      await sendEmail(env, await orderAlert(sessionId, env, request), key, request);
    } catch (error) {
      // The code only: provider messages can contain the email address.
      console.error(JSON.stringify({ event: 'order_alert_failed', session_id: sessionId, code: error?.code ?? 'unknown' }));
      continue;
    }
    await db.prepare('UPDATE sd_order_alerts SET sent_at = unixepoch() WHERE session_id = ?1').bind(sessionId).run();
    sent++;
  }
  return sent;
}

// Runs after the response is sent. A webhook that failed is left to the schedule.
export function alertAfterWebhook(path, response, env, ctx, request = fetch) {
  if (path !== '/api/stripe-webhook' || !response.ok || !alertsConfigured(env)) return;
  ctx.waitUntil(
    sendOrderAlerts(env, { request }).catch(() => {
      console.error(JSON.stringify({ event: 'order_alerts_unavailable' }));
    }),
  );
}
