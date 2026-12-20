import { authorized } from './session.mjs';
import { financials, snapshot } from './orders.mjs';
import { counts } from './activity.mjs';
const headers = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
const reply = (status, body, type = 'application/json') =>
  new Response(type === 'application/json' ? JSON.stringify(body) : body, {
    status,
    headers: { ...headers, 'Content-Type': type + '; charset=utf-8' },
  });
export async function privateRoute(req, env, assets, request = fetch) {
  if (req.method !== 'GET') return reply(405, { error: 'Read only' });
  if (!(await authorized(req, env))) return reply(403, { error: 'Admin sign-in required' });
  const url = new URL(req.url);
  const file = Object.hasOwn(assets, url.pathname) && assets[url.pathname];
  if (file) return reply(200, ...file);
  if (!['/ops/snapshot', '/ops/finance'].includes(url.pathname))
    return reply(404, { error: 'Not found' });
  try {
    const { sessions, ...data } = await snapshot(env);
    if (url.pathname === '/ops/snapshot') {
      const activity =
        env.SHOP_METRICS === 'enabled' ? await counts(env.ORDER_EVENTS).catch(() => null) : null;
      return reply(200, { ...data, activity, now: new Date().toISOString() });
    }
    const wanted = url.searchParams.getAll('key');
    if (!wanted.length || wanted.length > 4 || wanted.some((k) => !sessions.has(k)))
      return reply(400, { error: 'Refresh the feed' });
    const rows = data.rows.filter((r) => wanted.includes(r.key));
    const results = await Promise.all(
      rows.map((r) =>
        financials(r, sessions.get(r.key), env, request).catch(() => ({
          key: r.key,
          basis: 'Unverified',
          note: 'Provider unavailable',
        })),
      ),
    );
    return reply(200, results);
  } catch {
    return reply(503, { error: 'Order feed unavailable' });
  }
}
