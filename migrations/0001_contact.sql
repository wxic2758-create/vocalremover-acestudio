CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contact_submissions (
  msg_id TEXT PRIMARY KEY, visitor TEXT NOT NULL, retry_key TEXT UNIQUE, body_hash TEXT NOT NULL, stamped INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS contact_window ON contact_submissions(visitor, stamped);
CREATE INDEX IF NOT EXISTS contact_expiry ON contact_submissions(stamped);
