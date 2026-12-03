CREATE TABLE IF NOT EXISTS content_reports (
  id                TEXT PRIMARY KEY,
  target_type       TEXT NOT NULL CHECK (target_type IN ('mural','profile','tierlist','quiz','tournament','card','library','comment')),
  target_key        TEXT NOT NULL,
  target_id         TEXT NOT NULL,
  owner_id          TEXT NOT NULL,
  owner_username    TEXT,
  target_title      TEXT NOT NULL,
  reason            TEXT NOT NULL CHECK (reason IN ('sexual','harassment','illegal','other')),
  note              TEXT,
  reporter_id       TEXT,
  reporter_email    TEXT,
  reporter_key_hash TEXT,
  reporter_locale   TEXT,
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  action            TEXT CHECK (action IN ('page_removed','images_removed')),
  action_reason     TEXT,
  removed_images    TEXT,
  owner_notified    INTEGER CHECK (owner_notified IN (0,1)),
  created_at        TEXT NOT NULL,
  resolved_at       TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS content_reports_open_per_reporter
  ON content_reports(reporter_key_hash, target_type, target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS content_reports_status_created ON content_reports(status, created_at);
CREATE INDEX IF NOT EXISTS content_reports_target ON content_reports(target_type, target_id);
CREATE INDEX IF NOT EXISTS content_reports_reporter_id ON content_reports(reporter_id);
