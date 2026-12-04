-- A claim is intentionally not auto-expired: ambiguous submissions require review.
CREATE TABLE IF NOT EXISTS confirmation_claims (
  session_id TEXT PRIMARY KEY,
  external_id TEXT NOT NULL,
  claimed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
