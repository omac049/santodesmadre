import { UNBOUND_HOLD_SECONDS, sessionState } from './first-orders.mjs';

// Every checkout is recorded here before Stripe opens it. `claim` is the private code given to the
// browser. `next` points to the checkout that took over from it, so a slower request that still holds
// an old code can tell that a newer page was opened or paid.
const live = (page) => page.state === 'starting' || page.state === 'open';

async function setState(db, claim, state) {
  await db
    .prepare("UPDATE sd_payment_pages SET state=? WHERE claim=? AND state IN ('starting','open')")
    .bind(state, claim)
    .run();
}
export const closePage = (db, claim) => setState(db, claim, 'closed');

// Finds this email's unpaid pages and every page reached from the browser's codes.
export async function findPages(env, buyer, codes, key, request) {
  const db = env.ORDER_EVENTS;
  const { results } = await db
    .prepare(
      `WITH RECURSIVE mine(claim, code) AS (
        SELECT claim, claim FROM sd_payment_pages WHERE claim IN (SELECT value FROM json_each(?))
        UNION
        SELECT page.next, mine.code FROM sd_payment_pages page JOIN mine ON page.claim=mine.claim
        WHERE page.next IS NOT NULL
      )
      SELECT page.*, mine.code FROM sd_payment_pages page LEFT JOIN mine ON mine.claim=page.claim
      WHERE mine.code IS NOT NULL OR (page.buyer=? AND page.state IN ('starting','open'))`,
    )
    .bind(JSON.stringify(codes), buyer)
    .all();
  const pages = [...new Map(results.map((page) => [page.claim, page])).values()];
  for (const page of pages.filter(live)) {
    if (page.session) {
      const state = await sessionState(key, request, page.session);
      if (state !== 'open') page.state = state;
    } else if (page.created < Math.floor(Date.now() / 1000) - UNBOUND_HOLD_SECONDS) {
      page.state = 'closed';
    }
    if (!live(page)) await setState(db, page.claim, page.state);
  }
  const owned = (page) => page.session && codes.includes(page.claim);
  return {
    // The code whose checkout, or one that took over from it, was paid.
    paid: pages.find((page) => page.state === 'paid' && page.code)?.code,
    // Open in another browser, or opened since this browser sent its codes. Never closed from here.
    blocked: pages.some((page) => live(page) && !owned(page)),
    replaceable: pages.filter((page) => live(page) && owned(page)),
    ends: pages.filter((page) => page.code && !page.next),
  };
}
// Takes over from the given checkouts. Returns nothing if another request did so first.
export async function startPage(db, buyer, ends) {
  const claim = crypto.randomUUID();
  await db
    .prepare("INSERT INTO sd_payment_pages(claim,buyer,state,created) VALUES(?,?,'starting',unixepoch())")
    .bind(claim, buyer)
    .run();
  for (const end of ends) {
    const row = await db
      .prepare('UPDATE sd_payment_pages SET next=? WHERE claim=? AND next IS NULL RETURNING claim')
      .bind(claim, end.claim)
      .first();
    if (!row) {
      await closePage(db, claim);
      return undefined;
    }
  }
  return claim;
}
// Only one checkout per email can be open, whichever browser it came from.
export async function openPage(db, buyer, claim) {
  const row = await db
    .prepare(
      `UPDATE sd_payment_pages SET state='open' WHERE claim=? AND state='starting'
      AND NOT EXISTS (SELECT 1 FROM sd_payment_pages WHERE buyer=? AND state='open') RETURNING claim`,
    )
    .bind(claim, buyer)
    .first();
  return Boolean(row);
}
// Closes a payment page this browser opened. Returns 'open' if Stripe did not close it.
export async function replacePage(db, page, key, request) {
  const state = await sessionState(key, request, page.session, true);
  if (state !== 'open') await setState(db, page.claim, state);
  return state;
}
export async function bindPage(db, claim, session) {
  const row = await db
    .prepare("UPDATE sd_payment_pages SET session=? WHERE claim=? AND state='open' AND session IS NULL RETURNING claim")
    .bind(session, claim)
    .first();
  if (!row) throw Error('Payment page changed');
}
