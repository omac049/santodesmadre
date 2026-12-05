import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { confirmPaidLiveDraft } from '../src/automatic-confirmation.mjs';
import { makeDraft } from '../src/fulfillment.mjs';

const env = { LIVE_AUTOMATIC_FULFILLMENT: 'true', STRIPE_LIVE_SECRET_KEY: 'sk_live_fixture', PRINTFUL_API_KEY: 'fixture' };
const session = () => ({
  id: 'cs_live_example1234', livemode: true, status: 'complete', payment_status: 'paid', currency: 'usd',
  amount_subtotal: 2900, amount_total: 3395, automatic_tax: { enabled: true, status: 'complete' },
  payment_intent: { status: 'succeeded', latest_charge: { paid: true, captured: true, disputed: false, amount_refunded: 0, amount: 3395, amount_captured: 3395, currency: 'usd' } },
  total_details: { amount_shipping: 495, amount_tax: 0, amount_discount: 0 },
  metadata: { item_0: 'tee-m:1', catalog_snapshot_0: '2900:4017:5687061277', quoted_state: 'AZ', quoted_zip: '85001', quoted_shipping_cents: '495', shipping_method: 'STANDARD' },
  collected_information: { shipping_details: { name: 'Test Customer', address: { line1: '123 Main St', city: 'Phoenix', state: 'AZ', postal_code: '85001', country: 'US' } } },
});

async function fixture(options = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0002_confirmation_claims.sql', import.meta.url), 'utf8'));
  const store = { prepare: (sql) => ({ bind: (...args) => ({ run: async () => {
    const result = db.prepare(sql).run(...args);
    return { success: true, meta: { changes: Number(result.changes) } };
  } }) }) };
  const paid = options.session ? options.session() : session();
  const expected = await makeDraft(paid, { allowAddressChange: true, expectedMode: 'live' });
  let order = { external_id: expected.draft.external_id, status: 'draft', shipping: 'STANDARD', recipient: expected.draft.recipient, items: expected.draft.items.map(item => ({ ...item, files: [{ type: 'default', id: options.artworkChanged ? 42 : 1131766359, status: 'ok' }] })), costs: { currency: 'USD', total: options.cost || '20.00', shipping: options.draftShipping || '4.95' } };
  let confirmations = 0;
  const request = async (url) => {
    if (url.includes('stripe.com')) return Response.json(options.unpaid ? { ...paid, payment_status: 'unpaid' } : options.refunded ? { ...paid, payment_intent: { ...paid.payment_intent, latest_charge: { ...paid.payment_intent.latest_charge, amount_refunded: 1 } } } : paid);
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: options.rate || '4.95', currency: 'USD' }] });
    if (url.endsWith('/confirm')) {
      confirmations++;
      if (!options.uncertainDraft) order = { ...order, status: 'pending' };
      if (options.timeout) throw new Error('connection lost after confirmation');
      return Response.json({ result: order });
    }
    if (url.includes('/orders/@')) return Response.json({ result: options.mismatch ? { ...order, items: [] } : order });
    throw Error('unexpected request');
  };
  return { run: () => confirmPaidLiveDraft({ sessionId: paid.id, env: { ...env, ORDER_EVENTS: store }, request }), count: () => confirmations };
}

test('confirms only a verified paid live order with matching items and covered shipping', async () => {
  const f = await fixture();
  assert.deepEqual(await f.run(), { status: 'pending', reconciled: false });
  assert.deepEqual(await f.run(), { status: 'pending', reconciled: true });
  assert.equal(f.count(), 1);
});

const stickerSession = () => {
  const s = session();
  return { ...s, amount_subtotal: 700, amount_total: 899,
    payment_intent: { ...s.payment_intent, latest_charge: { ...s.payment_intent.latest_charge, amount: 899, amount_captured: 899 } },
    total_details: { amount_shipping: 199, amount_tax: 0, amount_discount: 0 },
    metadata: { ...s.metadata, item_0: 'sticker-3:1', catalog_snapshot_0: '700:24965:5687061655', quoted_shipping_cents: '199' } };
};

test('confirms a sticker order whose flat shipping the shop partly covers', async () => {
  const f = await fixture({ session: stickerSession, draftShipping: '4.99', cost: '7.50' });
  assert.deepEqual(await f.run(), { status: 'pending', reconciled: false });
  for (const options of [{ draftShipping: '9.00', cost: '7.50' }, { draftShipping: '4.99', cost: '9.50' }]) {
    const held = await fixture({ session: stickerSession, ...options });
    await assert.rejects(() => held.run());
    assert.equal(held.count(), 0);
  }
});

test('reconciles a confirmation whose response was lost without confirming twice', async () => {
  const f = await fixture({ timeout: true });
  assert.deepEqual(await f.run(), { status: 'pending', reconciled: true });
  assert.equal(f.count(), 1);
});

test('holds unpaid, mismatched, undercharged, and expensive orders without confirming', async () => {
  for (const options of [{ unpaid: true }, { refunded: true }, { mismatch: true }, { artworkChanged: true }, { rate: '9.95' }, { draftShipping: '5.25' }, { cost: '100.00' }]) {
    const f = await fixture(options);
    await assert.rejects(() => f.run());
    assert.equal(f.count(), 0);
  }
});

test('holds an ambiguous confirmation when the provider still shows a draft', async () => {
  const f = await fixture({ timeout: true, uncertainDraft: true });
  await assert.rejects(() => f.run(), error => error.code === 'confirmation_uncertain');
  await assert.rejects(() => f.run(), error => error.code === 'confirmation_claimed');
  assert.equal(f.count(), 1);
});

test('simultaneous notifications cannot both confirm the same order', async () => {
  const f = await fixture({ timeout: true, uncertainDraft: true });
  const outcomes = await Promise.allSettled([f.run(), f.run()]);
  assert.equal(outcomes.length, 2);
  assert.equal(f.count(), 1);
  assert.ok(outcomes.every(x => x.status === 'rejected'));
});

test('disabled live mode and test keys cannot confirm', async () => {
  const request = async () => { throw Error('unexpected request'); };
  for (const unsafe of [{ ...env, LIVE_AUTOMATIC_FULFILLMENT: 'false' }, { ...env, STRIPE_LIVE_SECRET_KEY: 'sk_test_fixture' }]) {
    await assert.rejects(() => confirmPaidLiveDraft({ sessionId: session().id, env: unsafe, request }), error => error.code === 'live_fulfillment_disabled');
  }
});
