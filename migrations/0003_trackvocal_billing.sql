-- Additive only. All identifiers are local opaque references or provider
-- business IDs. Keep the ledger on rollback so a delayed refund can still land.
CREATE TABLE IF NOT EXISTS tv_orders (
  scope TEXT NOT NULL,
  ref TEXT NOT NULL,
  account TEXT NOT NULL,
  sku TEXT NOT NULL CHECK(sku IN ('pass','monthly','yearly')),
  product TEXT NOT NULL,
  cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  session_id TEXT,
  provider_id TEXT,
  pending INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(scope,ref),
  UNIQUE(scope,session_id),
  UNIQUE(scope,provider_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS tv_one_open ON tv_orders(scope,account) WHERE pending=1;
CREATE INDEX IF NOT EXISTS tv_history ON tv_orders(scope,account,created);

-- A single immutable fact per delivery. No raw webhooks, card fields, Google
-- identifiers, session tokens, email addresses or hosted checkout URLs.
CREATE TABLE IF NOT EXISTS tv_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  ref TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_id TEXT NOT NULL,
  at_ms INTEGER NOT NULL,
  payment TEXT,
  period_no INTEGER,
  starts INTEGER,
  ends INTEGER,
  amount INTEGER,
  case_id TEXT,
  case_status TEXT,
  UNIQUE(scope,event_type,event_id),
  FOREIGN KEY(scope,ref) REFERENCES tv_orders(scope,ref)
);
CREATE INDEX IF NOT EXISTS tv_events_order ON tv_events(scope,ref,seq);
CREATE UNIQUE INDEX IF NOT EXISTS tv_charge ON tv_events(scope,payment)
  WHERE event_type IN ('order.completed','subscription.payment_succeeded');

CREATE TABLE IF NOT EXISTS tv_jobs (
  scope TEXT NOT NULL,
  job TEXT NOT NULL,
  account TEXT NOT NULL,
  family TEXT NOT NULL,
  ref TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  reset_at INTEGER NOT NULL,
  cost INTEGER NOT NULL CHECK(cost BETWEEN 0 AND 5),
  batch INTEGER NOT NULL CHECK(batch IN (0,1)),
  status TEXT NOT NULL CHECK(status IN ('held','done','released')),
  hold_until INTEGER NOT NULL,
  PRIMARY KEY(scope,job),
  FOREIGN KEY(scope,ref) REFERENCES tv_orders(scope,ref)
);
CREATE INDEX IF NOT EXISTS tv_usage ON tv_jobs(scope,account,family,reset_at);
