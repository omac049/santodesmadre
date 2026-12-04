-- Test-order event log. Keep addresses, email, and payment details out of this table.
CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('received', 'draft', 'review_required')),
  reason TEXT,
  draft_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS order_events_session_idx ON order_events (session_id, id);
CREATE INDEX IF NOT EXISTS order_events_outcome_idx ON order_events (outcome, id);
