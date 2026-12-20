import { handleLive } from '../src/live.mjs';
import { deriveExternalId } from '../src/fulfillment.mjs';
import { catalog } from '../src/catalog.mjs';

const manual = new Set(['sin_tanto_ruido_manual_review', 'tanda_manual_review']);
const exceptional = new Set([
  'printful_failed',
  'printful_hold',
  'disputed',
  'refunded',
  'printful_canceled',
]);
const stripeId = /^cs_live_[A-Za-z0-9]{6,180}$/;
const external = /^sd-[0-9a-f]{28}$/;
const unique = (a) => [...new Set(a)];
const numeric = (n) => Number.isSafeInteger(n) && n >= 0;

export async function snapshot(env) {
  if (!env.ADMIN_API_TOKEN) throw Error('Missing operator token');
  // In-process invocation of the existing GET. No external token forwarding.
  const r = await handleLive(
    new Request('https://internal.invalid/api/admin/orders', {
      headers: { Authorization: 'Bearer ' + env.ADMIN_API_TOKEN },
    }),
    env,
  );
  if (!r.ok) throw Error('Order log unavailable');
  return group(await r.json());
}

export async function group(feed) {
  const caps = Object.entries(feed)
    .filter(([, v]) => v.length >= 50)
    .map(([k]) => k);
  const sessions = new Map(),
    groups = new Map();
  async function lookup(id) {
    if (!external.test(id) && !stripeId.test(id)) return;
    const key = external.test(id) ? id : await deriveExternalId(id);
    if (stripeId.test(id)) sessions.set(key, id);
    if (!groups.has(key)) groups.set(key, { key, events: [], claimed: null });
    return groups.get(key);
  }
  let ignored = 0;
  const seen = new Set();
  for (const row of [...feed.recent_events, ...feed.review_required]) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const g = await lookup(row.session_id);
    if (!g) {
      ignored++;
      continue;
    }
    const reason =
      row.outcome === 'review_required' && /^[a-z][a-z0-9_]{1,62}$/.test(row.reason ?? '')
        ? row.reason
        : '';
    g.events.push({
      id: row.id,
      at: row.created_at,
      type: row.outcome,
      reason,
      draft: /^\d{1,24}$/.test(row.draft_id ?? '') ? String(row.draft_id) : null,
      event: row.event_id,
    });
  }
  for (const claim of feed.confirmation_claims) {
    const g = await lookup(claim.session_id);
    if (!g) {
      ignored++;
      continue;
    }
    g.claimed = claim.claimed_at;
    g.mismatch = claim.external_id !== g.key;
  }
  const rows = [];
  for (const g of groups.values()) {
    const events = g.events.sort((a, b) => a.id - b.id);
    const drafts = unique(events.map((e) => e.draft).filter(Boolean));
    const last = events.at(-1);
    const retries =
      events.length -
      new Set(events.map((e) => JSON.stringify([e.event, e.type, e.reason, e.draft]))).size;
    const risks = unique(
      events
        .filter(
          (e) => exceptional.has(e.type) || (e.type === 'review_required' && !manual.has(e.reason)),
        )
        .map((e) => e.reason || e.type),
    );
    if (g.mismatch || drafts.length > 1) risks.push('identifier_mismatch');
    const shipped = events.some((e) => e.type === 'printful_shipped');
    const submitted = shipped || events.some((e) => e.type === 'confirmed');
    const approval = events.some((e) => manual.has(e.reason)) && !submitted;
    if (g.claimed && !submitted) risks.push('check_confirmation_claim');
    if (!sessions.has(g.key)) risks.push('stripe_outside_window');
    const status = risks.length
      ? 'Exception'
      : approval
        ? 'Manual approval'
        : shipped
          ? 'Shipped'
          : submitted
            ? 'Confirmed'
            : drafts.length
              ? 'Draft'
              : 'Reconcile';
    rows.push({
      key: g.key,
      hasPaymentRef: sessions.has(g.key),
      at: [last?.at, g.claimed].filter(Boolean).sort().at(-1),
      drafts,
      claimed: g.claimed,
      retries,
      risks,
      status,
      approval,
      events: events.map(({ at, type, reason, draft }) => ({ at, type, reason, draft })),
    });
  }
  rows.sort((a, b) => b.at.localeCompare(a.at));
  return { sessions, rows, caps, ignored };
}

function cents(n) {
  if (typeof n !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(n)) return null;
  return Math.round(Number(n) * 100);
}
async function get(url, headers, request) {
  const res = await request(url, {
    method: 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw Error('Provider unavailable');
  return res.json();
}
export async function financials(row, id, env, request = fetch) {
  const missing = { key: row.key, basis: 'Unverified', note: 'Payment unavailable' };
  if (
    !stripeId.test(id) ||
    (await deriveExternalId(id)) !== row.key ||
    !/^([sr]k)_live_/.test(env.STRIPE_LIVE_SECRET_KEY || '')
  )
    return missing;
  const session = await get(
    'https://api.stripe.com/v1/checkout/sessions/' +
      id +
      '?expand[]=payment_intent.latest_charge.balance_transaction',
    { Authorization: 'Bearer ' + env.STRIPE_LIVE_SECRET_KEY },
    request,
  );
  const charge = session.payment_intent?.latest_charge;
  const tax = session.total_details?.amount_tax,
    gross = session.amount_total,
    shipping = session.total_details?.amount_shipping;
  if (
    session.id !== id ||
    session.livemode !== true ||
    session.status !== 'complete' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'usd' ||
    !numeric(gross) ||
    !numeric(tax) ||
    !numeric(shipping) ||
    gross <= tax ||
    shipping > gross - tax ||
    charge?.paid !== true ||
    charge.currency !== 'usd' ||
    charge.amount !== gross ||
    !numeric(charge.amount_refunded)
  )
    return missing;
  const lines = Object.entries(session.metadata ?? {})
    .filter(([k]) => /^item_\d$/.test(k))
    .map(([, v]) => {
      const [sku, q] = String(v).split(':');
      return Object.hasOwn(catalog, sku) && /^[1-5]$/.test(q)
        ? catalog[sku].title + ' × ' + q
        : 'Unknown item';
    });
  const base = {
    key: row.key,
    gross,
    tax,
    shipping,
    lines,
    refunded: charge.amount_refunded,
    basis: 'Unverified',
  };
  if (
    charge.disputed ||
    charge.dispute ||
    charge.amount_refunded ||
    charge.refunded ||
    row.events.some((e) => ['disputed', 'refunded', 'printful_canceled'].includes(e.type))
  )
    return { ...base, note: 'Reconcile refund, cancellation or dispute' };
  const bt = charge.balance_transaction;
  const actual = bt?.currency === 'usd' && numeric(bt.fee) && bt.amount === gross;
  const fee = actual ? bt.fee : Math.round((gross * 29) / 1000) + 30;
  const revenue = gross - tax;
  if (row.events.some((e) => e.reason === 'partial_refund'))
    return { ...base, note: 'Check partial refund' };
  const paid = { ...base, revenue, fee, feeEstimate: !actual };
  if (!env.PRINTFUL_API_KEY || row.risks.includes('identifier_mismatch'))
    return { ...paid, note: 'Check supplier match' };
  const supplier = await get(
    'https://api.printful.com/orders/@' + row.key,
    { Authorization: 'Bearer ' + env.PRINTFUL_API_KEY, 'X-PF-Store-Id': '19178238' },
    request,
  ).catch(() => null);
  const p = supplier?.result,
    cost = cents(p?.costs?.total);
  if (
    supplier?.code !== 200 ||
    p?.external_id !== row.key ||
    !numeric(p.id) ||
    !p.id ||
    (row.drafts.length && !row.drafts.includes(String(p.id))) ||
    p.costs?.currency !== 'USD' ||
    !cost ||
    !['draft', 'pending', 'inreview', 'inprocess', 'partial', 'fulfilled'].includes(p.status)
  )
    return { ...paid, note: 'Supplier cost unavailable or order needs review' };
  if (row.risks.length) return { ...paid, cost, note: 'Resolve fulfillment exception before reporting' };
  const profit = revenue - cost - fee;
  const basis = actual && p.status === 'fulfilled' ? 'Reported' : 'Estimate';
  return {
    ...paid,
    cost,
    profit,
    margin: profit / revenue,
    below: profit * 4 < revenue,
    basis,
    supplier: p.status,
    note: [
      actual ? 'Stripe fee' : 'Estimated card fee',
      p.status === 'fulfilled' ? 'Printful total' : 'Provisional Printful total',
    ].join(' · '),
  };
}
