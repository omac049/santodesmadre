import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { handle } from '../src/index.mjs';

const env = { STRIPE_TEST_SECRET_KEY: 'sk_test_fixture', PRINTFUL_API_KEY: 'printful_fixture' };
const req = (body, origin = 'https://santodesmother.com', path = '/api/test-checkout') => new Request(`https://worker.example${path}`, { method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ destination: { state: 'AZ', zip: '85001' }, ...body }) });
const quote = () => Response.json({ result: [{ id: 'STANDARD', rate: '4.95', currency: 'USD' }] });

test('server prices control the session and checkout remains in test mode', async () => {
  let form;
  const response = await handle(req({ items: [{ id: 'tee-m', quantity: 2, cents: 1 }] }), env, async (url, options) => { if (url.includes('printful.com')) { const body=JSON.parse(options.body); assert.equal(body.items[0].variant_id, 4017); return quote(); } form = options.body; return Response.json({ livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_fixture' }); });
  assert.equal(response.status, 200);
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '2900');
  assert.equal(form.get('line_items[0][price_data][product_data][tax_code]'), 'txcd_30011000');
  assert.equal(form.get('line_items[0][quantity]'), '2');
  assert.equal(form.get('metadata[catalog_snapshot_0]'), '2900:4017:5687061277');
  assert.equal(form.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]'), '495');
  assert.equal(form.get('automatic_tax[enabled]'), 'true');
  const expiresAt = Number(form.get('expires_at'));
  const now = Math.floor(Date.now() / 1000);
  assert.ok(expiresAt >= now + 1700 && expiresAt <= now + 1900);
});
test('stickers use the physical goods tax category', async () => {
  let form;
  const response = await handle(req({ items: [{ id: 'sticker-3', quantity: 1 }] }), env, async (url, options) => {
    if (url.includes('printful.com')) return quote();
    form = options.body;
    return Response.json({ livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_fixture' });
  });
  assert.equal(response.status, 200);
  assert.equal(form.get('line_items[0][price_data][product_data][tax_code]'), 'txcd_99999999');
});
test('destination accepts lowercase state and ZIP+4 formatting', async () => {
  let sentRecipient;
  const response = await handle(req({ items: [{ id: 'tee-m', quantity: 1 }], destination: { state: ' az ', zip: '85001-1234' } }, undefined, '/api/test-shipping'), env, async (_url, options) => {
    sentRecipient = JSON.parse(options.body).recipient;
    return quote();
  });
  assert.equal(response.status, 200);
  assert.deepEqual(sentRecipient, { country_code: 'US', state_code: 'AZ', zip: '85001' });
});
test('rejects live keys, invalid carts, untrusted origins and live Stripe responses', async () => {
  let calls = 0; const fake = async (url) => { calls++; return url.includes('printful.com') ? quote() : Response.json({ livemode: true, url: 'https://checkout.stripe.com/' }); };
  assert.equal((await handle(req({ items: [{ id: 'tee-m', quantity: 1 }] }), { ...env, STRIPE_TEST_SECRET_KEY: 'sk_live_no' }, fake)).status, 503);
  assert.equal((await handle(req({ items: [{ id: 'toString', quantity: 1 }] }), env, fake)).status, 400);
  assert.equal((await handle(req({ items: [{ id: 'tee-m', quantity: 6 }] }), env, fake)).status, 400);
  assert.equal((await handle(req({ items: [{ id: 'tee-m', quantity: 1 }] }, 'https://example.com'), env, fake)).status, 403);
  assert.equal((await handle(req({ items: [{ id: 'tee-xs', quantity: 1 }] }), env, fake)).status, 400);
  assert.equal((await handle(req({ items: [{ id: 'tee-m', quantity: 1 }], destination: {state:'AZ',zip:'x'} }), env, fake)).status, 400);
  assert.equal(calls, 0);
  assert.equal((await handle(req({ items: [{ id: 'tee-m', quantity: 1 }] }), env, fake)).status, 502);
});
test('Worker entry point uses fetch even when Cloudflare supplies a context', async () => {
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => url.includes('printful.com') ? quote() : Response.json({ livemode: false, url: 'https://checkout.stripe.com/c/pay/cs_test_fixture' });
    const response = await worker.fetch(req({ items: [{ id: 'sticker-3', quantity: 1 }] }), env, { waitUntil() {} });
    assert.equal(response.status, 200);
  } finally { globalThis.fetch = previous; }
});
test('shipping quote returns only validated provider prices', async () => {
  const response = await handle(req({ items:[{id:'tee-m', quantity:1}] }, undefined, '/api/test-shipping'), env, async () => quote());
  assert.deepEqual(await response.json(), { shipping_cents:495, currency:'usd' });
  const failed = await handle(req({items:[{id:'tee-m',quantity:1}]}, undefined, '/api/test-shipping'), env, async () => Response.json({result:[{id:'STANDARD',rate:'-5.00',currency:'USD'}]}));
  assert.equal(failed.status, 502);
});
test('sticker-only orders ship for a flat rate without asking Printful', async () => {
  let calls = 0;
  const response = await handle(req({ items:[{id:'sticker-3', quantity:3}] }, undefined, '/api/test-shipping'), env, async () => { calls++; return quote(); });
  assert.deepEqual(await response.json(), { shipping_cents:199, currency:'usd' });
  assert.equal(calls, 0);
  const badZip = await handle(req({ items:[{id:'sticker-3', quantity:1}], destination:{state:'AZ',zip:'x'} }, undefined, '/api/test-shipping'), env, async () => quote());
  assert.equal(badZip.status, 400);
});
test('stickers added to apparel cost the flat sticker rate on top of the apparel quote', async () => {
  let quotedItems;
  const response = await handle(req({ items:[{id:'tee-m', quantity:1}, {id:'sticker-3', quantity:2}] }, undefined, '/api/test-shipping'), env, async (_url, options) => {
    quotedItems = JSON.parse(options.body).items;
    return quote();
  });
  assert.deepEqual(await response.json(), { shipping_cents:694, currency:'usd' });
  assert.deepEqual(quotedItems, [{ variant_id: 4017, quantity: 1 }]);
});
