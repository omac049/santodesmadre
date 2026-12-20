-- Separate database. Registration never grants access. Only an operator can insert the singleton owner.
CREATE TABLE IF NOT EXISTS pairings (
  id TEXT PRIMARY KEY, public_key TEXT NOT NULL, counter INTEGER NOT NULL, reference TEXT UNIQUE NOT NULL,
  created INTEGER NOT NULL, verified INTEGER
);
CREATE TABLE IF NOT EXISTS owner (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), id TEXT NOT NULL UNIQUE REFERENCES pairings(id)
);
CREATE TABLE IF NOT EXISTS challenges (
  digest TEXT PRIMARY KEY, challenge TEXT NOT NULL, kind TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY, id TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS attempts (
  digest TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS enrollment (singleton INTEGER PRIMARY KEY CHECK(singleton=1), until_time INTEGER NOT NULL);
