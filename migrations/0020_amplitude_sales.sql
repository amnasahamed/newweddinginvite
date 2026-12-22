CREATE TABLE amplitude_checkout_context (
  draft_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  collection_mode TEXT NOT NULL,
  consent_expires_at INTEGER NOT NULL,
  qa INTEGER NOT NULL DEFAULT 0,
  context_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE amplitude_revocations (
  device_id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE TABLE amplitude_sales_outbox (
  event_id TEXT PRIMARY KEY,
  draft_id TEXT NOT NULL UNIQUE,
  device_id TEXT NOT NULL,
  collection_mode TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  delivered_at INTEGER,
  expires_at INTEGER NOT NULL
);
CREATE INDEX amplitude_sales_pending ON amplitude_sales_outbox(delivered_at, next_attempt_at);
