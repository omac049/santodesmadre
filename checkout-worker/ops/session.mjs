import { createHash, randomBytes } from 'node:crypto';
export const seconds = () => Math.floor(Date.now() / 1000);
export const random = () => randomBytes(32).toString('base64url');
export const digest = (value) => createHash('sha256').update(value).digest('hex');
export const sid = '__Host-sd-session';
export const cookie = (name, value, ttl) =>
  name + '=' + value + '; HttpOnly; Secure; Path=/; SameSite=Strict; Max-Age=' + ttl;
export function readCookie(req, name) {
  const vals = (req.headers.get('cookie') || '')
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x.startsWith(name + '='));
  const val = vals.length === 1 ? vals[0].slice(name.length + 1) : '';
  return /^[A-Za-z0-9_-]{43}$/.test(val) ? val : '';
}
export async function authorized(req, env) {
  const o = env.OPS_ORIGIN,
    url = new URL(req.url),
    token = readCookie(req, sid);
  if (
    !token ||
    !env.AUTH ||
    url.origin !== o ||
    url.protocol !== 'https:' ||
    (req.headers.has('Origin') && req.headers.get('Origin') !== o) ||
    (req.headers.has('Sec-Fetch-Site') &&
      !['same-origin', 'none'].includes(req.headers.get('Sec-Fetch-Site')))
  )
    return false;
  try {
    return !!(await env.AUTH.prepare(
      'SELECT 1 AS ok FROM sessions s JOIN owner o ON s.id=o.id WHERE s.digest=?1 AND s.expires>?2',
    )
      .bind(digest(token), seconds())
      .first());
  } catch {
    return false;
  }
}
