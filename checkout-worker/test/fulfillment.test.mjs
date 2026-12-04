import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle } from '../src/index.mjs';
import { makeDraft, createDraft, verifyStripeSignature } from '../src/fulfillment.mjs';

const eventStore = () => {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_order_events.sql', import.meta.url), 'utf8'));
  return {
    db,
    prepare: (sql) => ({ bind: (...args) => ({ run: async () => { db.prepare(sql).run(...args); return { success: true }; } }) }),
  };
};

const session = () => ({
  id: 'cs_test_example1234',
  livemode: false,
  status: 'complete',
  payment_status: 'paid',
  currency: 'usd',
  amount_subtotal: 2900,
  amount_total: 3695,
  automatic_tax: { enabled: true, status: 'complete' },
  total_details: { amount_shipping: 495, amount_tax: 300, amount_discount: 0 },
  metadata: { item_0: 'tee-m:1', catalog_snapshot_0: '2900:4017:5687061277', quoted_state: 'AZ', quoted_zip: '85001', quoted_shipping_cents: '495', shipping_method: 'STANDARD' },
  collected_information: { shipping_details: { name: 'Test Person', address: { line1: '1 Test Street', city: 'Phoenix', state: 'AZ', postal_code: '85001', country: 'US' } } },
  customer_details: { email: 'test@example.com' },
});

const sign = (raw, secret, stamp = Math.floor(Date.now() / 1000)) => {
  const sig = createHmac('sha256', secret).update(`${stamp}.${raw}`).digest('hex');
  return `t=${stamp},v1=${sig}`;
};

test('only paid matching-address test sessions create deterministic draft orders', async () => {
  const a = await makeDraft(session());
  const b = await makeDraft(session());
  assert.equal(a.external_id, b.external_id);
  assert.ok(a.external_id.length <= 32);
  assert.deepEqual(a.items, [{ sync_variant_id: 5687061277, quantity: 1 }]);

  // ZIP+4 and legacy shipping_details shape are normalized and accepted.
  const zipPlus4 = session();
  zipPlus4.collected_information.shipping_details.address.postal_code = '85001-4321';
  zipPlus4.collected_information.shipping_details.address.state = 'az';
  const normalized = await makeDraft(zipPlus4);
  assert.equal(normalized.recipient.zip, '85001');
  assert.equal(normalized.recipient.state_code, 'AZ');

  const legacy = session();
  legacy.shipping_details = legacy.collected_information.shipping_details;
  delete legacy.collected_information;
  assert.equal((await makeDraft(legacy)).external_id, a.external_id);

  for (const bad of [
    { ...session(), livemode: true },
    { ...session(), payment_status: 'unpaid' },
    { ...session(), amount_subtotal: 1 },
    { ...session(), amount_total: 9999 },
    { ...session(), total_details: { amount_shipping: 495, amount_tax: 300, amount_discount: 100 } },
    { ...session(), automatic_tax: { enabled: true, status: 'failed' } },
    { ...session(), total_details: { amount_shipping: 0, amount_tax: 300, amount_discount: 0 } },
    { ...session(), metadata: { ...session().metadata, quoted_zip: '99999' } },
    { ...session(), metadata: { ...session().metadata, item_10: 'sticker-3:1' } },
    { ...session(), metadata: { ...session().metadata, catalog_snapshot_0: '2900:4017:123' } },
  ]) {
    await assert.rejects(() => makeDraft(bad));
  }
});

test('draft submission reconciles duplicate retries and concurrent races without confirmation', async () => {
  let stored = null;
  let posts = 0;
  const fake = async (url, opts) => {
    if (url.includes('/orders/@')) return stored ? Response.json({ result: stored }) : new Response('', { status: 404 });
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    posts++;
    const sent = JSON.parse(opts.body);
    assert.ok(url.endsWith('?confirm=false'));
    stored = { id: 123, external_id: sent.external_id, status: 'draft' };
    return Response.json({ result: stored });
  };
  assert.equal((await createDraft(session(), 'fixture', fake)).created, true);
  assert.equal((await createDraft(session(), 'fixture', fake)).created, false);
  assert.equal(posts, 1);

  // Simulate a network error after Printful actually saved the draft -> immediate reconciliation succeeds.
  let raceLookupCount = 0;
  const raceDraft = await makeDraft(session());
  const raceFake = async (url) => {
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    if (url.includes('/orders/@')) {
      raceLookupCount++;
      return raceLookupCount === 1
        ? new Response('', { status: 404 })
        : Response.json({ result: { id: 456, external_id: raceDraft.external_id, status: 'draft' } });
    }
    throw new Error('socket hangup');
  };
  const reconciled = await createDraft(session(), 'fixture', raceFake);
  assert.equal(reconciled.created, false);
  assert.equal(reconciled.id, 456);
});

test('changed US address re-quotes Printful: fulfills when covered, flags review when undercharged', async () => {
  const moved = session();
  moved.collected_information.shipping_details.address = {
    line1: '100 Broadway', city: 'New York', state: 'NY', postal_code: '10001', country: 'US',
  };

  let quotedDest;
  let createdBody;
  const coveredFake = async (url, opts) => {
    if (url.includes('/shipping/rates')) {
      quotedDest = JSON.parse(opts.body).recipient;
      return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    }
    if (url.includes('/orders/@')) return new Response('', { status: 404 });
    createdBody = JSON.parse(opts.body);
    return Response.json({ result: { id: 789, external_id: createdBody.external_id, status: 'draft' } });
  };

  const okResult = await createDraft(moved, 'fixture', coveredFake);
  assert.equal(okResult.created, true);
  assert.equal(okResult.destinationChanged, true);
  assert.equal(quotedDest.state_code, 'NY');
  assert.equal(createdBody.recipient.state_code, 'NY');
  assert.equal(createdBody.recipient.zip, '10001');

  // If Printful charges MORE for the new address, reject with review_required (no draft created).
  let postCalled = false;
  const secret = 'whsec_fixture';
  const raw = JSON.stringify({ id: 'evt_fixture1', livemode: false, type: 'checkout.session.completed', data: { object: { id: moved.id } } });
  const env = { STRIPE_TEST_SECRET_KEY: 'sk_test_fixture', STRIPE_TEST_WEBHOOK_SECRET: secret, PRINTFUL_API_KEY: 'fixture', PRINTFUL_DRAFTS_ENABLED: 'true', ORDER_EVENTS: eventStore() };
  const underchargedFake = async (url) => {
    if (url.includes('stripe.com')) return Response.json(moved);
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '9.95', currency: 'USD' }] });
    if (url.includes('/orders/@')) return new Response('', { status: 404 });
    postCalled = true;
    return new Response('', { status: 500 });
  };
  const res = await handle(new Request('https://worker.example/api/test-stripe-webhook', {
    method: 'POST',
    headers: { 'Stripe-Signature': sign(raw, secret) },
    body: raw,
  }), env, underchargedFake);
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { received: true, fulfillment: 'review_required', code: 'shipping_undercharged' });
  assert.equal(postCalled, false);
  assert.deepEqual(env.ORDER_EVENTS.db.prepare('SELECT outcome, reason FROM order_events ORDER BY id').all().map(row => ({ ...row })), [
    { outcome: 'received', reason: null }, { outcome: 'review_required', reason: 'shipping_undercharged' },
  ]);

  // A rate increase can also happen with the original, unchanged destination.
  const unchanged = session();
  let ordered = false;
  await assert.rejects(() => createDraft(unchanged, 'fixture', async (url) => {
    if (url.includes('/orders/@')) return new Response('', { status: 404 });
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '9.95', currency: 'USD' }] });
    ordered = true;
    return new Response('', { status: 500 });
  }), (error) => error.code === 'shipping_undercharged');
  assert.equal(ordered, false);
});

test('webhook enforces signature, distinguishes review vs transient retry, and creates only a test draft', async () => {
  const secret = 'whsec_fixture';
  const stamp = Math.floor(Date.now() / 1000);
  const raw = JSON.stringify({ id: 'evt_fixture1', livemode: false, type: 'checkout.session.completed', data: { object: { id: 'cs_test_example1234' } } });
  const header = sign(raw, secret, stamp);
  assert.equal(await verifyStripeSignature(raw, header, secret), true);
  assert.equal(await verifyStripeSignature(raw, sign(raw, secret, stamp - 1000), secret), false);

  let posts = 0;
  const fake = async (url, opts) => {
    if (url.includes('stripe.com')) return Response.json(session());
    if (url.includes('/orders/@')) return new Response('', { status: 404 });
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    posts++;
    const x = JSON.parse(opts.body);
    return Response.json({ result: { id: 123, external_id: x.external_id, status: 'draft' } });
  };
  const env = { STRIPE_TEST_SECRET_KEY: 'sk_test_fixture', STRIPE_TEST_WEBHOOK_SECRET: secret, PRINTFUL_API_KEY: 'fixture', PRINTFUL_DRAFTS_ENABLED: 'true', ORDER_EVENTS: eventStore() };
  const makeReq = (sigHeader, body = raw) => new Request('https://worker.example/api/test-stripe-webhook', { method: 'POST', headers: { 'Stripe-Signature': sigHeader }, body });

  assert.equal((await handle(makeReq(`t=${stamp},v1=${'0'.repeat(64)}`), env, fake)).status, 400);
  assert.equal(posts, 0);

  const okRes = await handle(makeReq(header), env, fake);
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.fulfillment, 'draft');
  assert.equal(okJson.created, true);
  assert.equal(posts, 1);
  assert.equal(env.ORDER_EVENTS.db.prepare("SELECT count(*) AS count FROM order_events WHERE outcome = 'draft'").get().count, 1);

  // Tax failure returns 202 review_required (no retry storm).
  const badTaxFake = async () => Response.json({ ...session(), automatic_tax: { enabled: true, status: 'failed' } });
  const taxRes = await handle(makeReq(header), env, badTaxFake);
  assert.equal(taxRes.status, 202);
  assert.equal((await taxRes.json()).code, 'tax_incomplete');

  // Printful 503 outage returns 503 so Stripe retries automatically.
  const outageFake = async (url) => {
    if (url.includes('stripe.com')) return Response.json(session());
    return new Response('unavailable', { status: 503 });
  };
  const outageRes = await handle(makeReq(header), env, outageFake);
  assert.equal(outageRes.status, 503);

  // Never acknowledge or send an order when persistent tracking is unavailable.
  const unavailableRes = await handle(makeReq(header), { ...env, ORDER_EVENTS: undefined }, fake);
  assert.equal(unavailableRes.status, 503);
  assert.equal(posts, 1);

  // If recording a review fails after the initial receipt, Stripe must retry.
  let writes = 0;
  const failingStore = { prepare: () => ({ bind: () => ({ run: async () => {
    writes++;
    if (writes === 2) throw new Error('database unavailable');
    return { success: true };
  } }) }) };
  const reviewWriteRes = await handle(makeReq(header), { ...env, ORDER_EVENTS: failingStore }, badTaxFake);
  assert.equal(reviewWriteRes.status, 503);
  assert.equal(writes, 2);
});
