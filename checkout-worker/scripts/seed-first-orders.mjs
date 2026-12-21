// Input must be a complete, operator-verified export of this shop's paid Checkout Sessions.
// Fail before printing any SQL when the input has the wrong mode or incomplete history.
import { readFileSync } from 'node:fs';
import { identity } from '../src/first-orders.mjs';
const [mode, count] = process.argv.slice(2);
const data = readFileSync(0, 'utf8').split(/\r?\n/).filter(Boolean);
if (!['test', 'live'].includes(mode) || String(data.length) !== count || !data.length)
  throw Error('Supply mode and verified nonzero paid-session count');
const sessions = new Set(),
  buyers = new Set();
const sql = [];
for (const line of data) {
  let s;
  try {
    s = JSON.parse(line);
  } catch {
    throw Error('Malformed session record');
  }
  if (
    s.livemode !== (mode === 'live') ||
    s.payment_status !== 'paid' ||
    s.status !== 'complete' ||
    !new RegExp('^cs_' + mode + '_[a-zA-Z0-9_-]{8,128}$').test(s.id) ||
    !s.metadata?.item_0 ||
    s.metadata.shipping_method !== 'STANDARD' ||
    sessions.has(s.id)
  )
    throw Error('Unexpected shop, duplicate, unpaid or invalid session');
  sessions.add(s.id);
  const buyer = identity(s.customer_details?.email, process.env.SD_IDENTITY_KEY);
  if (buyers.has(buyer)) continue;
  buyers.add(buyer);
  sql.push(
    "INSERT INTO sd_first_orders (buyer,claim,state,session,created) VALUES ('" +
      buyer +
      "','seed-" +
      buyer +
      "','paid','" +
      s.id +
      "',unixepoch()) ON CONFLICT(buyer) DO UPDATE SET state='paid',session=excluded.session,claim=excluded.claim WHERE sd_first_orders.state='pending';",
  );
}
console.log(sql.join('\n'));
