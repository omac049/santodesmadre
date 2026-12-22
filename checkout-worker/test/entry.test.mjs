// Runs the deployed entry point itself, so removing the alert wiring fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Stand-ins for what Wrangler provides: the cloudflare:workers module and text imports.
const asModule = (source) => ({ format: 'module', shortCircuit: true, source });
registerHooks({
  resolve: (name, context, next) =>
    name === 'cloudflare:workers' ? { url: name, shortCircuit: true } : next(name, context),
  load(url, context, next) {
    if (url === 'cloudflare:workers') return asModule('export class WorkerEntrypoint {}');
    if (/\.(html|txt)$/.test(url))
      return asModule(`export default ${JSON.stringify(readFileSync(fileURLToPath(url), 'utf8'))}`);
    return next(url, context);
  },
});
const { default: worker } = await import('../ops/entry.mjs');

const ORDER = 'cs_live_entryorder1';
const OTHER = 'cs_live_otherorder1';
const SECRET = 'whsec_fixture';

function setup(t) {
  const raw = new DatabaseSync(':memory:');
  const dir = new URL('../migrations/', import.meta.url);
  for (const file of readdirSync(dir).sort()) raw.exec(readFileSync(new URL(file, dir), 'utf8'));
  const prepare = (sql, args = []) => ({
    bind: (...next) => prepare(sql, next),
    first: async () => raw.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: raw.prepare(sql).all(...args) }),
    run: async () => ({ success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }),
  });
  const mail = [];
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://api.resend.com/emails') {
      mail.push(JSON.parse(init.body));
      return Response.json({ id: 'm1' });
    }
    if (url.startsWith('https://api.printful.com/')) return new Response('', { status: 404 });
    // A paid session with no address, so the webhook stops for review before creating a draft.
    const id = /checkout\/sessions\/(cs_live_\w+)/.exec(url)[1];
    return Response.json({ id, livemode: true, payment_status: 'paid', amount_total: 3655, metadata: { item_0: 'tee-m:1' } });
  });
  const jobs = [];
  const env = {
    ORDER_EVENTS: { prepare: (sql) => prepare(sql) },
    STRIPE_LIVE_SECRET_KEY: 'sk_live_fixture',
    STRIPE_LIVE_WEBHOOK_SECRET: SECRET,
    PRINTFUL_API_KEY: 'fixture',
    RESEND_API_KEY: 're_fixture',
    ALERT_EMAIL_TO: 'owner@example.com',
  };
  const log = (id, age) =>
    raw.prepare(
      "INSERT INTO order_events (session_id, event_id, outcome, created_at) VALUES (?, 'evt_x', 'received', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?))",
    ).run(id, age);
  const webhook = async ({ secret = SECRET, type = 'checkout.session.completed', id = ORDER } = {}) => {
    const body = JSON.stringify({ id: 'evt_1', livemode: true, type, data: { object: { id } } });
    const stamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', secret).update(`${stamp}.${body}`).digest('hex');
    const res = await worker.fetch(
      new Request('https://live.example/api/stripe-webhook', {
        method: 'POST', body, headers: { 'Stripe-Signature': `t=${stamp},v1=${signature}` },
      }),
      env,
      { waitUntil: (job) => jobs.push(job) },
    );
    await Promise.all(jobs);
    return res;
  };
  return { raw, env, mail, log, webhook };
}

test('a paid order webhook emails about its own order only', async (t) => {
  const { raw, mail, log, webhook } = setup(t);
  log(OTHER, '-0 seconds'); // Another order whose webhook is still running.
  assert.equal((await webhook()).status, 202);
  assert.equal(mail.length, 1);
  assert.match(mail[0].subject, /^New order \$36\.55: has a problem$/);
  assert.deepEqual(raw.prepare('SELECT session_id FROM sd_order_alerts').all().map((r) => r.session_id), [ORDER]);
  await webhook();
  assert.equal(mail.length, 1);
});

test('forged and unrelated webhooks send nothing', async (t) => {
  const { mail, webhook } = setup(t);
  assert.equal((await webhook({ secret: 'wrong' })).status, 400);
  assert.equal((await webhook({ type: 'invoice.paid' })).status, 200);
  assert.equal(mail.length, 0);
});

test('alerts that are off or broken never affect the webhook', async (t) => {
  const { raw, env, mail, webhook } = setup(t);
  raw.exec('DROP TABLE sd_order_alerts');
  assert.equal((await webhook()).status, 202);
  env.ALERT_EMAIL_TO = '';
  assert.equal((await webhook()).status, 202);
  assert.equal(mail.length, 0);
});

test('only the alert schedule sends waiting alerts', async (t) => {
  const { env, mail, log } = setup(t);
  log(ORDER, '-3 minutes');
  await worker.scheduled({ cron: '17 8 * * *' }, env);
  assert.equal(mail.length, 0);
  await worker.scheduled({ cron: '*/10 * * * *' }, env);
  assert.equal(mail.length, 1);
});
