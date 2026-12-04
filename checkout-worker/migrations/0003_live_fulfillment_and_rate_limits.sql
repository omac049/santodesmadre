-- Expand order_events outcomes for full live fulfillment lifecycle and add hashed-IP rate limiting.
-- Keep addresses, email, raw IP addresses, and payment details out of these tables.

CREATE TABLE IF NOT EXISTS order_events_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (
    outcome IN (
      'received',
      'draft',
      'confirmed',
      'review_required',
      'refunded',
      'disputed',
      'printful_canceled',
      'printful_failed',
      'printful_hold',
      'printful_shipped'
    )
  ),
  reason TEXT,
  draft_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO order_events_v2 (id, session_id, event_id, outcome, reason, draft_id, created_at)
SELECT id, session_id, event_id, outcome, reason, draft_id, created_at FROM order_events;

DROP TABLE order_events;
ALTER TABLE order_events_v2 RENAME TO order_events;

CREATE INDEX IF NOT EXISTS order_events_session_idx ON order_events (session_id, id);
CREATE INDEX IF NOT EXISTS order_events_outcome_idx ON order_events (outcome, id);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);
