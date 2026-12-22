-- One row per paid order that the owner has been, or is being, alerted about.
-- No customer details. `next_try` is a lease while sending and the retry time after a failure.
CREATE TABLE IF NOT EXISTS sd_order_alerts (
  session_id TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER
);
-- Orders from before alerts existed count as already sent, so turning alerts on stays quiet.
INSERT OR IGNORE INTO sd_order_alerts (session_id, sent_at)
SELECT DISTINCT session_id, unixepoch() FROM order_events WHERE outcome = 'received';
