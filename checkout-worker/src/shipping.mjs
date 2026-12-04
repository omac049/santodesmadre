import { catalog } from './catalog.mjs';

const states = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
const UPSTREAM_TIMEOUT_MS = 10_000;

export function withTimeout(init = {}) {
  if (init.signal || typeof AbortSignal?.timeout !== 'function') return init;
  return { ...init, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) };
}

export function validateDestination(value) {
  if (!value || typeof value !== 'object') return null;
  const state = typeof value.state === 'string' ? value.state.trim().toUpperCase() : '';
  const rawZip = typeof value.zip === 'string' ? value.zip.trim() : '';
  const zipMatch = /^(\d{5})(?:-\d{4})?$/.exec(rawZip);
  if (!states.has(state) || !zipMatch) return null;
  return { state, zip: zipMatch[1] };
}

export async function getShippingQuote(items, destination, token, request = fetch) {
  const normalizedDestination = validateDestination(destination);
  if (!token || !normalizedDestination || !Array.isArray(items) || !items.length || items.length > 10) {
    throw new Error('Invalid quote request');
  }
  const seen = new Set();
  for (const item of items) {
    if (!item || typeof item.id !== 'string' || !Object.hasOwn(catalog, item.id) || seen.has(item.id) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 5) {
      throw new Error('Invalid quote request');
    }
    seen.add(item.id);
  }
  const response = await request('https://api.printful.com/shipping/rates', withTimeout({
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-PF-Store-Id': '19178238' },
    body: JSON.stringify({
      recipient: { country_code: 'US', state_code: normalizedDestination.state, zip: normalizedDestination.zip },
      items: items.map(item => ({ variant_id: catalog[item.id].variant, quantity: item.quantity })),
      currency: 'USD',
    }),
  }));
  if (!response.ok) {
    const err = new Error('Unable to quote shipping');
    err.status = response.status;
    err.transient = response.status === 429 || response.status >= 500;
    throw err;
  }
  const payload = await response.json();
  const standard = Array.isArray(payload.result) && payload.result.find(rate => rate.id === 'STANDARD' && rate.currency === 'USD');
  if (!standard || typeof standard.rate !== 'string' || !/^\d{1,4}\.\d{2}$/.test(standard.rate)) {
    throw new Error('Shipping rate unavailable');
  }
  const [dollars, cents] = standard.rate.split('.').map(Number);
  return { method: 'STANDARD', cents: dollars * 100 + cents };
}
