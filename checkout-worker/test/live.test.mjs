import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handleLive, isFullRefund, verifyPrintfulSignature } from '../src/live.mjs';
import { deriveExternalId, draftReview, makeDraft } from '../src/fulfillment.mjs';
import { catalog, catalogSnapshot, getTaxCode, APPROVED_ARTWORK_FILE_ID } from '../src/catalog.mjs';

function createTestD1() {
  const db = new DatabaseSync(':memory:');
  for (const file of [
    '../migrations/0001_order_events.sql',
    '../migrations/0002_confirmation_claims.sql',
    '../migrations/0003_live_fulfillment_and_rate_limits.sql',
  ]) {
    db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'));
  }
  return {
    raw: db,
    prepare(sql) {
      return {
        bind(...args) {
          return {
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

test('live checkout rejects test keys, enforces origin, sets tax codes, and creates live session', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const makeReq = (body, origin = 'https://santodesmother.com', path = '/api/checkout') =>
    new Request(`https://live.example${path}`, {
      method: 'POST',
      headers: { origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
      body: JSON.stringify({ destination: { state: 'AZ', zip: '85001' }, ...body }),
    });

  // Refuses test keys and untrusted origins.
  assert.equal((await handleLive(makeReq({ items: [{ id: 'tee-m', quantity: 1 }] }), { ...env, STRIPE_LIVE_SECRET_KEY: 'sk_test_mock_' + randomUUID() })).status, 503);
  assert.equal((await handleLive(makeReq({ items: [{ id: 'tee-m', quantity: 1 }] }, 'https://evil.example'), env)).status, 403);

  let sentForm;
  const fake = async (url, opts) => {
    if (url.includes('printful.com')) return Response.json({ result: [{ id: 'STANDARD', rate: '10.14', currency: 'USD' }] });
    sentForm = opts.body;
    return Response.json({ livemode: true, url: 'https://checkout.stripe.com/c/pay/cs_live_ok' });
  };
  const res = await handleLive(makeReq({ items: [{ id: 'tee-m', quantity: 1 }, { id: 'sticker-3', quantity: 1 }] }), env, fake);
  assert.equal(res.status, 200);
  assert.equal(sentForm.get('line_items[0][price_data][product_data][tax_code]'), 'txcd_30011000');
  assert.equal(sentForm.get('line_items[1][price_data][product_data][tax_code]'), 'txcd_99999999');
  assert.equal(sentForm.get('metadata[catalog_snapshot_0]'), '2900:4017:5687061277');
  assert.equal(sentForm.get('success_url'), 'https://santodesmother.com/merch/?checkout=success');
});

test('live checkout enforces hashed-IP rate limiting without storing raw IP', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const fake = async (url) => {
    if (url.includes('printful.com')) return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    return Response.json({ livemode: true, url: 'https://checkout.stripe.com/c/pay/cs_live_ok' });
  };
  const req = () => new Request('https://live.example/api/checkout', {
    method: 'POST',
    headers: { Origin: 'https://santodesmother.com', 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.7' },
    body: JSON.stringify({ items: [{ id: 'tee-m', quantity: 1 }], destination: { state: 'AZ', zip: '85001' } }),
  });

  for (let i = 0; i < 10; i++) {
    assert.equal((await handleLive(req(), env, fake)).status, 200);
  }
  const blocked = await handleLive(req(), env, fake);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('Retry-After')) >= 1);

  const rows = db.raw.prepare('SELECT key FROM rate_limits').all();
  assert.equal(rows.length, 1);
  assert.ok(/^[0-9a-f]{64}$/.test(rows[0].key));
  assert.ok(!rows[0].key.includes('198.51.100.7'));
});

test('live webhook creates draft, confirms automatically once, and reconciles retries cleanly', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const sess = liveSession();
  const expected = await makeDraft(sess, { allowAddressChange: true, expectedMode: 'live' });

  let order = null;
  let draftPosts = 0;
  let confirmPosts = 0;
  const fake = async (url, opts) => {
    if (url.includes('stripe.com')) return Response.json(sess);
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    if (url.endsWith('/confirm')) {
      confirmPosts++;
      order = { ...order, status: 'pending' };
      return Response.json({ result: order });
    }
    if (url.includes('/orders?confirm=false')) {
      draftPosts++;
      const body = JSON.parse(opts.body);
      order = {
        id: 9001,
        external_id: body.external_id,
        status: 'draft',
        shipping: body.shipping,
        recipient: body.recipient,
        items: body.items.map(it => ({ ...it, files: [{ type: 'default', id: APPROVED_ARTWORK_FILE_ID, status: 'ok' }] })),
        costs: { currency: 'USD', total: '18.50', shipping: '4.95' },
      };
      return Response.json({ result: order });
    }
    if (url.includes('/orders/@')) {
      return order ? Response.json({ result: order }) : new Response('', { status: 404 });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const raw = JSON.stringify({ id: 'evt_live_1', livemode: true, type: 'checkout.session.completed', data: { object: { id: sess.id } } });
  const webhookReq = () => new Request('https://live.example/api/stripe-webhook', {
    method: 'POST',
    headers: { 'Stripe-Signature': sign(raw, env.STRIPE_LIVE_WEBHOOK_SECRET) },
    body: raw,
  });

  // Rejects test-mode event on live webhook.
  const testRaw = JSON.stringify({ id: 'evt_test_1', livemode: false, type: 'checkout.session.completed', data: { object: { id: 'cs_test_12345678' } } });
  const testRes = await handleLive(new Request('https://live.example/api/stripe-webhook', {
    method: 'POST',
    headers: { 'Stripe-Signature': sign(testRaw, env.STRIPE_LIVE_WEBHOOK_SECRET) },
    body: testRaw,
  }), env, fake);
  assert.equal(testRes.status, 400);

  // First live delivery -> creates draft + confirms once.
  const firstRes = await handleLive(webhookReq(), env, fake);
  assert.equal(firstRes.status, 200);
  assert.deepEqual(await firstRes.json(), {
    received: true,
    fulfillment: 'confirmed',
    status: 'pending',
    reconciled: false,
    external_id: expected.draft.external_id,
  });
  assert.equal(draftPosts, 1);
  assert.equal(confirmPosts, 1);

  // Retry after confirmation -> reconciles cleanly without false review_required or double confirm!
  const retryRes = await handleLive(webhookReq(), env, fake);
  assert.equal(retryRes.status, 200);
  const retryJson = await retryRes.json();
  assert.equal(retryJson.fulfillment, 'confirmed');
  assert.equal(retryJson.reconciled, true);
  assert.equal(draftPosts, 1);
  assert.equal(confirmPosts, 1);

  const outcomes = db.raw.prepare('SELECT outcome FROM order_events ORDER BY id ASC').all().map(r => r.outcome);
  assert.deepEqual(outcomes, ['received', 'draft', 'confirmed', 'received', 'confirmed']);
});

test('refund cancels unconfirmed draft automatically, but flags submitted order for review', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const sess = liveSession('cs_live_refundcase1');
  const extId = await deriveExternalId(sess.id);

  let orderStatus = 'draft';
  let deleteCalled = 0;
  const fake = async (url, opts = {}) => {
    if (url.includes('checkout/sessions?payment_intent=')) return Response.json({ data: [{ id: sess.id }] });
    if (url.includes(`/orders/@${extId}`) && opts.method === 'DELETE') {
      deleteCalled++;
      orderStatus = 'canceled';
      return Response.json({ result: { id: 555, external_id: extId, status: 'canceled' } });
    }
    if (url.includes(`/orders/@${extId}`)) {
      return Response.json({ result: { id: 555, external_id: extId, status: orderStatus } });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const refundRaw = JSON.stringify({ id: 'evt_refund_1', livemode: true, type: 'charge.refunded', data: { object: { payment_intent: 'pi_live_12345', amount: 3655, amount_refunded: 3655, refunded: true } } });
  const r1 = await handleLive(new Request('https://live.example/api/stripe-webhook', {
    method: 'POST',
    headers: { 'Stripe-Signature': sign(refundRaw, env.STRIPE_LIVE_WEBHOOK_SECRET) },
    body: refundRaw,
  }), env, fake);
  assert.equal(r1.status, 200);
  assert.equal((await r1.json()).action, 'draft_canceled');
  assert.equal(deleteCalled, 1);

  // If already in production ('inprocess'), refund MUST NOT auto-cancel and MUST flag review_required.
  orderStatus = 'inprocess';
  const r2 = await handleLive(new Request('https://live.example/api/stripe-webhook', {
    method: 'POST',
    headers: { 'Stripe-Signature': sign(refundRaw, env.STRIPE_LIVE_WEBHOOK_SECRET) },
    body: refundRaw,
  }), env, fake);
  assert.equal(r2.status, 202);
  assert.deepEqual(await r2.json(), { received: true, fulfillment: 'review_required', code: 'refund_after_submission' });
  assert.equal(deleteCalled, 1);
});

test('printful webhook requires auth, records failure/shipped events, and admin endpoint exposes non-PII summary', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const extId = await deriveExternalId('cs_live_pfhooktest1');

  const payload = JSON.stringify({
    type: 'order_failed',
    created: 1796400000,
    data: { reason: 'out of stock', order: { id: 777, external_id: extId } },
  });

  // Unauthorized without valid secret.
  const unauth = await handleLive(new Request('https://live.example/api/printful-webhook', {
    method: 'POST',
    headers: { Authorization: 'Bearer wrong' },
    body: payload,
  }), env);
  assert.equal(unauth.status, 401);

  // Valid Printful failure webhook persists event.
  const ok = await handleLive(new Request('https://live.example/api/printful-webhook', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.PRINTFUL_WEBHOOK_SECRET}` },
    body: payload,
  }), env);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { received: true, outcome: 'printful_failed', external_id: extId });

  // Operator status API requires Bearer ADMIN_API_TOKEN and returns review items without PII.
  assert.equal((await handleLive(new Request('https://live.example/api/admin/orders'), env)).status, 401);
  const adminRes = await handleLive(new Request('https://live.example/api/admin/orders', {
    headers: { Authorization: `Bearer ${env.ADMIN_API_TOKEN}` },
  }), env);
  assert.equal(adminRes.status, 200);
  const adminData = await adminRes.json();
  assert.equal(adminData.review_required.length, 1);
  assert.equal(adminData.review_required[0].outcome, 'printful_failed');
  assert.equal(adminData.review_required[0].session_id, extId);
});

test('partial refund never cancels the draft and flags the order for review', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const sess = liveSession('cs_live_partialref1');
  let printfulCalls = 0;
  const fake = async (url) => {
    if (url.includes('checkout/sessions?payment_intent=')) return Response.json({ data: [{ id: sess.id }] });
    if (url.includes('printful.com')) { printfulCalls++; return Response.json({ result: {} }); }
    throw new Error(`Unexpected URL: ${url}`);
  };
  const raw = JSON.stringify({
    id: 'evt_partial_1',
    livemode: true,
    type: 'charge.refunded',
    data: { object: { payment_intent: 'pi_live_12345', amount: 3655, amount_refunded: 700, refunded: false } },
  });
  const res = await handleLive(new Request('https://live.example/api/stripe-webhook', {
    method: 'POST',
    headers: { 'Stripe-Signature': sign(raw, env.STRIPE_LIVE_WEBHOOK_SECRET) },
    body: raw,
  }), env, fake);
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { received: true, fulfillment: 'review_required', code: 'partial_refund' });
  assert.equal(printfulCalls, 0);
  const rows = db.raw.prepare('SELECT outcome, reason FROM order_events ORDER BY id ASC').all().map(r => `${r.outcome}:${r.reason}`);
  assert.deepEqual(rows, ['refunded:charge.refunded', 'review_required:partial_refund']);
});

test('isFullRefund only treats a fully refunded charge as full', () => {
  assert.equal(isFullRefund({ refunded: true }), true);
  assert.equal(isFullRefund({ amount: 1000, amount_refunded: 1000 }), true);
  assert.equal(isFullRefund({ amount: 1000, amount_refunded: 999, refunded: false }), false);
  assert.equal(isFullRefund({}), false);
});

test('printful webhook accepts v2 HMAC signatures and v1 URL tokens, rejects forgeries', async () => {
  const db = createTestD1();
  const signingKey = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const env = { ...baseEnv(db), PRINTFUL_WEBHOOK_SIGNING_KEY: signingKey };
  const extId = await deriveExternalId('cs_live_pfsigned01');
  const raw = JSON.stringify({ type: 'shipment_sent', created: 1796400100, data: { order: { id: 901, external_id: extId } } });
  const goodSig = createHmac('sha256', Buffer.from(signingKey, 'hex')).update(raw).digest('hex');

  const post = (headers, query = '') => handleLive(new Request(`https://live.example/api/printful-webhook${query}`, {
    method: 'POST', headers, body: raw,
  }), env);

  assert.equal((await post({ 'x-pf-webhook-signature': '00'.repeat(32) })).status, 401);
  // Signature over a different body must fail.
  const otherSig = createHmac('sha256', Buffer.from(signingKey, 'hex')).update(raw + ' ').digest('hex');
  assert.equal((await post({ 'x-pf-webhook-signature': otherSig })).status, 401);

  const signed = await post({ 'x-pf-webhook-signature': goodSig });
  assert.equal(signed.status, 200);
  assert.deepEqual(await signed.json(), { received: true, outcome: 'printful_shipped', external_id: extId });

  // v1 deliveries carry no auth header; the shared token travels in the registered URL.
  assert.equal((await post({}, '?token=wrong')).status, 401);
  assert.equal((await post({})).status, 401);
  assert.equal((await post({}, `?token=${env.PRINTFUL_WEBHOOK_SECRET}`)).status, 200);
  assert.equal(await verifyPrintfulSignature(raw, goodSig, 'not-hex'), false);
});

test('all released variants bind prices, artwork and placement to one unique fulfillment record', async () => {
  const products = JSON.parse(readFileSync(new URL('../src/tanda.json', import.meta.url)));
  assert.equal(products.length, 21);
  assert.equal(new Set(products.map(p => p.chapter)).size, 6);
  assert.equal(new Set(products.map(p => p.group)).size, 9);
  assert.equal(new Set(products.map(p => p.variants[0].file)).size, 21);
  assert.equal(new Set(Object.values(catalog).map(v => v.sync)).size, 578);
  assert.equal(Object.values(catalog).filter(v => !v.ruido).length, 94);
  assert.equal(Object.values(catalog).filter(v => v.ruido).length, 484);
  for (const p of products) {
    assert.ok(p.variants.some(v => v.id === p.defaultVariant));
    assert.ok(readFileSync(new URL('../../public' + p.image, import.meta.url)).length > 1000);
    for (const v of p.variants) {
      assert.equal(catalog[v.id].manualReview, true);
      assert.equal(catalogSnapshot(v.id), [v.cents, v.variant, v.sync, v.file, v.fileType].join(':'));
      assert.equal(v.id.startsWith('sticker-'), p.group === 'Satin sticker');
      assert.equal(getTaxCode(v.id), ({
        'Art print': 'txcd_99999999', 'Satin sticker': 'txcd_99999999',
        Tote: 'txcd_30060001', 'Dad hat': 'txcd_30060006', Beanie: 'txcd_30060006',
      })[p.group] ?? 'txcd_30011000');
    }
  }
  assert.deepEqual(['tee-m','hoodie-m','sticker-3'].map(id => catalog[id].cents), [2900,5500,700]);
});

test('mixed paid cart produces one reviewable draft, never an automatic confirmation', async () => {
  const db = createTestD1();
  const env = baseEnv(db);
  const original = liveSession();
  const hat = catalog['sd01-aguja'];
  const sess = {
    ...original,
    metadata: { ...original.metadata, item_1: 'sd01-aguja:1', catalog_snapshot_1: catalogSnapshot('sd01-aguja') },
  };
  sess.amount_subtotal += hat.cents;
  sess.amount_total += hat.cents;
  const charge = sess.payment_intent.latest_charge;
  charge.amount = charge.amount_captured = sess.amount_total;
  const raw = JSON.stringify({ id: 'evt_mixed', livemode: true, type: 'checkout.session.completed', data: { object: { id: sess.id } } });
  const req = () => new Request('https://live.example/api/stripe-webhook', {
    method: 'POST', headers: { 'Stripe-Signature': sign(raw, env.STRIPE_LIVE_WEBHOOK_SECRET) }, body: raw,
  });
  let order;
  const posts = [];
  const fake = async (url, opts) => {
    if (url.includes('stripe.com')) return Response.json(sess);
    if (url.includes('/shipping/rates')) return Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });
    if (opts.method === 'POST') posts.push(url);
    if (url.endsWith('/orders?confirm=false')) {
      const draft = JSON.parse(opts.body);
      assert.deepEqual(draft.items.map(i => i.sync_variant_id), [catalog['tee-m'].sync, hat.sync]);
      order = { ...draft, id: 881, status: 'draft', items: [
        { ...draft.items[0], variant_id: 4017, files: [{ type: 'default', id: APPROVED_ARTWORK_FILE_ID, status: 'ok' }] },
        { ...draft.items[1], variant_id: hat.variant, files: [{ type: hat.fileType, id: hat.file, status: 'ok' }],
          options: [{ id: 'embroidery_type', value: 'flat' }, { id: 'thread_colors_front_large', value: ['#FFFFFF','#CC3333'] }] },
      ] };
    }
    return order ? Response.json({ result: order }) : new Response('', { status: 404 });
  };
  for (const expected of ['tanda_manual_review', 'artwork_changed', 'catalog_changed']) {
    const res = await handleLive(req(), env, fake);
    assert.equal(res.status, 202);
    assert.equal((await res.json()).code, expected);
    if (expected === 'tanda_manual_review') {
      order.items[1].options[1].value.pop();
      assert.equal(draftReview([{id:'sd01-aguja',quantity:1}], [order.items[1]]).review, 'artwork_changed');
      order.items[1].files[0].id = 42;
    } else sess.metadata.catalog_snapshot_1 += ':changed';
  }
  assert.deepEqual(posts, ['https://api.printful.com/orders?confirm=false']);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM order_events WHERE outcome='review_required'").get().n, 3);
});

const nuevo = Object.entries(catalog).filter(([,v])=>v.ruido);
const artOf = p => ({
  id:p.sync, sync_variant_id:p.sync, variant_id:p.variant, external_id:p.reference,
  currency:'USD', retail_price:(p.cents/100).toFixed(2), synced:true, availability_status:'active',
  files:p.panels.map(([type,id])=>({type,id,status:'ok'})),
  options:p.threads.map(([id,value])=>({id,value:Array.isArray(value)?[...value]:value})),
});

test('private variant parity, proof exclusions, two-sided art, thread colors and manual review', () => {
  const cards=JSON.parse(readFileSync(new URL('../../src/data/sinTantoRuido.json',import.meta.url)));
  assert.equal(cards.length,86);
  assert.equal(nuevo.length,484);
  assert.equal(nuevo.filter(([,p])=>p.proofHold).length,0);
  assert.equal(nuevo.filter(([,p])=>p.exceptionBps).length,92);
  for(const card of cards) for(const {id,cents,available} of card.variants) {
    if(!available){assert.equal(catalog[id],undefined);continue;}
    const p=catalog[id],cart=[{id,quantity:1}];
    assert.equal(p.cents,cents);
    assert.equal(p.manualReview,true);
    assert.equal(p.proofHold,['26','27','28','29','30','50'].includes(card.number));
    const draft={...artOf(p),quantity:1};
    assert.equal(draftReview(cart,[draft]).review,'sin_tanto_ruido_manual_review');
    if(p.setup){
      const color=draft.options.find(o=>o.id.startsWith('thread_colors')&&o.value.length);
      color.value.pop();
      assert.equal(draftReview(cart,[draft]).review,'artwork_changed');
    }
    draft.files[0].type='unexpected';
    assert.equal(draftReview(cart,[draft]).review,'artwork_changed');
  }
});
const reqFor=(id,quantity=1,street=true)=>new Request('https://live.example/api/checkout',{
  method:'POST',headers:{origin:'https://santodesmother.com','content-type':'application/json','CF-Connecting-IP':'203.0.113.10'},
  body:JSON.stringify({destination:{state:'AZ',zip:'85003',...(street?{city:'Phoenix',address1:'2 Example Road'}:{})},items:[{id,quantity,cents:1}]}),
});
function fixtureFor(p,{production=1000,alter=()=>{},onForm=()=>{},onQuote=()=>{}}={}){
  return async (url,opts)=>{
    if(url.endsWith('/shipping/rates'))return Response.json({result:[{id:'STANDARD',currency:'USD',rate:'4.95'}]});
    if(url.endsWith('/store/products/'+p.productId)){
      const variant=artOf(p);alter(variant);
      return Response.json({code:200,result:{sync_product:{id:p.productId},sync_variants:[variant]}});
    }
    if(url.endsWith('/orders/estimate-costs')){
      const body=JSON.parse(opts.body);
      assert.ok(body.recipient.city && body.recipient.address1);
      onQuote(body);
      assert.equal(body.items[0].sync_variant_id,p.sync);
      assert.equal(body.items[0].retail_price,(p.cents/100).toFixed(2));
      return Response.json({code:200,result:{costs:{total:(production+495+100)/100,shipping:4.95,subtotal:production/100,tax:1,currency:'USD'}}});
    }
    assert.equal(url,'https://api.stripe.com/v1/checkout/sessions');
    onForm(opts.body);
    return Response.json({livemode:true,url:'https://checkout.stripe.com/c/pay/cs_live_fixture'});
  };
}
test('private release switch, approved prices and prepayment cost, stock and artwork checks',async()=>{
  const env=baseEnv(createTestD1());
  const [id,p]=nuevo.find(([,v])=>v.title.includes('Chile basketball jersey')&&v.title.endsWith('4XL'));
  const block=async()=>assert.fail('network must be blocked');
  assert.equal((await handleLive(reqFor(id),env,block)).status,409);
  env.SD_RUIDO_RELEASE='enabled';
  assert.equal((await handleLive(reqFor(id,1,false),env,block)).status,400);
  assert.equal((await handleLive(reqFor('str-26-unreleased'),env,block)).status,400);
  for(const alter of [v=>v.retail_price='54.00',v=>v.availability_status='out_of_stock',v=>v.files.pop()]){
    assert.equal((await handleLive(reqFor(id),env,fixtureFor(p,{alter}))).status,409);
  }
  assert.equal((await handleLive(reqFor(id),env,fixtureFor(p,{production:5500}))).status,409);
  let form;
  assert.equal((await handleLive(reqFor(id),env,fixtureFor(p,{onForm:x=>form=x}))).status,200);
  assert.equal(form.get('line_items[0][price_data][unit_amount]'),'6200');
  assert(!form.toString().includes('Washington'));
  assert.equal(form.get('metadata[catalog_snapshot_0]'),catalogSnapshot(id));
  assert.equal(form.get('automatic_tax[enabled]'),'true');
});
test('approved low-margin sizes do not waive the minimum for other sizes or carts',async()=>{
  const env={...baseEnv(createTestD1()),SD_RUIDO_RELEASE:'enabled'};
  for(const [label,expected] of [['3XL',200],['2XL',409]]){
    const [id,p]=nuevo.find(([id,p])=>id.startsWith('str-01-')&&p.title.endsWith(label));
    assert.equal((await handleLive(reqFor(id),env,fixtureFor(p,{production:label==='3XL'?2250:2328}))).status,expected);
    if(label==='2XL')assert.equal((await handleLive(reqFor(id),env,fixtureFor(p,{production:2327}))).status,200);
    assert.equal((await handleLive(reqFor(id),env,fixtureFor(p,{production:2950}))).status,409);
    assert.equal((await handleLive(reqFor(id,2),env,fixtureFor(p,{production:5100}))).status,409);
  }
});
test('simulated paid session rechecks destination and holds changed costs before any draft',async()=>{
  const env=baseEnv(createTestD1()),sess=liveSession();
  const [id,p]=nuevo.find(([id,p])=>id.startsWith('str-16-')&&p.title.endsWith('XL'));
  sess.metadata.item_0=id+':1';sess.metadata.catalog_snapshot_0=catalogSnapshot(id);
  sess.amount_subtotal=p.cents;sess.amount_total=p.cents+495+260;
  const raw=JSON.stringify({id:'evt_ruido',livemode:true,type:'checkout.session.completed',data:{object:{id:sess.id}}});
  const req=()=>new Request('https://live.example/api/stripe-webhook',{method:'POST',headers:{'Stripe-Signature':sign(raw,env.STRIPE_LIVE_WEBHOOK_SECRET)},body:raw});
  let production=6800,posts=0,order,checks=0;
  const fake=async(url,opts)=>{
    if(url.includes('stripe.com'))return Response.json(sess);
    if(url.includes('/orders/@'))return order?Response.json({result:order}):new Response('',{status:404});
    if(url.endsWith('/orders?confirm=false')){
      posts++;
      order={...JSON.parse(opts.body),id:932,status:'draft',items:[{...artOf(p),quantity:1}]};
      return Response.json({result:order});
    }
    return fixtureFor(p,{production,onQuote:body=>{assert.equal(body.recipient.city,'Phoenix');checks++}})(url,opts);
  };
  assert.equal((await (await handleLive(req(),env,fake)).json()).code,'ruido_manual_check');
  assert.equal(posts,0);
  production=2850;
  for(let i=0;i<2;i++) assert.equal((await (await handleLive(req(),env,fake)).json()).code,'sin_tanto_ruido_manual_review');
  assert.equal(posts,1);assert.equal(checks,2);
});

test('all 25 approved changes reach Checkout and stale Printful prices are blocked',async()=>{
  const changes = {
    'str-01-6b26be032457d7': [3400, 3600],
    'str-11-6b26d0e45b3e16': [5700, 5900],
    'str-11-6b26d2a54b7ca4': [6000, 6200],
    'str-11-6b26d2a54b7cc4': [6300, 6500],
    'str-11-6b26d2a54b7ce1': [6600, 6800],
    'str-12-6b26d0e3a67189': [5700, 5900],
    'str-12-6b26d2a4453158': [6000, 6200],
    'str-13-6b26d0e308ad19': [4400, 4600],
    'str-13-6b26d2a369e026': [5700, 5800],
    'str-23-6b26c4f8e4fce8': [4800, 5000],
    'str-34-6b26cc7aef6562': [3800, 4000],
    'str-34-6b26d22a981f71': [4100, 4300],
    'str-42-6b26c8e805d128': [4700, 4900],
    'str-43-6b26c6e0a0da16': [3900, 4100],
    'str-44-6b26c6e01249b7': [3900, 4200],
    'str-45-6b26d05e740527': [2000, 2200],
    'str-02-6b26be947130d4': [3400, 3600],
    'str-03-6b26bf6c1f2546': [3400, 3600],
    'str-04-6b26bf6d579d06': [3400, 3600],
    'str-05-6b26bf6ac6dad7': [3400, 3600],
    'str-06-6b26c05065b561': [3400, 3600],
    'str-07-6b26c0527c6223': [3400, 3600],
    'str-08-6b26c054f3b605': [3400, 3600],
    'str-09-6b26c0bcc84355': [3400, 3600],
    'str-10-6b26c053a9e2a3': [3400, 3600],
  };
  assert.equal(Object.keys(changes).length,25);
  for(const [id,[oldPrice,newPrice]] of Object.entries(changes)){
    const env={...baseEnv(createTestD1()),SD_RUIDO_RELEASE:'enabled'};
    const p=catalog[id];
    assert.equal(p.cents,newPrice);
    assert.equal(p.exceptionBps,0);
    const stale=fixtureFor(p,{alter:v=>v.retail_price=(oldPrice/100).toFixed(2),onForm:()=>assert.fail('stale price reached payment')});
    assert.equal((await handleLive(reqFor(id),env,stale)).status,409);
    let form;
    const response=await handleLive(reqFor(id),env,fixtureFor(p,{onForm:f=>form=f}));
    assert.equal(response.status,200,id);
    assert.equal(form.get('line_items[0][price_data][unit_amount]'),String(newPrice));
    assert.equal(form.get('metadata[catalog_snapshot_0]'),catalogSnapshot(id));
    assert.equal(form.get('metadata[item_0]'),id+':1');
    assert.equal(form.get('automatic_tax[enabled]'),'true');
    env.ORDER_EVENTS.raw.close();
  }
});
test('adult tee price ladder preserves approved exceptions and all six proof holds fail before network',async()=>{
  for(const [size,price] of [['2XL',3600],['3XL',3400],['4XL',3800]]){
    const items=nuevo.filter(([id,v])=>/^str-(0[1-9]|10)-/.test(id)&&v.title.endsWith('— '+size));
    assert.equal(items.length,10);
    for (const [,v] of items){
      assert.equal(v.cents,price);
      assert.equal(Boolean(v.exceptionBps),size!=='2XL');
    }
  }
  const env={...baseEnv(createTestD1()),SD_RUIDO_RELEASE:'enabled'};
  for(const number of ['26','27','28','29','30','50']){
    const prefix=(number==='50'?'sticker-':'')+'str-'+number+'-';
    assert(!nuevo.some(([k])=>k.startsWith(prefix)));
    const id=prefix+'unreleased';
    let calls=0;
    const response=await handleLive(reqFor(id),env,async()=>{calls++;throw Error('no network')});
    assert.equal(response.status,400,id);
    assert.equal(calls,0);
  }
  env.ORDER_EVENTS.raw.close();
});

test('2XL tee replay uses the revised amount, queues manual review and never confirms a draft',async()=>{
  const db=createTestD1(),env=baseEnv(db),session=liveSession();
  const id='str-01-6b26be032457d7',p=catalog[id];
  // Synthetic session at the amount checked in the sandbox. All providers are mocked.
  session.amount_subtotal=3600;
  session.amount_total=4095;
  session.total_details.amount_tax=0;
  Object.assign(session.payment_intent.latest_charge,{amount:4095,amount_captured:4095});
  Object.assign(session.metadata,{item_0:id+':1',catalog_snapshot_0:catalogSnapshot(id),quoted_zip:'85003'});
  Object.assign(session.collected_information.shipping_details.address,{postal_code:'85003',line1:'2 Example Road'});
  let draft,posts=0,confirmations=0;
  const fake=async(url,opts)=>{
    if(url.startsWith('https://api.stripe.com/v1/checkout/sessions/'))return Response.json(session);
    if(url.includes('/orders/@'))return draft?Response.json({result:draft}):new Response('',{status:404});
    if(url.endsWith('/orders?confirm=false')){
      posts++;
      const body=JSON.parse(opts.body);
      assert.equal(body.items[0].sync_variant_id,p.sync);
      draft={...body,id:981,status:'draft',items:[{...artOf(p),quantity:1}]};
      return Response.json({result:draft});
    }
    if(url.includes('/confirm')||url.includes('confirm=true'))confirmations++;
    if(url.endsWith('/orders/estimate-costs')){
      assert.equal(JSON.parse(opts.body).items[0].retail_price,'36.00');
      return Response.json({code:200,result:{costs:{currency:'USD',total:27.27,shipping:5.35,tax:1.83,subtotal:20.09}}});
    }
    return fixtureFor(p)(url,opts);
  };
  for(const eventId of ['evt_tee_2XL','evt_tee_2XL','evt_tee_2XL_retry']){
    const raw=JSON.stringify({id:eventId,livemode:true,type:'checkout.session.completed',data:{object:{id:session.id}}});
    const req=new Request('https://live.example/api/stripe-webhook',{method:'POST',headers:{'Stripe-Signature':sign(raw,env.STRIPE_LIVE_WEBHOOK_SECRET)},body:raw});
    const result=await handleLive(req,env,fake);
    assert.equal(result.status,202);
    assert.equal((await result.json()).code,'sin_tanto_ruido_manual_review');
  }
  assert.equal(posts,1);
  assert.equal(confirmations,0);
  assert.equal(db.raw.prepare("SELECT COUNT(DISTINCT draft_id) n FROM order_events WHERE outcome='review_required' AND reason='sin_tanto_ruido_manual_review'").get().n,1);
  db.raw.close();
});

test('Tu Lugar Sigue Aquí keeps prices, sizes, artwork and manual review aligned', async () => {
  const { couponAllowed } = await import('../src/offer-policy.mjs');
  const pieces = nuevo.filter(([,p]) => p.reference.startsWith('sd-tl-'));
  assert.equal(pieces.length,14);
  const seen = new Set();
  for (const [id,p] of pieces) {
    const tee = p.productId === 511388784;
    const cap = p.productId === 511388838;
    const size = p.reference.split('-').at(-1);
    seen.add(p.sync);
    assert.equal(p.cents, tee ? ({'2xl':3600,'3xl':3900,'4xl':4200}[size] ?? 3400) : cap ? 3900 : 5400);
    assert.deepEqual(p.panels, tee ? [['back',1153065475]] : [['default',cap ? 1153065437 : size==='s' ? 1153065461 : 1153065451]]);
    assert.equal(couponAllowed([{id,quantity:1}]), !tee);
    assert.equal(getTaxCode(id), cap ? 'txcd_30060006' : 'txcd_30011000');
    assert.equal(p.manualReview, true);
    assert.equal(p.exceptionBps, 0);
    const env={...baseEnv(createTestD1()),SD_RUIDO_RELEASE:'enabled'};
    let form;
    const res=await handleLive(reqFor(id),env,fixtureFor(p,{onForm:f=>form=f}));
    assert.equal(res.status,200,id);
    assert.equal(form.get('line_items[0][price_data][unit_amount]'),String(p.cents));
    assert.equal(form.get('metadata[catalog_snapshot_0]'),catalogSnapshot(id));
    env.ORDER_EVENTS.raw.close();
  }
  assert.equal(seen.size,14);
});
