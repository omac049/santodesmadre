-- Separate, mode-scoped databases. No raw customer data or discount history in analytics.
CREATE TABLE IF NOT EXISTS sd_first_orders (
  buyer TEXT PRIMARY KEY,
  claim TEXT NOT NULL UNIQUE,
  session TEXT UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('pending','paid')),
  created INTEGER NOT NULL
);
