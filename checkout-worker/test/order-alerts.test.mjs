import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { deriveExternalId } from '../src/fulfillment.mjs';
import { ALERT_CRON, orderStatus, sendOrderAlerts } from '../src/order-alerts.mjs';

const migrations = new URL('../migrations/', import.meta.url);
const read = (file) => readFileSync(new URL(file, migrations), 'utf8');
const ORDER = 'cs_live_alertorder1';

function database({ before = () => {} } = {}) {
  const raw = new DatabaseSync(':memory:');
  for (const file of readdirSync(migrations).sort()) {
    if (file.startsWith('0007')) before(raw);
    raw.exec(read(file));
  }
  const prepare = (sql, args = []) => ({
    bind: (...next) => prepare(sql, next),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => ({ success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }),
  });
  return { raw, prepare: (sql) => prepare(sql) };
}
// Old enough for the schedule unless a test says otherwise.
const log = (raw, outcome, reason = null, id = ORDER, age = '-3 minutes') =>
  raw.prepare(
    "INSERT INTO order_events (session_id, event_id, outcome, reason, created_at) VALUES (?, 'evt_1', ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?))",
  ).run(id, outcome, reason, age);

const stripeSession = () =>
  Response.json({
    livemode: true,
    amount_total: 3655,
    metadata: { item_0: 'tee-m:2', item_1: 'sticker-3:1' },
    customer_details: { email: 'buyer@example.com', name: 'Private Buyer' },
    collected_information: { shipping_details: { address: { line1: '100 Central Ave' } } },
  });

function setup(options) {
  const db = database(options);
  const mail = [];
  const api = { stripe: stripeSession, printful: 'draft', resend: () => Response.json({ id: 'm1' }) };
  const request = async (url, init) => {
    if (url.startsWith('https://api.stripe.com/')) return api.stripe();
    if (url.startsWith('https://api.printful.com/orders/@')) {
      if (api.printful === 'down') throw Error('down');
      if (api.printful === 'none') return new Response('', { status: 404 });
      return Response.json({ result: { external_id: url.split('@')[1], status: api.printful } });
    }
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init.headers.Authorization, 'Bearer re_fixture');
    const res = api.resend();
    if (res.ok) mail.push({ ...JSON.parse(init.body), key: init.headers['Idempotency-Key'] });
    return res;
  };
  const env = {
    ORDER_EVENTS: db,
    STRIPE_LIVE_SECRET_KEY: 'sk_live_fixture',
    OPS_ORIGIN: 'https://desk.example',
    RESEND_API_KEY: 're_fixture',
    ALERT_EMAIL_TO: 'owner@example.com',
  };
  return { raw: db.raw, env, mail, api, request, run: () => sendOrderAlerts(env, request) };
}

test('emails the owner once per order, without customer details', async () => {
  const { raw, mail, run } = setup();
  log(raw, 'received');
  log(raw, 'draft');
  log(raw, 'review_required', 'tanda_manual_review');
  assert.equal(await run(), 1);
  log(raw, 'received');
  assert.equal(await run(), 0);
  assert.equal(mail.length, 1);
  assert.deepEqual(mail[0].to, ['owner@example.com']);
  assert.match(mail[0].key, /^new-order\/sd-[0-9a-f]{28}$/);
  assert.equal(mail[0].subject, 'New order $36.55: needs your approval');
  assert.match(mail[0].text, /- 2 x Sacred Heart T-Shirt — M\n- 1 x Sacred Heart Die-Cut Sticker/);
  assert.match(mail[0].text, /https:\/\/desk\.example\//);
  assert.doesNotMatch(JSON.stringify(mail), /buyer@|Private Buyer|Central Ave|cs_live_/);
});

test('simultaneous runs send one alert', async () => {
  const { raw, mail, run } = setup();
  log(raw, 'received');
  await Promise.all([run(), run(), run()]);
  assert.equal(mail.length, 1);
});

test('a failed alert is retried later, waiting longer each time', async () => {
  const { raw, mail, api, run } = setup();
  const working = api.resend;
  api.resend = () => Response.json({ name: 'rate_limit_exceeded', message: 'no owner@example.com' }, { status: 429 });
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(line);
  const wait = () => raw.prepare('SELECT next_try - unixepoch() w FROM sd_order_alerts').get().w;
  const elapse = () => raw.exec('UPDATE sd_order_alerts SET next_try = unixepoch()');
  try {
    log(raw, 'received');
    assert.equal(await run(), 0);
    assert.ok(wait() > 290 && wait() <= 300);
    assert.equal(await run(), 0);
    assert.equal(errors.length, 1, 'no second try while waiting');
    elapse();
    await run();
    assert.ok(wait() > 590 && wait() <= 600);
  } finally {
    console.error = original;
  }
  assert.match(errors[0], /rate_limit_exceeded/);
  assert.doesNotMatch(errors.join(), /owner@/);
  api.resend = working;
  elapse();
  assert.equal(await run(), 1);
  assert.equal(mail.length, 1);
});

test('an alert Resend already sent under other wording is not retried', async () => {
  const { raw, api, run } = setup();
  api.resend = () => Response.json({ name: 'invalid_idempotent_request' }, { status: 409 });
  log(raw, 'received');
  assert.equal(await run(), 1);
  assert.equal(await run(), 0);
});

test('still alerts when Stripe cannot be reached', async () => {
  const { raw, mail, api, run } = setup();
  api.stripe = () => { throw Error('down'); };
  log(raw, 'received');
  log(raw, 'draft');
  await run();
  assert.equal(mail[0].subject, 'New order: needs your approval');
  assert.match(mail[0].text, /open the order desk/);
});

test('the schedule leaves an order alone while its webhook may still be running', async () => {
  const { raw, run } = setup();
  log(raw, 'received', null, ORDER, '-0 seconds');
  assert.equal(await run(), 0);
  log(raw, 'received', null, 'cs_live_olderorder');
  assert.equal(await run(), 1);
});

test('turning alerts on stays quiet about earlier orders', async () => {
  const { raw, mail, run } = setup({ before: (r) => log(r, 'received') });
  assert.equal(await run(), 0);
  log(raw, 'received', null, 'cs_live_ancientorder', '-8 days');
  assert.equal(await run(), 0);
  log(raw, 'received', null, 'cs_live_neworder1');
  assert.equal(await run(), 1);
  assert.equal(mail.length, 1);
});

test('describes what the order needs', () => {
  const label = (...events) => orderStatus(events.map(([outcome, reason]) => ({ outcome, reason })), { printful: 'draft' }).label;
  assert.equal(label(['received']), 'no draft yet');
  assert.equal(label(['received'], ['draft']), 'needs your approval');
  assert.equal(label(['received'], ['draft'], ['review_required', 'promotion_manual_review']), 'needs your approval');
  assert.equal(label(['received'], ['review_required', 'shipping_undercharged']), 'has a problem');
  assert.equal(label(['received'], ['draft'], ['confirmed', 'pending']), 'already sent to Printful');
  assert.equal(label(['received'], ['draft'], ['refunded'], ['printful_canceled']), 'refunded, disputed or canceled');
  assert.equal(label(['received'], ['draft'], ['confirmed'], ['printful_hold']), 'has a problem');
  assert.equal(label(['received'], ['draft'], ['confirmed'], ['printful_hold'], ['printful_shipped']), 'shipped');
  assert.equal(label(['received'], ['confirmed'], ['printful_shipped'], ['printful_hold']), 'has a problem');
});

test('a late alert includes what Printful has reported since', async () => {
  for (const [outcome, label] of [
    ['printful_canceled', 'refunded, disputed or canceled'],
    ['printful_hold', 'has a problem'],
    ['printful_failed', 'has a problem'],
    ['printful_shipped', 'shipped'],
  ]) {
    const { raw, mail, run } = setup();
    log(raw, 'received');
    log(raw, 'draft');
    log(raw, outcome, null, await deriveExternalId(ORDER));
    await run();
    assert.equal(mail[0].subject, `New order $36.55: ${label}`);
  }
});

test('an order that may already be at Printful is never offered for approval', async () => {
  const { raw, mail, run } = setup();
  log(raw, 'received');
  log(raw, 'draft');
  raw.prepare("INSERT INTO confirmation_claims (session_id, external_id) VALUES (?, 'x')").run(ORDER);
  await run();
  assert.equal(mail[0].subject, 'New order $36.55: check it in Printful');
});

test('approval is only asked for while Printful still has a draft', async () => {
  for (const [printful, label] of [
    ['draft', 'needs your approval'],
    ['pending', 'already sent to Printful'],
    ['fulfilled', 'already sent to Printful'],
    ['onhold', 'has a problem'],
    ['canceled', 'refunded, disputed or canceled'],
    ['none', 'check it in Printful'],
    ['down', 'check it in Printful'],
  ]) {
    const { raw, mail, api, run } = setup();
    api.printful = printful;
    log(raw, 'received');
    log(raw, 'draft');
    await run();
    assert.equal(mail[0].subject, `New order $36.55: ${label}`, printful);
  }
});

test('a problem order that reached Printful is not described as unsent', async () => {
  const { raw, mail, api, run } = setup();
  api.printful = 'pending';
  log(raw, 'received');
  log(raw, 'review_required', 'existing_order_non_draft');
  await run();
  assert.equal(mail[0].subject, 'New order $36.55: already sent to Printful');
});

test('a refund that arrives while the email is being prepared is included', async () => {
  const { raw, mail, api, run } = setup();
  log(raw, 'received');
  log(raw, 'draft');
  api.stripe = () => { log(raw, 'refunded'); return stripeSession(); };
  await run();
  assert.equal(mail[0].subject, 'New order $36.55: refunded, disputed or canceled');
});

test('a waiting alert survives hundreds of newer orders', async () => {
  const { raw, mail, run } = setup();
  log(raw, 'received');
  for (let i = 0; i < 600; i++) log(raw, 'received', null, `cs_live_newer${i}`);
  raw.exec("INSERT INTO sd_order_alerts (session_id, sent_at) SELECT DISTINCT session_id, 1 FROM order_events WHERE session_id LIKE '%newer%'");
  assert.equal(await run(), 1);
  assert.equal(mail.length, 1);
});

test('unrecognized item text is not copied into the email', async () => {
  const { raw, mail, api, run } = setup();
  api.stripe = () => Response.json({ livemode: true, metadata: { item_0: 'Jane 100 Main St:1', item_1: 'tee-m:Jane' } });
  log(raw, 'received');
  await run();
  assert.match(mail[0].text, /- Unknown item\n- Unknown item/);
  assert.doesNotMatch(mail[0].text, /Jane/);
});

test('one order that cannot be recorded does not stop the others', async () => {
  const { raw, env, mail, run } = setup();
  log(raw, 'received');
  log(raw, 'received', null, 'cs_live_secondorder');
  const { prepare } = env.ORDER_EVENTS;
  let failed = false;
  env.ORDER_EVENTS.prepare = (sql) => {
    if (sql.startsWith('UPDATE sd_order_alerts') && !failed) {
      failed = true;
      throw Error('database unavailable');
    }
    return prepare(sql);
  };
  const errors = [];
  const original = console.error;
  console.error = (line) => errors.push(line);
  try {
    assert.equal(await run(), 1);
  } finally {
    console.error = original;
  }
  assert.equal(mail.length, 2);
  assert.match(errors.join(), /order_alert_unrecorded/);
});

test('the alert schedule matches the live configuration', async () => {
  const config = readFileSync(new URL('../wrangler.live.jsonc', import.meta.url), 'utf8');
  assert.ok(config.includes(`"${ALERT_CRON}"`));
});
