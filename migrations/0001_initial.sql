CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  config_json TEXT NOT NULL,
  razorpay_order_id TEXT UNIQUE,
  payment_id TEXT UNIQUE,
  upload_token_hash TEXT NOT NULL,
  audio_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'paid')) DEFAULT 'pending',
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_drafts_order ON drafts(razorpay_order_id);
CREATE INDEX IF NOT EXISTS idx_drafts_expiry ON drafts(status, expires_at);

CREATE TABLE IF NOT EXISTS invitations (
  slug TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  config_json TEXT NOT NULL,
  audio_key TEXT,
  payment_id TEXT NOT NULL UNIQUE,
  published_at INTEGER NOT NULL
);
