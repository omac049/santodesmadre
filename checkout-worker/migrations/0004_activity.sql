-- Daily opt-in interaction counts. No visitor, address, URL or transaction identifiers.
CREATE TABLE IF NOT EXISTS shop_activity (
  day TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('page_view','view_item','add_to_cart','begin_checkout','spotify_click')),
  product TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1 CHECK (hits > 0),
  PRIMARY KEY (day,action,product)
) WITHOUT ROWID;
