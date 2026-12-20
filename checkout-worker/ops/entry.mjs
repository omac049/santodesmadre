import { WorkerEntrypoint } from 'cloudflare:workers';
import { handleLive } from '../src/live.mjs';
import { activity } from './activity.mjs';
import { privateRoute } from './guard.mjs';
import html from './desk.html';
import css from './desk.css.txt';
import js from './desk.txt';

const assets = {
  '/ops/': [html, 'text/html'],
  '/ops/desk.css': [css, 'text/css'],
  '/ops/desk.js': [js, 'text/javascript'],
};
// Named service entrypoint only. Never expose dashboard assets or reads on checkout's public route.
export class Operations extends WorkerEntrypoint {
  async fetch(req) {
    return privateRoute(req, this.env, assets);
  }
}
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (path === '/api/activity')
      return activity(req, env).catch(() => new Response(null, { status: 503 }));
    return handleLive(req, env);
  },
  async scheduled(_event, env) {
    if (env.SHOP_METRICS === 'enabled')
      await env.ORDER_EVENTS.prepare(
        "DELETE FROM shop_activity WHERE day < date('now','-89 days')",
      ).run();
  },
};
