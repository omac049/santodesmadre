-- One row per Stripe payment page, so a shopper has only one that can be paid.
-- `buyer` is the same keyed hash as in sd_first_orders. No email, address or bag is stored.
CREATE TABLE IF NOT EXISTS sd_payment_pages (
  claim TEXT PRIMARY KEY,
  buyer TEXT NOT NULL,
  session TEXT UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('starting','open','paid','closed')),
  next TEXT,
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sd_payment_pages_buyer ON sd_payment_pages (buyer, state);
CREATE INDEX IF NOT EXISTS sd_payment_pages_next ON sd_payment_pages (next);
