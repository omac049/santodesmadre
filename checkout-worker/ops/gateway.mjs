import { authRequest, safeHeaders, sweep } from './passkey.mjs';
import { authorized, readCookie, sid } from './session.mjs';
import html from './login.html';
import css from './login.css.txt';
import js from './generated/login.txt';
const content = (body, type, status = 200) =>
  new Response(body, { status, headers: { ...safeHeaders, 'Content-Type': type + '; charset=utf-8' } });
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.origin !== env.OPS_ORIGIN) return content('Not found', 'text/plain', 404);
    if (url.pathname.startsWith('/auth/')) return authRequest(req, env);
    if (req.method !== 'GET') return content('Read only', 'text/plain', 405);
    if (url.pathname === '/login.css') return content(css, 'text/css');
    if (url.pathname === '/login.js') return content(js, 'text/javascript');
    if (url.pathname === '/login/' || url.pathname === '/pair/' || url.pathname === '/') {
      return content(
        html.replace('<body>', url.pathname === '/pair/' ? '<body data-mode="pair">' : '<body>'),
        'text/html',
      );
    }
    if (!url.pathname.startsWith('/ops/')) return content('Not found', 'text/plain', 404);
    if (!env.DESK || !(await authorized(req, env))) {
      if (url.pathname === '/ops/')
        return new Response(null, { status: 303, headers: { ...safeHeaders, Location: '/login/' } });
      return content('Sign in required', 'text/plain', 403);
    }
    const headers = new Headers({ Cookie: sid + '=' + readCookie(req, sid) });
    try {
      return await env.DESK.fetch(new Request(req.url, { headers, redirect: 'manual' }));
    } catch {
      return content('Unavailable', 'text/plain', 503);
    }
  },
  async scheduled(_event, env) {
    await sweep(env.AUTH);
  },
};
