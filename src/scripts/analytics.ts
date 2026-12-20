type Action = 'page_view' | 'view_item' | 'add_to_cart' | 'begin_checkout' | 'spotify_click';
type Line = { id: string; quantity: number; cents: number; name: string };
const root = document.querySelector<HTMLElement>('#sd-privacy');
const ga = root?.dataset.ga || '';
const origin = 'https://santodesmother.com';
const key = 'sd-analytics-v1';
const endpoint = 'https://santo-desmadre-checkout.omar-seogears.workers.dev/api/activity';
const blocked = () =>
  navigator.doNotTrack === '1' ||
  (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
let enabled = false;
const host = 'https://santo-desmadre-metrics.omar-seogears.workers.dev';
let frame: HTMLIFrameElement | undefined;
let ready = false;
const queue: unknown[] = [];
function allow() {
  if (!root || enabled || blocked() || location.origin !== origin) return;
  enabled = true;
  if (ga && !frame) {
    frame = document.createElement('iframe');
    frame.title = 'Optional analytics';
    frame.hidden = true;
    frame.referrerPolicy = 'no-referrer';
    frame.sandbox.add('allow-scripts', 'allow-same-origin');
    frame.src = host + '/events/';
    document.body.append(frame);
  }
  track('page_view');
}
window.addEventListener('message', (e) => {
  if (
    e.origin !== host ||
    !frame ||
    e.source !== frame.contentWindow ||
    e.data !== 'sd-ready' ||
    !enabled ||
    blocked()
  )
    return;
  ready = true;
  for (const data of queue.splice(0)) frame.contentWindow?.postMessage(data, host);
});
function stop() {
  enabled = false;
  queue.length = 0;
  ready = false;
  const previous = frame;
  frame = undefined;
  previous?.contentWindow?.postMessage({ event: 'stop' }, host);
  if (previous) setTimeout(() => previous.remove(), 100);
}
export function track(action: Action, lines: Line[] = []) {
  if (!enabled || blocked() || location.origin !== origin) return;
  try {
    const item = action === 'view_item' || action === 'add_to_cart';
    const body = item ? action + '|' + lines[0].id : action;
    void fetch(endpoint, {
      method: 'POST',
      body,
      keepalive: true,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    }).catch(() => {});
    if (frame) {
      const data = {
        event: action,
        path: location.pathname,
        items: lines.map(({ id, quantity, cents }) => ({ id, quantity, cents })),
      };
      if (ready) frame.contentWindow?.postMessage(data, host);
      else if (queue.length < 25) queue.push(data);
    }
  } catch {
    /* Analytics must never interrupt a customer action. */
  }
}
if (root && location.origin === origin) {
  const byId = (id: string) => document.getElementById('sd-' + id)!;
  const choices = byId('choices');
  const choose = (yes: boolean) => {
    try {
      localStorage.setItem(key, yes ? 'yes' : 'no');
    } catch {
      /* This page only. */
    }
    choices.hidden = true;
    if (yes) allow();
    else stop();
  };
  byId('options').onclick = () => {
    choices.hidden = !choices.hidden;
  };
  byId('no').onclick = () => choose(false);
  byId('yes').onclick = () => choose(true);
  if (blocked()) {
    byId('explain').textContent = 'Your browser privacy preference has disabled analytics.';
    byId('yes').hidden = true;
    byId('no').textContent = 'Close';
  } else {
    let saved = null;
    try {
      saved = localStorage.getItem(key);
    } catch {}
    if (saved === 'yes') allow();
    else if (saved !== 'no') choices.hidden = false;
  }
  addEventListener('storage', (e) => {
    if ((e.key === key || e.key === null) && e.newValue !== 'yes') stop();
  });
  document.addEventListener('click', (e) => {
    const a = (e.target as Element)?.closest('a');
    if (a?.hostname === 'open.spotify.com') track('spotify_click');
  });
}
