// Run with PUBLIC_CHECKOUT_API set to the live store API origin, then review
// the US estimate diff before publishing. No orders, addresses or credentials.
import { writeFileSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { catalog } from '../checkout-worker/src/catalog.mjs';
import { minimum, RULE } from '../checkout-worker/src/offer-policy.mjs';
import { isSticker } from '../checkout-worker/src/shipping.mjs';

const endpoint = new URL('/api/shipping', process.env.PUBLIC_CHECKOUT_API);
assert.equal(endpoint.protocol, 'https:');
const items = new Map();
for (const [id, item] of Object.entries(catalog)) {
  if (item.cents < minimum && !isSticker(id)) items.set(item.variant, id);
}
assert(items.size > 0);
const cents = {};
for (const [variant, id] of items) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await delay(attempt ? 30000 : 2400);
    const res = await fetch(endpoint, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Origin: 'https://santodesmother.com' },
      body: JSON.stringify({ items: [{ id, quantity: 1 }], estimate: true, ruleset: RULE }),
      signal: AbortSignal.timeout(16000),
    });
    if (res.status === 429 || res.status >= 500) continue;
    assert.equal(res.status, 200);
    const v = await res.json();
    assert(v.estimate === true && v.currency === 'usd');
    assert(Number.isSafeInteger(v.shipping_cents) && v.shipping_cents > 0);
    cents[variant] = v.shipping_cents;
    break;
  }
  if (!cents[variant]) throw Error('No estimate for '+variant+'. Keeping the prior rates.');
}
const path = new URL('./us-shipping.json', import.meta.url);
const tmp = new URL('./us-shipping.json.tmp', import.meta.url);
const checked = new Date().toISOString().slice(0, 10);
writeFileSync(tmp, JSON.stringify({checked, cents}, null, 2)+'\n');
renameSync(tmp, path);
console.log('Updated', items.size, 'US standard estimates. Review before deployment.');
