import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { digest, random, seconds, sid } from './session.mjs';
import { authRequest } from './passkey.mjs';
import { privateRoute } from './guard.mjs';
import { activity, counts, storefront } from './activity.mjs';
import { group, snapshot, financials } from './orders.mjs';
import { deriveExternalId } from '../src/fulfillment.mjs';

const session = 'cs_live_syntheticTEST123',
  key = await deriveExternalId(session);
const env = {
  OPS_ORIGIN: 'https://example.invalid',
  ADMIN_API_TOKEN: 'fixture-only',
  SHOP_METRICS: 'enabled',
  STRIPE_LIVE_SECRET_KEY: 'rk_live_synthetic_fixture',
  PRINTFUL_API_KEY: 'synthetic',
};
function db() {
  const sqlite = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir)
    .filter((s) => s.endsWith('.sql'))
    .sort())
    sqlite.exec(readFileSync(new URL(file, dir), 'utf8'));
  return {
    sqlite,
    prepare(sql) {
      function stmt(...args) {
        const t = sqlite.prepare(sql);
        return {
          bind: stmt,
          all: () => ({ results: t.all(...args) }),
          first: () => t.get(...args),
          run: () => t.run(...args),
        };
      }
      return stmt();
    },
  };
}
function authDb() {
  const store = db();
  store.sqlite.exec(readFileSync(new URL('./auth.sql', import.meta.url), 'utf8'));
  return store;
}
const valid = random();
const expired = random(),
  stranger = random();
env.AUTH = authDb();
env.AUTH.sqlite
  .exec(`INSERT INTO pairings VALUES('device','fixture',0,'PAIRED',1,2),('unknown','fixture',0,'OTHER',1,2);
  INSERT INTO owner VALUES(1,'device')`);
for (const [token, id, ttl] of [
  [valid, 'device', 900],
  [expired, 'device', -1],
  [stranger, 'unknown', 900],
]) {
  env.AUTH.sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token), id, seconds() + ttl);
}
const req = (token = valid, path = '/ops/snapshot', method = 'GET', headers = {}) =>
  new Request(env.OPS_ORIGIN + path, {
    method,
    headers: { Cookie: sid + '=' + token, ...headers },
  });
const route = (r, e = env) => privateRoute(r, e, { '/ops/': ['desk', 'text/html'] });
test('deny unpaired, expired, wrong origin and unconfigured sessions', async () => {
  for (const token of ['', valid + 'z', expired, stranger, random()])
    assert.equal((await route(req(token, '/ops/'))).status, 403);
  assert.equal((await route(req(), { ...env, AUTH: null })).status, 403);
  assert.equal(
    (await route(req(valid, '/ops/', 'GET', { 'Sec-Fetch-Site': 'cross-site' }))).status,
    403,
  );
  assert.equal(
    (await route(req(valid, '/ops/snapshot', 'GET', { Origin: 'https://other.invalid' }))).status,
    403,
  );
  assert.equal((await route(req(valid, '/ops/', 'POST'))).status, 405);
  const res = await route(req(valid, '/ops/'));
  assert.equal(await res.text(), 'desk');
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});
test('read-only authenticated feed joins provider IDs, groups retries and hides raw IDs', async () => {
  const store = db(),
    e = { ...env, ORDER_EVENTS: store };
  const insert = store.sqlite.prepare(
    'INSERT INTO order_events(session_id,event_id,outcome,reason,draft_id) VALUES(?,?,?,?,?)',
  );
  for (let i = 0; i < 2; i++) insert.run(session, 'evt_sensitive', 'received', null, null);
  insert.run(session, 'evt_sensitive', 'draft', null, '100');
  insert.run(session, 'evt_sensitive', 'review_required', 'sin_tanto_ruido_manual_review', '100');
  const feed = await snapshot(e);
  assert.equal(feed.rows[0].status, 'Manual approval');
  assert.equal(feed.rows[0].retries, 1);
  assert.equal(feed.rows[0].events.length, 4);
  insert.run(key, 'pf_test', 'printful_shipped', 'contact private@example.invalid', '100');
  const res = await route(req(), e);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.rows.length, 1);
  assert.equal(data.rows[0].status, 'Shipped');
  assert.doesNotMatch(JSON.stringify(data), /cs_live_|@|evt_sensitive|fixture-only/);
  assert.equal((await route(req(valid, '/ops/finance?key=other'), e)).status, 400);
  assert.equal((await route(req(), { ...e, ADMIN_API_TOKEN: '' })).status, 503);
  assert.equal(store.sqlite.prepare('SELECT COUNT(*) n FROM order_events').get().n, 5);
});
test('each feed limit independently exposed, claims and provider-only holds survive', async () => {
  const events = Array.from({ length: 50 }, (_, id) => ({
    id,
    session_id: key,
    event_id: 'x' + id,
    outcome: 'printful_hold',
    created_at: '2026-11-01',
  }));
  const claims = Array.from({ length: 50 }, (_, i) => ({
    session_id: session + i,
    external_id: key,
    claimed_at: '2026-12-01',
  }));
  const result = await group({
    recent_events: events,
    review_required: events,
    confirmation_claims: claims,
  });
  assert.equal(result.caps.length, 3);
  assert.equal(result.rows.length, 51);
  assert.equal(result.rows.find((x) => x.key === key).events.length, 50);
  assert.ok(result.rows.every((x) => x.status === 'Exception'));
  assert.ok(result.rows[0].risks.includes('check_confirmation_claim'));
});
function prices({ change = {}, supplier = {}, fee = true, risks = [] } = {}) {
  const charge = {
    paid: true,
    currency: 'usd',
    amount: 4423,
    amount_refunded: 0,
    balance_transaction: fee ? { amount: 4423, fee: 168, currency: 'usd' } : null,
    ...change,
  };
  const payment = {
    id: session,
    status: 'complete',
    payment_status: 'paid',
    livemode: true,
    currency: 'usd',
    amount_total: 4423,
    customer_email: 'secret@example.invalid',
    total_details: { amount_tax: 328, amount_shipping: 495 },
    payment_intent: { latest_charge: charge },
    metadata: { item_0: 'str-01-6b26be032457d7:1' },
  };
  const pf = {
    id: 100,
    external_id: key,
    status: 'fulfilled',
    costs: { total: '28.00', currency: 'USD' },
    ...supplier,
  };
  return financials({ key, drafts: ['100'], risks, events: [] }, session, env, async (url, config) => {
    assert.equal(config.method, 'GET');
    assert.equal(config.redirect, 'manual');
    if (new URL(url).hostname === 'api.stripe.com') return Response.json(payment);
    assert.equal(url, 'https://api.printful.com/orders/@' + key);
    return Response.json({ code: 200, result: pf });
  });
}
test('actual fees, shipping, supplier total and buyer tax counted once', async () => {
  const m = await prices();
  assert.equal(m.basis, 'Reported');
  assert.equal(m.revenue, 4095);
  assert.equal(m.profit, 1127);
  assert.equal(m.margin, 1127 / 4095);
  assert.equal(m.below, false);
  assert.doesNotMatch(JSON.stringify(m), /secret@/);
});
test('estimated gross card fee, draft and sub-25% flags', async () => {
  const m = await prices({
    fee: false,
    supplier: { status: 'draft', costs: { total: '32.00', currency: 'USD' } },
  });
  assert.equal(m.fee, 158);
  assert.equal(m.profit, 737);
  assert.equal(m.below, true);
  assert.equal(m.basis, 'Estimate');
  assert.equal((await prices({ supplier: { status: 'draft' } })).basis, 'Estimate');
});
test('uncertain, disputed and refunded costs excluded, never assigned zero', async () => {
  for (const p of [
    { risks: ['artwork_changed'] },
    { supplier: { id: 101 } },
    { supplier: { external_id: 'wrong' } },
    { supplier: { status: 'failed' } },
    { supplier: { costs: { total: null } } },
    { change: { amount_refunded: 1 } },
    { change: { disputed: true } },
    { change: { currency: 'eur' } },
  ]) {
    const m = await prices(p);
    assert.equal(m.basis, 'Unverified');
    assert.equal(m.profit, undefined);
  }
});
test('only permitted events, bounded inputs and verified product IDs increment counters', async () => {
  const e = { ...env, ORDER_EVENTS: db() };
  const send = (body, headers = {}) =>
    activity(
      new Request('https://example.invalid/api/activity', {
        method: 'POST',
        body,
        headers: { Origin: storefront, ...headers },
      }),
      e,
    );
  for (const body of [
    'purchase',
    'add_to_cart|bad',
    'page_view|address',
    'view_item|__proto__',
    'page_view|bad|test',
  ])
    assert.equal((await send(body)).status, 400);
  assert.equal((await send('x'.repeat(140))).status, 413);
  for (const h of [{ 'Sec-GPC': '1' }, { DNT: '1' }, { Origin: 'https://other.invalid' }])
    assert.equal((await send('page_view', h)).status, 403);
  for (let i = 0; i < 60; i++) assert.equal((await send('add_to_cart|tee-m')).status, 204);
  assert.equal((await send('page_view')).status, 429);
  const list = await counts(e.ORDER_EVENTS);
  assert.equal(list.length, 1);
  assert.equal(list[0].hits, 60);
  assert.equal(list[0].title, 'Sacred Heart T-Shirt — M');
});
test('browser finance route only uses a matched order, never trusts request IDs or client amounts', async () => {
  const store = db(),
    e = { ...env, ORDER_EVENTS: store };
  store.sqlite
    .prepare('INSERT INTO order_events(session_id,event_id,outcome,draft_id) VALUES(?,?,?,?)')
    .run(session, 'evt_fixture', 'draft', '100');
  let calls = 0;
  const request = async (url, options) => {
    calls++;
    assert.equal(options.method, 'GET');
    assert.equal(new URL(url).pathname, '/v1/checkout/sessions/' + session);
    return Response.json({ id: session, livemode: false, customer_details: { name: 'Hidden' } });
  };
  const http = (path) => privateRoute(req(valid, path), e, {}, request);
  const wrong = await http('/ops/finance?key=sd-' + 'a'.repeat(28));
  assert.equal(wrong.status, 400);
  assert.equal(calls, 0);
  const result = await http('/ops/finance?key=' + key + '&revenue=1234567');
  assert.equal(calls, 1);
  assert.deepEqual(await result.json(), [{ key, basis: 'Unverified', note: 'Payment unavailable' }]);
});
const auth = (target, params, e = env, headers = {}) =>
  authRequest(
    new Request(e.OPS_ORIGIN + '/auth/' + target, {
      method: 'POST',
      headers: { Origin: e.OPS_ORIGIN, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(params),
    }),
    e,
  );
test('registration is closed by default and stays closed after owner pinning', async () => {
  const e = { ...env, AUTH: authDb() };
  assert.equal((await auth('options', { kind: 'create' }, e)).status, 403);
  e.AUTH.sqlite.exec('INSERT INTO enrollment VALUES(1,unixepoch()+7200)');
  const response = await auth('options', { kind: 'create' }, e);
  const data = await response.json();
  assert.equal(data.opts.authenticatorSelection.userVerification, 'required');
  assert.equal(data.opts.rp.id, 'example.invalid');
  const cookie = response.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await auth('verify', { id: 'fixture' }, e, { Cookie: cookie })).status, 403);
  assert.equal(e.AUTH.sqlite.prepare('SELECT count(*) n FROM challenges').get().n, 0);
  assert.equal(e.AUTH.sqlite.prepare('SELECT count(*) n FROM owner').get().n, 0);
  assert.equal((await auth('options', { kind: 'create' })).status, 403);
  assert.equal(
    (await auth('options', { kind: 'login' }, env, { Origin: 'https://other.invalid' })).status,
    403,
  );
});
test('session cookie is revoked server-side on logout', async () => {
  const value = random();
  env.AUTH.sqlite
    .prepare('INSERT INTO sessions VALUES(?,?,?)')
    .run(digest(value), 'device', seconds() + 120);
  assert.equal((await route(req(value, '/ops/'))).status, 200);
  const response = await auth('logout', {}, env, { Cookie: sid + '=' + value });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.equal((await route(req(value, '/ops/'))).status, 403);
});
import metrics from './metrics.mjs';
test('isolated Google tag bridge receives no form access or visitor link by default', async () => {
  const base = 'https://santo-desmadre-metrics.omar-seogears.workers.dev';
  const response = metrics.fetch(new Request(base + '/events/'));
  assert.match(
    response.headers.get('Content-Security-Policy'),
    /frame-ancestors https:\/\/santodesmother.com/,
  );
  assert.doesNotMatch(await response.text(), /googletagmanager.com/);
  assert.equal(metrics.fetch(new Request(base + '/events/?address=fixture')).status, 403);
  assert.equal(
    metrics.fetch(new Request(base + '/bridge.js', { headers: { 'Sec-GPC': '1' } })).status,
    403,
  );
  assert.equal(metrics.fetch(new Request(base + '/ops/')).status, 404);
});
