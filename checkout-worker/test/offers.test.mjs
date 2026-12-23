import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleLive } from '../src/live.mjs';
import { catalog, catalogSnapshot } from '../src/catalog.mjs';

function createTestD1() {
  const db = new DatabaseSync(':memory:');
  for (const file of [
    '../migrations/0001_order_events.sql',
    '../migrations/0002_confirmation_claims.sql',
    '../migrations/0003_live_fulfillment_and_rate_limits.sql',
    '../migrations/0005_first_orders.sql',
    '../migrations/0006_payment_pages.sql',
  ]) {
    db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'));
  }
  return {
    raw: db,
    async batch(statements) {
      db.exec('BEGIN');
      try {
        // Runs without yielding, so like D1 no other request can slip in between.
        const results = statements.map((statement) => statement.now());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    prepare(sql) {
      return {
        bind(...args) {
          return {
            now() {
              return { results: db.prepare(sql).all(...args) };
            },
            async run() {
              const res = db.prepare(sql).run(...args);
              return { success: true, meta: { changes: Number(res.changes) } };
            },
            async first() {
              return db.prepare(sql).get(...args) ?? null;
            },
            async all() {
              return { results: db.prepare(sql).all(...args) };
            },
          };
        },
        async all() {
          return { results: db.prepare(sql).all() };
        },
      };
    },
  };
}

const sign = (raw, secret, stamp = Math.floor(Date.now() / 1000)) => {
  const sig = createHmac('sha256', secret).update(`${stamp}.${raw}`).digest('hex');
  return `t=${stamp},v1=${sig}`;
};

const liveSession = (id = 'cs_live_order123456') => ({
  id,
  livemode: true,
  status: 'complete',
  payment_status: 'paid',
  currency: 'usd',
  amount_subtotal: 2900,
  amount_total: 3655,
  automatic_tax: { enabled: true, status: 'complete' },
  payment_intent: {
    id: 'pi_live_12345',
    status: 'succeeded',
    latest_charge: {
      paid: true,
      captured: true,
      disputed: false,
      amount_refunded: 0,
      amount: 3655,
      amount_captured: 3655,
      currency: 'usd',
    },
  },
  total_details: { amount_shipping: 495, amount_tax: 260, amount_discount: 0 },
  metadata: {
    item_0: 'tee-m:1',
    catalog_snapshot_0: '2900:4017:5687061277',
    quoted_state: 'AZ',
    quoted_zip: '85001',
    quoted_shipping_cents: '495',
    shipping_method: 'STANDARD',
  },
  collected_information: {
    shipping_details: {
      name: 'Live Test Buyer',
      address: { line1: '1 Example Road', city: 'Phoenix', state: 'AZ', postal_code: '85001', country: 'US' },
    },
  },
  customer_details: { email: 'buyer@example.invalid' },
});

const baseEnv = (db) => ({
  STRIPE_LIVE_SECRET_KEY: 'sk_live_mock_' + randomUUID(),
  STRIPE_LIVE_WEBHOOK_SECRET: randomUUID(),
  PRINTFUL_API_KEY: randomUUID(),
  PRINTFUL_WEBHOOK_SECRET: randomUUID(),
  ADMIN_API_TOKEN: randomUUID(),
  LIVE_AUTOMATIC_FULFILLMENT: 'true',
  ORDER_EVENTS: db,
});

const nuevo = Object.entries(catalog).filter(([, v]) => v.ruido);
const artOf = (p) => ({
  id: p.sync,
  sync_variant_id: p.sync,
  variant_id: p.variant,
  external_id: p.reference,
  currency: 'USD',
  retail_price: (p.cents / 100).toFixed(2),
  synced: true,
  availability_status: 'active',
  files: p.panels.map(([type, id]) => ({ type, id, status: 'ok' })),
  options: p.threads.map(([id, value]) => ({ id, value: Array.isArray(value) ? [...value] : value })),
});
const [id] = nuevo.find(([k, item]) => k.startsWith('str-01-') && item.title.endsWith('— S'));
const destination = { state: 'AZ', zip: '85003', city: 'Phoenix', address1: '2 Example Road' };
const items = [{ id, quantity: 2 }];
const requestCart = (payload, path = '/api/checkout') =>
  new Request('https://live.example' + path, {
    method: 'POST',
    headers: {
      origin: 'https://santodesmother.com',
      'content-type': 'application/json',
      'CF-Connecting-IP': '203.0.113.10',
    },
    body: JSON.stringify({ items, destination, ...payload }),
  });
import { handle } from '../src/index.mjs';
import { totals, clearsFloor, promotionFloorBps, RULE } from '../src/offer-policy.mjs';
import { identity } from '../src/first-orders.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const email = 'shopper@example.invalid';
const couponId = 'sd_primera10_v1_test';
const basket = { items, destination, email, coupon: ' primera10 ', ruleset: RULE };
const expected = { expected_shipping: 0, expected_discount: 680, expected_cents: 6120 };
function rig(live = false) {
  const db = createTestD1();
  const env = {
    ...baseEnv(db),
    SD_RUIDO_RELEASE: 'enabled',
    SD_OFFERS: RULE,
    SD_HISTORY_READY: 'yes',
    SD_IDENTITY_KEY: 'x'.repeat(36),
    SD_COUPON_ID: couponId,
    STRIPE_TEST_SECRET_KEY: 'sk_test_mock_' + randomUUID(),
    STRIPE_TEST_WEBHOOK_SECRET: randomUUID(),
  };
  const log = { draft: undefined, calls: [], drafts: 0, status: 200, total: 4702 };
  const send = async (url, opt) => {
    if (typeof opt.body === 'string' && url.startsWith('https://api.stripe.com/'))
      opt = { ...opt, body: new URLSearchParams(opt.body) };
    log.calls.push(url);
    if (url.endsWith('/coupons/' + couponId))
      return Response.json({
        id: couponId,
        valid: true,
        duration: 'once',
        percent_off: 10,
        livemode: live,
        ...log.coupon,
      });
    if (url.endsWith('/customers')) log.customer = opt.body;
    if (url.endsWith('/customers'))
      return Response.json({ id: 'cus_QA', livemode: live, email: opt.body.get('email') });
    if (url.endsWith('/checkout/sessions')) {
      if (log.status !== 200) return new Response('', { status: log.status });
      const b = (log.form = opt.body);
      let amount = 0;
      for (let i = 0; b.has(`line_items[${i}][quantity]`); i++) {
        amount += Number(b.get(`line_items[${i}][price_data][unit_amount]`)) * Number(b.get(`line_items[${i}][quantity]`));
      }
      const shipping = Number(b.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'));
      const code = b.get('discounts[0][coupon]');
      const discount = code ? Math.round(amount / 10) : 0;
      const sid = 'cs_' + (live ? 'live' : 'test') + '_' + (log.sid ?? 'sample12345' + (log.opened ? '_' + log.opened : ''));
      log.opened = (log.opened || 0) + 1;
      const metadata = Object.fromEntries(
        [...b.entries()].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]),
      );
      log.session = {
        id: sid,
        livemode: live,
        status: 'open',
        payment_status: 'unpaid',
        customer: 'cus_QA',
        currency: 'usd',
        url: 'https://checkout.stripe.com/g/pay/' + sid,
        automatic_tax: { enabled: true },
        amount_subtotal: amount,
        total_details: { amount_discount: discount, amount_shipping: shipping, amount_tax: 0 },
        shipping_options: [{ shipping_amount: shipping }],
        discounts: code ? [{ coupon: code, promotion_code: null }] : [],
        metadata,
        ...log.override,
      };
      return Response.json(log.session);
    }
    if (url.endsWith('/expire')) {
      log.expired = (log.expired || 0) + 1;
      if (log.expireStatus) return new Response('', { status: log.expireStatus });
      if (log.session.status !== 'open') return new Response('', { status: 400 });
      log.session = { ...log.session, status: 'expired' };
      return Response.json(log.session);
    }
    if (url.includes('/checkout/sessions/')) return Response.json(log.session);
    if (url.endsWith('/shipping/rates')) {
      const body = JSON.parse(opt.body);
      return Response.json({
        result: [{ id: 'STANDARD', rate: log.rate ?? (body.items[0].quantity === 2 ? '7.15' : '4.95'), currency: 'USD' }],
      });
    }
    if (url.includes('/store/products/')) {
      const productId = Number(url.split('/').at(-1));
      const variants = nuevo.filter(([, v]) => v.productId === productId).map(([, v]) => artOf(v));
      return Response.json({ code: 200, result: { sync_product: { id: productId }, sync_variants: variants } });
    }
    if (url.endsWith('/orders/estimate-costs')) {
      log.recipient = JSON.parse(opt.body).recipient;
      const costs = {
        currency: 'USD',
        subtotal: '36.18',
        shipping: '7.55',
        tax: '3.29',
        total: (log.total / 100).toFixed(2),
        ...log.costs,
      };
      return Response.json({ code: 200, result: { costs } });
    }
    if (url.includes('/orders/@'))
      return log.draft ? Response.json({ result: log.draft }) : new Response(null, { status: 404 });
    if (url.endsWith('/orders?confirm=false')) {
      log.drafts++;
      const order = JSON.parse(opt.body);
      const items = order.items.map(line => ({
        ...artOf(nuevo.find(([, v]) => v.sync === line.sync_variant_id)[1]),
        quantity: line.quantity,
      }));
      log.draft = { ...order, items, status: 'draft', id: 4567 };
      return Response.json({ result: log.draft });
    }
    throw Error('Unexpected request ' + url);
  };
  const run = async (checkout, opts = {}) => {
    const req = requestCart(
      { ...basket, ...(checkout ? expected : {}), ...opts },
      '/api/' + (live ? '' : 'test-') + (checkout ? 'checkout' : 'shipping'),
    );
    const res = await (live ? handleLive : handle)(req, env, send);
    return { status: res.status, ...(await res.json()) };
  };
  const paid = (tax = 557) => {
    const s = log.session;
    const total = s.amount_subtotal + s.total_details.amount_shipping - s.total_details.amount_discount + tax;
    const details = liveSession(s.id);
    Object.assign(details.payment_intent.latest_charge, { amount: total, amount_captured: total });
    log.session = {
      ...s,
      customer_details: { email },
      payment_intent: details.payment_intent,
      status: 'complete',
      payment_status: 'paid',
      amount_total: total,
      total_details: { ...s.total_details, amount_tax: tax },
      automatic_tax: details.automatic_tax,
      collected_information: {
        shipping_details: {
          name: 'QA',
          address: {
            line1: destination.address1,
            city: 'Phoenix',
            state: 'AZ',
            country: 'US',
            postal_code: '85003',
          },
        },
      },
    };
    return log.session;
  };
  const webhook = async (event, invalid = false) => {
    const body = JSON.stringify(
      event ?? {
        id: 'evt_fixture',
        type: 'checkout.session.completed',
        livemode: live,
        data: { object: { id: log.session.id } },
      },
    );
    const sig = sign(
      body,
      invalid ? 'wrong' : live ? env.STRIPE_LIVE_WEBHOOK_SECRET : env.STRIPE_TEST_WEBHOOK_SECRET,
    );
    const req = new Request('https://qa.example/api/' + (live ? '' : 'test-') + 'stripe-webhook', {
      method: 'POST',
      headers: { 'Stripe-Signature': sig },
      body,
    });
    const res = await (live ? handleLive : handle)(req, env, send);
    return { status: res.status, ...(await res.json()) };
  };
  return { env, db, log, run, paid, webhook, send };
}
test('pre-discount shipping threshold, tax excluded, percentage and exact floor', () => {
  assert.equal(totals([{ id: 'tee-m', quantity: 2 }], 495, false).shipping, 495);
  const jersey = nuevo.find(([, v]) => v.cents === 6500)[0];
  assert.deepEqual(totals([{ id: jersey, quantity: 1 }], 469, true), {
    subtotal: 6500,
    standard: 469,
    discount: 650,
    shipping: 0,
    free: true,
    revenue: 5850,
  });
  assert.equal(clearsFloor(10000, 8025, 0), true);
  assert.equal(clearsFloor(10000, 8026, 0), false);
  assert.equal(clearsFloor(10000, 8025, 500), false);
  assert.equal(clearsFloor(10000, 0, 0), false);
});
test('signed sandbox checkout is read-only, replay-safe and consumes first order', async () => {
  const { run, webhook, db, log, paid } = rig();
  const quote = await run(false);
  assert.deepEqual(quote, {
    status: 200,
    shipping_cents: 0,
    discount_cents: 680,
    subtotal_cents: 6800,
    due_cents: 6120,
    currency: 'usd',
    ruleset: RULE,
  });
  assert.equal(log.session, undefined);
  assert.equal((await run(true)).status, 200);
  const b = log.form;
  assert.equal(b.get('discounts[0][coupon]'), couponId);
  assert.equal(b.get('allowed_payment_method_types[0]'), 'card');
  assert.equal(b.get('customer_update[shipping]'), 'auto');
  assert.equal(b.has('allow_promotion_codes'), false);
  assert.equal(b.has('metadata[item_0]'), false);
  assert.equal(b.has('metadata[sandbox_item_0]'), true);
  assert.equal((await webhook()).payment, 'pending');
  assert.equal((await run(false)).error, 'session_open');
  assert.equal(log.session.status, 'open');
  paid();
  assert.equal((await webhook(undefined, true)).status, 400);
  for (let i = 0; i < 2; i++) assert.equal((await webhook()).fulfillment, 'validated');
  assert.equal(log.drafts, 0);
  assert.equal(
    log.calls.some((x) => x.includes('/orders/@') || x.includes('confirm=')),
    false,
  );
  assert.equal((await run(false, { email: ' SHOPPER@EXAMPLE.INVALID ' })).error, 'coupon_unavailable');
  assert.equal((await run(false, { coupon: '' })).due_cents, 6800);
  const entries = db.raw.prepare('SELECT * FROM sd_first_orders').all();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].state, 'paid');
  assert(!JSON.stringify(entries).includes(email));
});
test('a full-price first order consumes the code, below threshold paid shipping remains', async () => {
  const { run, webhook, log, paid } = rig();
  log.costs = { subtotal: '18.09', shipping: '5.35', tax: '1.65', total: '25.09' };
  const single = { items: [{ id, quantity: 1 }] };
  assert.equal((await run(false, single)).due_cents, 3555);
  assert.equal(
    (
      await run(true, {
        ...single,
        coupon: '',
        expected_cents: 3895,
        expected_discount: 0,
        expected_shipping: 495,
      })
    ).status,
    200,
  );
  paid(0);
  assert.equal((await webhook()).fulfillment, 'validated');
  assert.equal((await run(false, single)).error, 'coupon_unavailable');
});
test('live-mode fixtures recheck capture and final address, reconcile one draft without confirmation', async () => {
  const { run, webhook, log, paid } = rig(true);
  assert.equal((await run(true)).status, 200);
  const s = paid();
  s.collected_information.shipping_details.address.city = 'Tempe';
  assert.equal((await webhook()).code, 'sin_tanto_ruido_manual_review');
  assert.equal(log.recipient.city, 'Tempe');
  assert.equal((await webhook()).status, 202);
  assert.equal(log.drafts, 1);
  assert.equal(
    log.calls.some((u) => u.endsWith('/confirm') || u.includes('confirm=true')),
    false,
  );
});
test('a refunded payment, changed cost or invalid coupon identity cannot create a draft', async () => {
  for (const issue of [
    'refund',
    'cost',
    'discount',
    'buyer',
    'tax',
    'coupon',
    'shipping',
    'total',
    'catalog',
  ]) {
    const { run, webhook, log, paid } = rig(true);
    await run(true);
    const s = paid();
    switch (issue) {
      case 'refund':
        s.payment_intent.latest_charge.amount_refunded = 1;
        break;
      case 'cost':
        log.total = 5000;
        break;
      case 'discount':
        s.total_details.amount_discount--;
        break;
      case 'buyer':
        s.customer_details.email = 'someone@example.invalid';
        break;
      case 'tax':
        s.automatic_tax.status = 'failed';
        break;
      case 'coupon':
        s.discounts[0].coupon = 'other';
        break;
      case 'shipping':
        s.total_details.amount_shipping = 1;
        break;
      case 'total':
        s.amount_total++;
        break;
      case 'catalog':
        s.metadata.catalog_snapshot_0 = 'outdated';
        break;
    }
    assert.equal((await webhook()).fulfillment, 'review_required', issue);
    assert.equal(log.drafts, 0);
  }
});
test('combined floor miss blocks code, requires explicit approval of safe free-shipping total', async () => {
  const { log, run } = rig();
  log.total = 5000;
  assert.equal((await run(true)).error, 'coupon_unavailable');
  assert.equal((await run(true, { coupon: '' })).error, 'requote');
  assert.equal(log.session, undefined);
  assert.equal((await run(false, { coupon: '' })).shipping_cents, 0);
  assert.equal((await run(true, { coupon: '', expected_discount: 0, expected_cents: 6800 })).status, 200);
  const other = rig();
  other.log.total = 6000;
  assert.equal((await other.run(true, { coupon: '' })).error, 'offer_hold');
  assert.equal(other.log.session, undefined);
});
test('reject invalid code, sticker bags, stale quotes, missing history, unsupported destination and client prices', async () => {
  for (const [patch, error] of [
    [{ coupon: 'OTHER' }, 'invalid_coupon'],
    [{ coupon: ['PRIMERA10'] }, 'invalid_coupon'],
    [{ items: [...items, { id: 'sticker-3', quantity: 1 }] }, 'coupon_excluded'],
    [{ ruleset: 'old' }, 'refresh_shop'],
    [{ email: 'bad' }, 'email_required'],
    [{ destination: { ...destination, address1: '' } }, 'address_required'],
    [{ destination: { ...destination, state: 'XX' } }, 'Valid US state and five-digit ZIP required'],
    [{ expected_discount: 0 }, 'requote'],
    [{ expected_shipping: 1 }, 'requote'],
    [{ expected_cents: 1, subtotal: 1 }, 'requote'],
  ]) {
    const { run, log } = rig();
    assert.equal((await run(true, patch)).error, error);
    assert.equal(log.session, undefined);
  }
  for (const k of ['SD_OFFERS', 'SD_HISTORY_READY', 'SD_IDENTITY_KEY', 'SD_COUPON_ID']) {
    const { env, run } = rig();
    delete env[k];
    assert.equal((await run(true)).status, 503);
  }
});
test('only the configured valid one-time 10% coupon is allowed and session mismatch fails closed', async () => {
  for (const coupon of [
    { valid: false },
    { percent_off: 50 },
    { duration: 'forever' },
    { applies_to: { products: ['foo'] } },
    { livemode: true },
  ]) {
    const { log, run } = rig();
    log.coupon = coupon;
    assert.ok((await run(true)).status >= 400);
    assert.equal(log.session, undefined);
  }
  for (const override of [
    { livemode: true },
    { url: 'https://example.invalid/' },
    { amount_subtotal: 1 },
    { discounts: [] },
    { allow_promotion_codes: true },
  ]) {
    const { log, run } = rig();
    log.override = override;
    assert.equal((await run(true)).status, 503);
  }
});
test('concurrent checkouts have one winner, only verified expired unpaid sessions unlock', async () => {
  const { run, log } = rig();
  const res = await Promise.all([run(true), run(true)]);
  assert.deepEqual(res.map((x) => x.status).sort(), [200, 409]);
  log.session.status = 'expired';
  log.session.payment_status = 'paid';
  assert.equal((await run(false)).error, 'coupon_unavailable');
  log.session.payment_status = 'unpaid';
  assert.equal((await run(false)).status, 200);
});
test('definite Stripe failure allows retry, ambiguous creation holds for reconciliation', async () => {
  for (const failure of [400, 500]) {
    const { log, run } = rig();
    log.status = failure;
    assert.equal((await run(true)).status, 503);
    log.status = 200;
    assert.equal((await run(true)).status, failure === 400 ? 200 : 409);
  }
});
test('backfill validates scope, deduplicates and omits buyer details', async () => {
  const { env, db, run } = rig(true);
  const session = liveSession();
  session.customer_details.email = email;
  const input = JSON.stringify(session) + '\n' + JSON.stringify({ ...session, id: session.id + '2' });
  const seed = (mode, count) =>
    execFileSync(
      process.execPath,
      [fileURLToPath(new URL('../scripts/seed-first-orders.mjs', import.meta.url)), mode, count],
      { input, env: { SD_IDENTITY_KEY: env.SD_IDENTITY_KEY }, encoding: 'utf8', stdio: 'pipe' },
    );
  assert.throws(() => seed('test', '2'));
  assert.throws(() => seed('live', '1'));
  const sql = seed('live', '2');
  assert(!sql.includes(email));
  db.raw.exec(sql);
  db.raw.exec(sql);
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM sd_first_orders').get().n, 1);
  assert.equal((await run(false)).error, 'coupon_unavailable');
});
test('exact $65 Phoenix quote accepts free shipping but refuses the stacked code', async () => {
  const { run, log } = rig();
  const jersey = nuevo.find(([, v]) => v.cents === 6500)[0];
  log.total = 4781;
  const input = { items: [{ id: jersey, quantity: 1 }] };
  assert.equal((await run(false, input)).error, 'coupon_unavailable');
  assert.equal((await run(false, { ...input, coupon: '' })).due_cents, 6500);
  assert.equal(
    (await run(true, { ...input, coupon: '', expected_discount: 0, expected_cents: 6500 })).status,
    200,
  );
  assert.equal(log.form.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '0');
});
test('sticker bags can reach free shipping, and the supplier total must still pass', async () => {
  const { run, log } = rig();
  const input = { items: [...items, { id: 'sticker-3', quantity: 1 }], coupon: '' };
  assert.equal((await run(false, input)).shipping_cents, 0);
  log.costs = { shipping: '12.15', subtotal: '49.00', tax: '5.00', total: '66.15' };
  assert.equal((await run(false, input)).error, 'offer_hold');
});
test('new sandbox sessions are never eligible for legacy fulfillment', async () => {
  const { run, log, paid, webhook, env } = rig();
  await run(true);
  paid();
  env.PRINTFUL_DRAFTS_ENABLED = 'true';
  delete env.SD_OFFERS;
  assert.equal((await webhook()).fulfillment, 'validated');
  assert.equal(log.drafts, 0);
});
test('the pre-offer shop cannot be used to skip current checkout validation', async () => {
  for (const live of [true, false]) {
    const { run, log } = rig(live);
    assert.equal((await run(true, { ruleset: undefined, coupon: undefined })).error, 'refresh_shop');
    assert.equal(log.calls.length, 0);
  }
});

test('Stripe form transport works with Workers and never follows a redirect', async () => {
  const { stripeCall } = await import('../src/first-orders.mjs');
  const calls = [];
  const send = async (url, init) => {
    calls.push([url, init]);
    return Response.json({ livemode: false });
  };
  await stripeCall('sk_test_mock_' + randomUUID(), send, 'coupons/test_coupon');
  await stripeCall('sk_test_mock_' + randomUUID(), send, 'customers', { email: 'first+order@example.invalid' }, 'sd-retry-1');
  for (const [, opt] of calls) assert.equal(opt.redirect, 'manual');
  const init = calls[1][1];
  assert.equal(init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(init.headers['Idempotency-Key'], 'sd-retry-1');
  assert.equal(init.body, 'email=first%2Border%40example.invalid');
  await assert.rejects(
    stripeCall('sk_test_mock_' + randomUUID(), async () => new Response(null, { status: 302 }), 'customers'),
  );
});
test('post-payment validation is recorded only after the actual supplier check passes', async () => {
  for (const total of [4702, 5500]) {
    const { run, webhook, db, paid, log } = rig();
    await run(true);
    paid();
    log.total = total;
    const r = await webhook();
    assert.equal(r.status, total === 4702 ? 200 : 202);
    const count = db.raw
      .prepare("SELECT COUNT(*) AS n FROM order_events WHERE reason='sd65_validated'")
      .get().n;
    assert.equal(count, total === 4702 ? 1 : 0);
    assert.equal(log.drafts, 0);
  }
});
test('supplier rate limits stop the quote and do not reserve first-order status or increase the price', async () => {
  const { env, db, log, send } = rig();
  const blocked = async (url, opt) =>
    url.includes('api.printful.com/') ? new Response(null, { status: 429 }) : send(url, opt);
  const req = requestCart({ ...basket, ...expected }, '/api/test-checkout');
  const response = await handle(req, env, blocked);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'offers_unavailable' });
  assert.equal(log.session, undefined);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM sd_first_orders').get().n, 0);
});

test('Radar and Stripe Tax reserves keep a borderline coupon below the cutoff', () => {
  // $61.20 net sales, $5.57 buyer tax, $3.30 total reserved fees.
  assert.equal(clearsFloor(6120, 4872, 557), true);
  assert.equal(clearsFloor(6120, 4873, 557), false);
  assert.equal(clearsFloor(6120, 4702, 557), true);
});

// Per-size Phoenix single-item quotes for the new private run. Avoid any live network calls.
const newTees = nuevo.filter(([, v]) => v.reference.startsWith('sd12-tee-'));
test('SD12, Coquí and Bendita Fiebre, Barras & Recuerdos, all 252 SKUs, label contrast, size ladder and synchronized checkout forms', async () => {
  assert.equal(newTees.length, 84);
  assert.equal(new Set(newTees.map(([, v]) => v.productId)).size, 12);
  assert.equal(new Set(newTees.map(([, v]) => v.panels[0][1])).size, 12);
  const collections = nuevo.filter(([, v]) => /^sd-(cq|bf)0[1-6]-tee-/.test(v.reference));
  assert.equal(collections.length, 84);
  assert.equal(new Set(collections.map(([, v]) => v.productId)).size, 12);
  assert.equal(new Set(collections.map(([, v]) => v.panels[0][1])).size, 12);
  const barras = nuevo.filter(([, v]) => /^sd-br(0[1-9]|1[0-2])-tee-/.test(v.reference));
  assert.equal(barras.length, 84);
  assert.equal(new Set(barras.map(([, v]) => v.productId)).size, 12);
  assert.equal(new Set(barras.map(([, v]) => v.sync)).size, 84);
  const fronts = {br01:1155349443, br02:1155349451, br03:1155349449, br04:1155349468, br05:1155349464, br06:1155349454, br07:1155349473, br08:1155349484, br09:1155349490, br10:1155349478, br11:1155349497, br12:1155349502,
    cq01:1154722963, cq02:1154722965, cq03:1154722957, cq04:1154722976, cq05:1154722980, cq06:1154722972,
    bf01:1154722955, bf02:1154722954, bf03:1154722969, bf04:1154722960, bf05:1154722978, bf06:1154722967};
  for (const [key, item] of [...newTees, ...collections, ...barras]) {
    const [, number, code, size] = item.reference.match(/^(?:sd12-tee-(\d{2})|sd-((?:cq|bf)0[1-6]|br(?:0[1-9]|1[0-2]))-tee)-(s|m|l|xl|2xl|3xl|4xl)$/);
    if (code) assert.equal(item.panels[0][1], fronts[code]);
    const ix = ['s', 'm', 'l', 'xl', '2xl', '3xl', '4xl'].indexOf(size);
    const black = code ? ['cq01','cq03','cq05','bf04','bf05','bf06','br02','br03','br06','br07','br10','br11'].includes(code) : [4, 5, 10, 11].includes(+number);
    const white = [3, 12].includes(+number);
    const variants = black
      ? [15114, 15115, 15116, 15117, 15118, 16326, 17500]
      : white
        ? [15124, 15125, 15126, 15127, 15128, 16335, 17508]
        : [16523, 16524, 16525, 16526, 16527, 16528, 17507];
    assert.equal(item.variant, variants[ix]);
    assert.deepEqual(item.panels[1], ['label_outside', black ? 1150658277 : 1150658274]);
    assert.equal(item.panels[0][0], 'default');
    assert.equal(item.cents, [3400, 3400, 3400, 3400, 3600, 3800, 4100][ix]);
    assert.equal(item.exceptionBps, [0, 0, 0, 0, 0, 2072, 2272][ix]);
    const costs = {
      subtotal: [18.09, 18.09, 18.09, 18.09, 20.09, 22.09, 24.09][ix],
      shipping: 5.35,
      tax: [1.65, 1.65, 1.65, 1.65, 1.83, 2.01, 2.2][ix],
      total: [25.09, 25.09, 25.09, 25.09, 27.27, 29.45, 31.64][ix],
    };
    for (const live of [false, true])
      for (const promo of [false, true]) {
        const { log, run, db, paid, webhook } = rig(live);
        try {
          log.costs = costs;
          const params = { items: [{ id: key, quantity: 1 }], coupon: promo ? 'PRIMERA10' : '' };
          const result = await run(false, params);
          const discount = promo ? item.cents / 10 : 0;
          const expected_cents = item.cents + 495 - discount;
          assert.equal(result.status, 200, key);
          assert.equal(result.due_cents, expected_cents);
          const reply = await run(true, {
            ...params,
            expected_cents,
            expected_shipping: 495,
            expected_discount: discount,
          });
          assert.equal(reply.status, 200, JSON.stringify([key, reply]));
          assert.equal(log.form.get(live ? 'metadata[item_0]' : 'metadata[sandbox_item_0]'), key + ':1');
          assert.equal(log.form.get('line_items[0][price_data][unit_amount]'), String(item.cents));
          assert.equal(log.form.get('metadata[catalog_snapshot_0]'), catalogSnapshot(key));
          assert.equal(log.drafts, 0);
          paid(Math.ceil(expected_cents / 10));
          const after = await webhook();
          if (live) {
            assert.equal(after.code, 'sin_tanto_ruido_manual_review');
            assert.equal(log.drafts, 1);
          } else {
            assert.equal(after.fulfillment, 'validated');
            assert.equal(log.drafts, 0);
          }
          assert.ok(!log.calls.some((url) => url.endsWith('/confirm') || url.includes('confirm=true')));
        } finally {
          db.raw.close();
        }
      }
  }
});
test('SD12 the free shipping threshold applies before PRIMERA10, and a bad quote stays blocked', async () => {
  for (const good of [true, false]) {
    const { db, run, log } = rig();
    try {
      if (!good) log.total = 5400;
      const cart = { items: [{ id: newTees[0][0], quantity: 2 }] };
      const result = await run(false, cart);
      assert.equal(result.status, good ? 200 : 409);
      if (good) {
        assert.equal(result.shipping_cents, 0);
        assert.equal(result.due_cents, 6120);
      }
    } finally {
      db.raw.close();
    }
  }
});

test('a buyer who backs out of payment can check out again, and only the newest session stays payable', async () => {
  const { run, log, db } = rig(true);
  const { resume, status } = await run(true);
  assert.equal(status, 200);
  const first = log.session;
  const again = { resume: [resume], items: [{ id, quantity: 2 }], coupon: '', expected_discount: 0, expected_cents: 6800 };
  // Looking at a new total never closes the payment page that is already open.
  assert.equal((await run(false, again)).status, 200);
  assert.equal(log.expired, undefined);
  // Neither does a checkout that fails validation.
  assert.equal((await run(true, { ...again, expected_cents: 1 })).error, 'requote');
  assert.equal(log.expired, undefined);
  assert.equal((await run(true, again)).status, 200);
  assert.equal(log.expired, 1);
  assert.notEqual(log.session.metadata.sd_claim, first.metadata.sd_claim);
  const rows = db.raw.prepare('SELECT * FROM sd_first_orders').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].claim, log.session.metadata.sd_claim);
});
test('replacing a session never starts a second charge when the first was just paid', async () => {
  const { run, log, paid, send, env } = rig();
  const { resume } = await run(true);
  log.expireStatus = 400;
  // The status check sees an open session, then the payment lands before Stripe can expire it.
  const racing = async (url, opt) => {
    if (url.endsWith('/expire')) paid();
    return send(url, opt);
  };
  const res = await handle(requestCart({ ...basket, ...expected, resume: [resume] }, '/api/test-checkout'), env, racing);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), { error: 'already_paid', resume });
  assert.equal(log.calls.filter((u) => u.endsWith('/checkout/sessions')).length, 1);
});
const created = (log) => log.calls.filter((u) => u.endsWith('/checkout/sessions')).length;
test('a payment that lands after the new quote blocks that checkout, not a later purchase', async () => {
  for (const viaWebhook of [false, true]) {
    const { run, log, paid, webhook } = rig();
    const { resume } = await run(true);
    assert.equal((await run(false, { resume: [resume] })).status, 200);
    paid();
    if (viaWebhook) await webhook();
    const plain = { coupon: '', expected_discount: 0, expected_cents: 6800 };
    assert.equal((await run(true, { ...plain, resume: [resume] })).error, 'already_paid');
    assert.equal(created(log), 1);
    // The shop drops the code after that answer. A deliberate second order then works.
    assert.equal((await run(true, plain)).status, 200);
    assert.equal(created(log), 2);
  }
});
test('knowing an email never closes the open payment page', async () => {
  const { run, log } = rig(true);
  await run(true);
  for (const resume of [undefined, 'guess', 7, [], [null], [undefined], [''], ['guess', crypto.randomUUID()]]) {
    assert.equal((await run(false, { resume })).error, 'session_open');
    assert.equal((await run(true, { resume })).error, 'session_open');
  }
  assert.equal(log.expired, undefined);
  assert.equal(log.session.status, 'open');
  assert.equal(created(log), 1);
});
test('a failed replacement still reports the page it closed', async () => {
  const { run, log } = rig();
  const { resume } = await run(true);
  log.status = 500;
  const res = await run(true, { resume: [resume] });
  assert.equal(log.session.status, 'expired');
  assert.equal(res.status, 503);
  assert.equal(res.error, 'offers_unavailable');
  assert.deepEqual(res.closed, [resume]);
  // Older shop pages forget `replaced` codes, and this one still has a use.
  assert.equal('replaced' in res, false);
  // Nothing is reported closed when Stripe did not confirm it.
  const unclear = rig();
  const open = await unclear.run(true);
  unclear.log.expireStatus = 500;
  assert.equal('closed' in (await unclear.run(true, { resume: [open.resume] })), false);
});
test('a slower retry cannot close the payment page a faster one just opened', async () => {
  const { run, log, send, env } = rig();
  const { resume } = await run(true);
  let fast;
  // The faster retry finishes while the slower one is still waiting for its shipping quote.
  const slowSend = async (url, opt) => {
    if (url.endsWith('/shipping/rates') && !fast) fast = await run(true, { resume: [resume] });
    return send(url, opt);
  };
  const res = await handle(requestCart({ ...basket, ...expected, resume: [resume] }, '/api/test-checkout'), env, slowSend);
  assert.equal(fast.status, 200);
  assert.deepEqual(await res.json(), { error: 'session_open' });
  assert.equal(log.expired, 1);
  assert.equal(log.session.status, 'open');
  assert.equal(created(log), 2);
});
test('an unclear Stripe answer while closing the old session keeps the hold', async () => {
  const { run, log, db } = rig();
  const { resume } = await run(true);
  log.expireStatus = 500;
  assert.equal((await run(true, { resume: [resume] })).status, 503);
  assert.equal(db.raw.prepare("SELECT state FROM sd_first_orders").get().state, 'pending');
  assert.equal(log.calls.filter((u) => u.endsWith('/checkout/sessions')).length, 1);
});
test('a hold left by a failed session creation clears after an hour, not before', async () => {
  const { run, log, db } = rig();
  log.status = 500;
  assert.equal((await run(true)).status, 503);
  log.status = 200;
  assert.equal((await run(true)).error, 'session_open');
  db.raw.exec('UPDATE sd_first_orders SET created=created-3601');
  db.raw.exec('UPDATE sd_payment_pages SET created=created-3601');
  assert.equal((await run(true)).status, 200);
});
test('the delivery address reaches Stripe once, and older shop pages without a name still work', async () => {
  const full = rig();
  const to = { ...destination, name: ' Test Shopper ', address2: 'Unit Test' };
  assert.equal((await full.run(true, { destination: to })).status, 200);
  const sent = Object.fromEntries(full.log.customer);
  assert.deepEqual(sent, {
    email,
    'shipping[name]': 'Test Shopper',
    'shipping[address][line1]': '2 Example Road',
    'shipping[address][line2]': 'Unit Test',
    'shipping[address][city]': 'Phoenix',
    'shipping[address][state]': 'AZ',
    'shipping[address][postal_code]': '85003',
    'shipping[address][country]': 'US',
  });
  const older = rig();
  assert.equal((await older.run(true)).status, 200);
  assert.deepEqual(Object.fromEntries(older.log.customer), { email });
  for (const bad of [{ name: '' }, { name: 'x'.repeat(101) }, { address2: 5 }, { name: 'a\nb' }]) {
    const { run } = rig();
    assert.equal((await run(true, { destination: { ...to, ...bad } })).error, 'address_required');
  }
});
test('the early shipping estimate needs no address, reserves nothing and cannot start checkout', async () => {
  for (const live of [true, false]) {
    const { run, log, db } = rig(live);
    const ask = { estimate: true, email: undefined, coupon: undefined, destination: undefined };
    assert.deepEqual(await run(false, { ...ask, items: [{ id, quantity: 1 }] }), {
      status: 200, estimate: true, shipping_cents: 495, currency: 'usd',
    });
    assert.equal((await run(false, ask)).shipping_cents, 0);
    assert.ok(log.calls.every((u) => u.endsWith('/shipping/rates')));
    assert.ok((await run(true, ask)).status >= 400);
    assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM sd_first_orders').get().n, 0);
  }
});
test('only the six approved pairs use 25%, in either order and with extra lines', () => {
  const cards = JSON.parse(readFileSync(new URL('../../src/data/sinTantoRuido.json', import.meta.url)));
  const pairs = new Set(['17+19', '17+21', '19+54', '17+20', '21+54', '21+24']);
  const families = new Map(cards.flatMap(p => p.variants.map(v => [v.id, p.number])));
  const ids = Object.keys(catalog);
  let count = 0;
  for (const [i, first] of ids.entries()) {
    const a = { id: first, quantity: 2 };
    assert.equal(promotionFloorBps([a]), 1500);
    for (const second of ids.slice(i + 1)) {
      const b = { id: second, quantity: 1 };
      const match = pairs.has([families.get(first), families.get(second)].sort().join('+'));
      const expected = match ? 2500 : 1500;
      assert.equal(promotionFloorBps([a, b]), expected);
      assert.equal(promotionFloorBps([b, a]), expected);
      if (match) {
        count++;
        assert.equal(promotionFloorBps([b, { id: 'tee-m', quantity: 1 }, a]), 2500);
      }
    }
  }
  assert.equal(count, 105);
});

// Synthetic costs. The $66 pair keeps free shipping even when the code brings it to $59.40.
const bundleCart = {
  items: ['21', '24'].map(n => ({
    id: nuevo.find(([k, v]) => k.startsWith('str-' + n + '-') && v.title.endsWith('— M'))[0],
    quantity: 1,
  })),
  expected_cents: 5940, expected_discount: 660, expected_shipping: 0,
};
function bundleCosts(log, cents) {
  log.rate = '9.00';
  log.costs = { subtotal: '25.00', shipping: '9.00', tax: '2.00', total: (cents / 100).toFixed(2) };
}

test('bundle rejects a one-cent miss without locking the buyer or silently raising the price', async () => {
  for (const live of [false, true]) {
    const { db, run, log } = rig(live);
    try {
      bundleCosts(log, 4132);
      assert.equal((await run(false, bundleCart)).due_cents, 5940);
      bundleCosts(log, 4133);
      for (const checkout of [false, true]) {
        const rejected = await run(checkout, { ...bundleCart, marginBps: 1500 });
        assert.equal(rejected.status, 409);
        assert.equal(rejected.error, 'coupon_unavailable');
      }
      const retry = { ...bundleCart, coupon: '' };
      assert.equal((await run(true, retry)).error, 'requote');
      assert.equal(db.raw.prepare('SELECT COUNT(*) AS n FROM sd_first_orders').get().n, 0);
      assert(!log.calls.some(url => url.endsWith('/customers') || url.endsWith('/checkout/sessions')));
      bundleCosts(log, 4595);
      assert.equal((await run(false, retry)).error, 'offer_hold');
      bundleCosts(log, 4594);
      const quote = await run(false, retry);
      assert.equal(quote.shipping_cents, 0);
      assert.equal(quote.due_cents, 6600);
      assert.equal((await run(true, { ...retry, expected_discount: 0, expected_cents: 6600 })).status, 200);
      assert.equal(log.session.amount_subtotal, 6600);
      assert.equal(log.session.total_details.amount_shipping, 0);
      assert.deepEqual(log.session.discounts, []);
    } finally {
      db.raw.close();
    }
  }
});

test('bundle fulfillment rechecks actual tax and cost before creating any draft', async () => {
  for (const live of [false, true]) {
    for (const change of ['none', 'tax', 'cost']) {
      const { db, run, log, paid, webhook } = rig(live);
      try {
        bundleCosts(log, 4132);
        assert.equal((await run(true, bundleCart)).status, 200);
        assert.equal(log.session.total_details.amount_shipping, 0);
        assert.equal(log.session.total_details.amount_discount, 660);
        paid(change === 'tax' ? 700 : 594);
        if (change === 'cost') bundleCosts(log, 4133);
        const result = await webhook();
        if (change !== 'none') {
          assert.equal(result.status, 202);
          assert.equal(result.code, 'ruido_manual_check');
        } else if (live) {
          assert.equal(result.code, 'sin_tanto_ruido_manual_review');
        } else {
          assert.equal(result.fulfillment, 'validated');
        }
        assert.equal(log.drafts, live && change === 'none' ? 1 : 0);
        assert(!log.calls.some(url => url.endsWith('/confirm') || url.includes('confirm=true')));
      } finally {
        db.raw.close();
      }
    }
  }
});

// Keeps every Stripe session separately, as Stripe does, so tests can count the pages that can still be paid.
function shopper(live = false) {
  const base = rig(live);
  const sessions = new Map();
  let n = 0;
  const send = async (url, opt) => {
    const id = url.match(/\/checkout\/sessions\/([^/]+)/)?.[1];
    if (id) base.log.session = sessions.get(id);
    if (url.endsWith('/checkout/sessions')) base.log.sid = 'page' + ++n;
    const res = await base.send(url, opt);
    if (base.log.session && (id || url.endsWith('/checkout/sessions'))) sessions.set(base.log.session.id, base.log.session);
    return res;
  };
  const path = live ? '/api/' : '/api/test-';
  const plain = { ...basket, coupon: '', expected_shipping: 0, expected_discount: 0, expected_cents: 6800 };
  const call = async (step, payload, via = send) => {
    const res = await (live ? handleLive : handle)(requestCart({ ...plain, ...payload }, path + step), base.env, via);
    return { status: res.status, ...(await res.json()) };
  };
  const pay = (id) => sessions.set(id, { ...sessions.get(id), status: 'complete', payment_status: 'paid' });
  const payable = () => [...sessions.values()].filter((s) => s.status === 'open').map((s) => s.id);
  // Makes this email a returning customer.
  const returning = (address = email) =>
    base.db.raw
      .prepare("INSERT INTO sd_first_orders(buyer,claim,state,session,created) VALUES(?,?,'paid',?,1)")
      .run(identity(address, base.env.SD_IDENTITY_KEY), crypto.randomUUID(), 'cs_old_' + address);
  return { ...base, send, sessions, pay, payable, returning,
    checkout: (payload, via) => call('checkout', payload, via), quote: (payload) => call('shipping', payload) };
}
test('a returning customer has one payable page at a time', async () => {
  for (const live of [false, true]) {
    const s = shopper(live);
    s.returning();
    const first = await s.checkout();
    assert.equal(first.status, 200);
    assert.ok(first.resume);
    // Without the private code nothing is closed and no second page opens.
    assert.equal((await s.checkout()).error, 'session_open');
    assert.equal((await s.quote()).error, 'session_open');
    assert.equal(s.payable().length, 1);
    const second = await s.checkout({ resume: [first.resume] });
    assert.equal(second.status, 200);
    assert.equal(second.replaced, first.resume);
    assert.deepEqual(second.closed, [first.resume]);
    assert.equal(s.payable().length, 1);
    // Paying it blocks a repeat of the same checkout, then a deliberate new order works.
    s.pay(s.payable()[0]);
    const again = await s.checkout({ resume: [second.resume] });
    assert.equal(again.error, 'already_paid');
    assert.equal(again.resume, second.resume);
    assert.equal((await s.checkout()).status, 200);
  }
});
test('a returning customer never gets first-order metadata or loses the paid record', async () => {
  const s = shopper();
  s.returning();
  await s.checkout();
  assert.equal(s.log.form.get('metadata[sd_claim]'), null);
  assert.equal(s.db.raw.prepare('SELECT state FROM sd_first_orders').get().state, 'paid');
});
test('one browser has one payable page across two emails', async () => {
  const s = shopper();
  const a = await s.checkout();
  const b = await s.checkout({ email: 'second@example.invalid', resume: [a.resume] });
  assert.equal(b.status, 200);
  assert.deepEqual(b.closed, [a.resume]);
  assert.equal(s.payable().length, 1);
  // The first email is free again and can take over from the second.
  const back = await s.checkout({ resume: [b.resume] });
  assert.equal(back.status, 200);
  assert.equal(s.payable().length, 1);
  s.pay(s.payable()[0]);
  assert.equal((await s.checkout({ email: 'second@example.invalid', resume: [back.resume] })).error, 'already_paid');
});
test('a browser that shares no code with another is not affected by it', async () => {
  const s = shopper();
  await s.checkout();
  assert.equal((await s.checkout({ email: 'second@example.invalid' })).status, 200);
  assert.equal(s.payable().length, 2);
});
test('a slow checkout stops when another tab replaced its page and paid', async () => {
  for (const repeat of [false, true]) {
    for (const other of [email, 'second@example.invalid']) {
      const s = shopper();
      if (repeat) s.returning();
      const a = await s.checkout();
      const b = await s.checkout({ email: other, resume: [a.resume] });
      assert.equal(b.status, 200);
      s.pay(s.payable()[0]);
      const late = await s.checkout({ resume: [a.resume] });
      assert.equal(late.error, 'already_paid');
      assert.equal(late.resume, a.resume);
      assert.equal(s.payable().length, 0);
    }
  }
});
test('two overlapping checkouts from one browser never leave two payable pages', async () => {
  for (const repeat of [false, true]) {
    for (const other of [email, 'second@example.invalid']) {
      for (const at of ['/shipping/rates', '/expire', '/customers']) {
        const s = shopper();
        if (repeat) s.returning();
        const a = await s.checkout();
        let fast;
        const slow = await s.checkout({ resume: [a.resume] }, async (url, opt) => {
          if (url.endsWith(at) && !fast) {
            fast = {};
            fast = await s.checkout({ email: other, resume: [a.resume] });
          }
          return s.send(url, opt);
        });
        assert.ok(fast, at);
        assert.deepEqual([fast.status, slow.status].sort(), [200, 409], `${repeat} ${other} ${at}`);
        assert.equal(s.payable().length, 1);
      }
    }
  }
});
test('a failed Stripe call never strands or forgets a payment page', async () => {
  const s = shopper();
  s.returning();
  const a = await s.checkout();
  // Unclear answer while closing: the old page may still be payable, so nothing new opens.
  s.log.expireStatus = 500;
  assert.equal((await s.checkout({ resume: [a.resume] })).status, 503);
  assert.equal(s.payable().length, 1);
  s.log.expireStatus = undefined;
  // Stripe rejects the new page: the buyer can try again at once.
  s.log.status = 400;
  const rejected = await s.checkout({ resume: [a.resume] });
  assert.equal(rejected.status, 503);
  assert.deepEqual(rejected.closed, [a.resume]);
  s.log.status = 200;
  assert.equal((await s.checkout()).status, 200);
  // An unclear answer while opening holds the email for an hour.
  const t = shopper();
  t.returning();
  t.log.status = 500;
  assert.equal((await t.checkout()).status, 503);
  t.log.status = 200;
  assert.equal((await t.checkout()).error, 'session_open');
  t.db.raw.exec('UPDATE sd_payment_pages SET created=created-3601');
  assert.equal((await t.checkout()).status, 200);
});
test('a page that expired by itself frees the email without the private code', async () => {
  const s = shopper();
  s.returning();
  const a = await s.checkout();
  const [open] = s.payable();
  s.sessions.set(open, { ...s.sessions.get(open), status: 'expired' });
  assert.equal((await s.checkout()).status, 200);
  assert.equal(s.payable().length, 1);
  assert.equal((await s.checkout({ resume: [a.resume] })).error, 'session_open');
});
test('payment page records hold no email or address', async () => {
  const s = shopper();
  await s.checkout();
  const saved = JSON.stringify(s.db.raw.prepare('SELECT * FROM sd_payment_pages').all());
  assert.ok(saved.length > 20);
  for (const secret of [email, 'Washington', '85003']) assert.equal(saved.includes(secret), false);
});
test('a code from the previous Worker still closes its page for a different email', async () => {
  const s = shopper();
  const a = await s.checkout();
  s.db.raw.exec('DELETE FROM sd_payment_pages');
  const b = await s.checkout({ email: 'second@example.invalid', resume: [a.resume] });
  assert.equal(b.status, 200);
  assert.deepEqual(b.closed, [a.resume]);
  assert.equal(s.payable().length, 1);
});
test('a page paid under the previous Worker still blocks a repeat under a different email', async () => {
  const s = shopper();
  const a = await s.checkout();
  s.pay(s.payable()[0]);
  s.db.raw.exec("DELETE FROM sd_payment_pages; UPDATE sd_first_orders SET state='paid'");
  assert.equal((await s.checkout({ email: 'second@example.invalid', resume: [a.resume] })).error, 'already_paid');
  assert.equal((await s.checkout({ email: 'second@example.invalid' })).status, 200);
});
test('a Stripe rate limit does not hold the email', async () => {
  for (const repeat of [false, true]) {
    const s = shopper();
    if (repeat) s.returning();
    s.log.status = 429;
    assert.equal((await s.checkout()).status, 503);
    s.log.status = 200;
    assert.equal((await s.checkout()).status, 200);
  }
});
test('finding payment pages uses the indexes, however many orders there have been', async () => {
  const s = shopper();
  const queries = [];
  const { prepare } = s.env.ORDER_EVENTS;
  s.env.ORDER_EVENTS.prepare = (sql) => (queries.push(sql), prepare(sql));
  await s.checkout();
  const sql = queries.find((query) => query.startsWith('WITH RECURSIVE'));
  const plan = s.db.raw.prepare('EXPLAIN QUERY PLAN ' + sql).all('[]', 'x').map((row) => row.detail);
  assert.ok(plan.some((step) => /SEARCH page USING/.test(step)));
  assert.deepEqual(plan.filter((step) => /SCAN (page|sd_payment_pages)/.test(step)), []);
});
test('after a failed replacement, an old tab and a fresh retry cannot both open a page', async () => {
  for (const status of [400, 500]) {
    const s = shopper();
    const a = await s.checkout();
    s.log.status = status;
    const bad = await s.checkout({ resume: [a.resume] });
    assert.equal(bad.status, 503);
    assert.ok(bad.code);
    s.log.status = 200;
    let fresh;
    const late = await s.checkout({ resume: [a.resume] }, async (url, opt) => {
      if (url.endsWith('/shipping/rates') && !fresh) {
        fresh = {};
        fresh = await s.checkout({ email: 'second@example.invalid', resume: [bad.code] });
      }
      return s.send(url, opt);
    });
    assert.ok(s.payable().length <= 1);
    if (status === 400) assert.deepEqual([fresh.status, late.status], [200, 409]);
  }
});
test('a database failure or crash before Stripe opens a page does not lock the buyer out for long', async () => {
  const s = shopper();
  s.returning();
  const a = await s.checkout();
  const { batch } = s.env.ORDER_EVENTS;
  s.env.ORDER_EVENTS.batch = async (list) => batch([...list, { now() { throw Error('D1 down'); } }]);
  assert.equal((await s.checkout({ resume: [a.resume] })).status, 503);
  s.env.ORDER_EVENTS.batch = batch;
  const b = await s.checkout({ resume: [a.resume] });
  assert.equal(b.status, 200);
  // A request that died before opening its page is ignored after two minutes.
  s.db.raw.exec("UPDATE sd_payment_pages SET state='closed'");
  s.db.raw.prepare("INSERT INTO sd_payment_pages(claim,buyer,state,created) VALUES('dead',?,'starting',unixepoch())").run(identity(email, s.env.SD_IDENTITY_KEY));
  assert.equal((await s.checkout()).error, 'session_open');
  s.db.raw.exec("UPDATE sd_payment_pages SET created=created-121 WHERE claim='dead'");
  assert.equal((await s.checkout()).status, 200);
});
test('the session id is saved for the page and the first order together', async () => {
  const s = shopper();
  const { batch } = s.env.ORDER_EVENTS;
  let n = 0;
  // The first batch reserves the page, the second saves the session.
  s.env.ORDER_EVENTS.batch = async (list) => batch(++n === 2 ? [...list, { now() { throw Error('D1 down'); } }] : list);
  assert.equal((await s.checkout()).status, 503);
  assert.equal(s.db.raw.prepare('SELECT session FROM sd_payment_pages').get().session, null);
  assert.equal(s.db.raw.prepare('SELECT session FROM sd_first_orders').get(), undefined);
  s.env.ORDER_EVENTS.batch = batch;
  const t = shopper();
  await t.checkout();
  assert.equal(
    t.db.raw.prepare('SELECT session FROM sd_payment_pages').get().session,
    t.db.raw.prepare('SELECT session FROM sd_first_orders').get().session,
  );
});
test('a code whose page expired by itself is dropped, so the next order is not called paid', async () => {
  for (const repeat of [false, true]) {
    const s = shopper();
    if (repeat) s.returning();
    const a = await s.checkout();
    const [open] = s.payable();
    s.sessions.set(open, { ...s.sessions.get(open), status: 'expired' });
    const b = await s.checkout({ resume: [a.resume] });
    assert.deepEqual(b.closed, [a.resume]);
    assert.equal(b.replaced, a.resume);
  }
});
test('a stalled checkout that wakes up while another gives up on it leaves one payable page', async () => {
  const s = shopper();
  s.returning();
  let second;
  const first = await s.checkout({}, async (url, opt) => {
    if (!url.endsWith('/customers') || second) return s.send(url, opt);
    s.db.raw.exec('UPDATE sd_payment_pages SET created=created-121');
    // The second request reads the stalled row, then the first opens its page before the second acts on it.
    const { prepare } = s.env.ORDER_EVENTS;
    let wake;
    const woken = new Promise((done) => (wake = done));
    s.env.ORDER_EVENTS.prepare = (sql) => {
      const statement = prepare(sql);
      if (!sql.startsWith('WITH RECURSIVE')) return statement;
      return { bind: (...args) => ({ async all() {
        const rows = await statement.bind(...args).all();
        s.env.ORDER_EVENTS.prepare = prepare;
        wake();
        await new Promise((done) => setTimeout(done, 20));
        return rows;
      } }) };
    };
    second = s.checkout();
    await woken;
    return s.send(url, opt);
  });
  const statuses = [first.status, (await second).status].sort();
  assert.deepEqual(statuses, [200, 409]);
  assert.equal(s.payable().length, 1);
});
test('an expired code from the previous Worker still ties two requests together', async () => {
  const s = shopper();
  const a = await s.checkout();
  s.db.raw.exec('DELETE FROM sd_payment_pages');
  const [open] = s.payable();
  s.sessions.set(open, { ...s.sessions.get(open), status: 'expired' });
  assert.equal((await s.quote({ resume: [a.resume] })).status, 200);
  assert.equal((await s.checkout({ resume: [a.resume] })).status, 200);
  assert.equal((await s.checkout({ email: 'second@example.invalid', resume: [a.resume] })).error, 'session_open');
  assert.equal(s.payable().length, 1);
});
test('a request holding one of two codes sees the other page that could not be closed', async () => {
  const s = shopper();
  const a = await s.checkout();
  const b = await s.checkout({ email: 'second@example.invalid' });
  let n = 0;
  const flaky = async (url, opt) =>
    url.endsWith('/expire') && ++n === 2 ? new Response('', { status: 500 }) : s.send(url, opt);
  assert.equal((await s.checkout({ resume: [a.resume, b.resume] }, flaky)).status, 503);
  assert.equal(s.payable().length, 1);
  for (const { resume } of [a, b]) await s.checkout({ email: 'third@example.invalid', resume: [resume] });
  assert.equal(s.payable().length, 1);
});
test('a page the buyer never received is closed, so they can try again at once', async () => {
  for (const repeat of [false, true]) {
    const s = shopper();
    if (repeat) s.returning();
    const { batch } = s.env.ORDER_EVENTS;
    let n = 0;
    s.env.ORDER_EVENTS.batch = async (list) => batch(++n === 2 ? [...list, { now() { throw Error('D1 down'); } }] : list);
    assert.equal((await s.checkout()).status, 503);
    assert.equal(s.payable().length, 0);
    assert.equal((await s.checkout()).status, 200);
    // Same when Stripe returns a page that does not match the quote.
    const t = shopper();
    if (repeat) t.returning();
    t.log.override = { amount_subtotal: 1 };
    assert.equal((await t.checkout()).status, 503);
    assert.equal(t.payable().length, 0);
    t.log.override = undefined;
    assert.equal((await t.checkout()).status, 200);
  }
});
test('one failed clean-up write does not lock the buyer out', async () => {
  const s = shopper();
  const { batch } = s.env.ORDER_EVENTS;
  s.log.status = 400;
  let n = 0;
  s.env.ORDER_EVENTS.batch = async (list) => { if (++n === 2) throw Error('D1 down'); return batch(list); };
  assert.equal((await s.checkout()).status, 503);
  s.log.status = 200;
  assert.equal((await s.checkout()).status, 200);
});
