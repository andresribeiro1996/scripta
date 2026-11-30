CREATE TABLE IF NOT EXISTS gifts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('stripe', 'play')),
  external_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  UNIQUE (source, external_id)
);
CREATE INDEX IF NOT EXISTS gifts_user_created ON gifts (user_id, created_at);
CREATE TABLE IF NOT EXISTS revocations (
  source TEXT NOT NULL CHECK (source IN ('stripe', 'play')),
  external_id TEXT NOT NULL,
  revoked_at TEXT NOT NULL,
  PRIMARY KEY (source, external_id)
);
