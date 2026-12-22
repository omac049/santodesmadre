import { UNBOUND_HOLD_SECONDS, sessionState } from './first-orders.mjs';

// Every checkout is recorded here before Stripe opens it. `claim` is the private code given to the
// browser. `next` points to the checkout that took over from it, so a slower request that still holds
// an old code can tell that a newer page was opened or paid.
// Stripe is only asked for a page once its row is 'open', so an older 'starting' row was abandoned.
const STARTING_SECONDS = 120;
const live = (page) => page.state === 'starting' || page.state === 'open';

const setState = (db, claim, state) =>
  db
    .prepare("UPDATE sd_payment_pages SET state=? WHERE claim=? AND state IN ('starting','open')")
    .bind(state, claim);
// Gives up a checkout whose payment page does not exist or can no longer be paid.
export async function abandonPage(db, claim) {
  const writes = [
    setState(db, claim, 'closed'),
    db.prepare("DELETE FROM sd_first_orders WHERE claim=? AND state='pending'").bind(claim),
  ];
  // Left behind, these rows would block the buyer for up to an hour, so try twice.
  await db.batch(writes).catch(() => db.batch(writes));
}
// Closes an abandoned row, unless its request came back to life after the row was read.
async function closeStale(db, page) {
  const closed = await db
    .prepare('UPDATE sd_payment_pages SET state=\'closed\' WHERE claim=? AND state=? AND session IS NULL RETURNING state')
    .bind(page.claim, page.state)
    .first();
  return closed ?? db.prepare('SELECT * FROM sd_payment_pages WHERE claim=?').bind(page.claim).first();
}

// Finds this email's unpaid pages and every page linked to the browser's codes, in either direction.
export async function findPages(env, buyer, codes, key, request) {
  const db = env.ORDER_EVENTS;
  const list = JSON.stringify(codes);
  // Pages opened by the Worker from before this table existed.
  if (codes.length) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO sd_payment_pages(claim,buyer,session,state,created)
        SELECT claim,buyer,session,CASE state WHEN 'paid' THEN 'paid' ELSE 'open' END,created FROM sd_first_orders
        WHERE session IS NOT NULL AND claim IN (SELECT value FROM json_each(?))`,
      )
      .bind(list)
      .run();
  }
  const { results } = await db
    .prepare(
      `WITH RECURSIVE mine(claim, code) AS (
        SELECT claim, claim FROM sd_payment_pages WHERE claim IN (SELECT value FROM json_each(?))
        UNION
        SELECT CASE WHEN page.claim=mine.claim THEN page.next ELSE page.claim END, mine.code
        FROM sd_payment_pages page JOIN mine ON page.claim=mine.claim OR page.next=mine.claim
        WHERE page.next IS NOT NULL
      )
      SELECT page.*, NULL AS code FROM sd_payment_pages page WHERE page.buyer=? AND page.state IN ('starting','open')
      UNION ALL
      SELECT page.*, mine.code FROM mine JOIN sd_payment_pages page ON page.claim=mine.claim`,
    )
    .bind(list, buyer)
    .all();
  // A page found both ways keeps its code, because those rows come last.
  const pages = [...new Map(results.map((page) => [page.claim, page])).values()];
  const now = Math.floor(Date.now() / 1000);
  for (const page of pages.filter(live)) {
    if (page.session) {
      const state = await sessionState(key, request, page.session);
      if (state === 'open') continue;
      page.state = state;
      await setState(db, page.claim, state).run();
    } else if (page.created < now - (page.state === 'starting' ? STARTING_SECONDS : UNBOUND_HOLD_SECONDS)) {
      Object.assign(page, await closeStale(db, page));
    }
  }
  const owned = (page) => page.session && codes.includes(page.claim);
  return {
    // The code whose checkout, or one that took over from it, was paid.
    paid: pages.find((page) => page.state === 'paid' && page.code)?.code,
    // Open in another browser, or opened since this browser sent its codes. Never closed from here.
    blocked: pages.some((page) => live(page) && !owned(page)),
    replaceable: pages.filter((page) => live(page) && owned(page)),
    ends: pages.filter((page) => page.code && !page.next),
    // The browser's codes that are known here. The next checkout takes over from all of them.
    known: codes.filter((code) => pages.some((page) => page.claim === code)),
  };
}
// Takes over from the given checkouts. Returns nothing if another request did so first.
export async function startPage(db, buyer, ends) {
  const claim = crypto.randomUUID();
  const [, ...taken] = await db.batch([
    db
      .prepare("INSERT INTO sd_payment_pages(claim,buyer,state,created) VALUES(?,?,'starting',unixepoch())")
      .bind(claim, buyer),
    ...ends.map((end) =>
      db
        .prepare('UPDATE sd_payment_pages SET next=? WHERE claim=? AND next IS NULL RETURNING claim')
        .bind(claim, end.claim),
    ),
  ]);
  if (taken.every(({ results }) => results.length)) return claim;
  await abandonPage(db, claim);
  return undefined;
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
  if (state !== 'open') await setState(db, page.claim, state).run();
  return state;
}
// Saves the Stripe session for the page and, on a first order, its reservation. Both or neither.
export async function bindPage(db, claim, session, firstOrder) {
  const save = (table, state) =>
    db
      .prepare(`UPDATE ${table} SET session=? WHERE claim=? AND state='${state}' AND session IS NULL RETURNING claim`)
      .bind(session, claim);
  const saved = await db.batch([
    save('sd_payment_pages', 'open'),
    ...(firstOrder ? [save('sd_first_orders', 'pending')] : []),
  ]);
  if (!saved.every(({ results }) => results.length)) throw Error('Payment page changed');
}
