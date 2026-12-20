import { checkRateLimit } from '../src/rate-limit.mjs';
import { catalog } from '../src/catalog.mjs';
export const storefront = 'https://santodesmother.com';
const actions = new Set(['page_view', 'view_item', 'add_to_cart', 'begin_checkout', 'spotify_click']);
export async function activity(req, env) {
  const done = (status) =>
    new Response(null, {
      status,
      headers: {
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': storefront,
        Vary: 'Origin',
      },
    });
  if (
    req.method !== 'POST' ||
    req.headers.get('Origin') !== storefront ||
    req.headers.get('Sec-GPC') === '1' ||
    req.headers.get('DNT') === '1'
  )
    return done(403);
  if (env.SHOP_METRICS !== 'enabled' || !env.ORDER_EVENTS) return done(503);
  if (req.headers.get('Content-Type')?.split(';')[0] !== 'text/plain' || !req.body) return done(400);
  const reader = req.body.getReader();
  let raw = '';
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    if (raw.length + value.length > 128) {
      await reader.cancel();
      return done(413);
    }
    raw += new TextDecoder().decode(value);
  }
  const [action, product = '', extra] = raw.split('|');
  if (extra !== undefined || !actions.has(action)) return done(400);
  const item = action === 'view_item' || action === 'add_to_cart';
  if (item ? !Object.hasOwn(catalog, product) || catalog[product].proofHold : product !== '')
    return done(400);
  const { allowed } = await checkRateLimit(env.ORDER_EVENTS, {
    bucket: 'shop-activity',
    request: req,
    limit: 60,
  });
  if (!allowed) return done(429);
  await env.ORDER_EVENTS.prepare(
    `INSERT INTO shop_activity(day,action,product) VALUES(date('now'),?1,?2)
    ON CONFLICT(day,action,product) DO UPDATE SET hits=hits+1`,
  )
    .bind(action, product)
    .run();
  return done(204);
}
export async function counts(db) {
  const res = await db
    .prepare(
      `SELECT day,action,product,hits FROM shop_activity
    WHERE day BETWEEN date('now','-29 days') AND date('now') ORDER BY day DESC`,
    )
    .all();
  return res.results.map(({ day, action, product, hits }) => ({
    day,
    action,
    hits,
    title: product ? catalog[product]?.title || 'Retired variant' : '',
  }));
}
