CREATE TABLE IF NOT EXISTS bug_reports (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL,
  username       TEXT,
  email          TEXT NOT NULL,
  message        TEXT NOT NULL,
  kind           TEXT NOT NULL DEFAULT 'bug' CHECK (kind IN ('bug','idea')),
  platform       TEXT NOT NULL CHECK (platform IN ('android','ios','web')),
  os             TEXT,
  runtime_version TEXT,
  update_id      TEXT,
  web_commit     TEXT,
  screenshot_key TEXT,
  created_at     TEXT NOT NULL,
  done_at        TEXT
);

CREATE INDEX IF NOT EXISTS bug_reports_created_at ON bug_reports(created_at);
CREATE INDEX IF NOT EXISTS bug_reports_user_id ON bug_reports(user_id);
