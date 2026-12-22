CREATE TABLE IF NOT EXISTS influencer_accounts (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  coupon_code TEXT NOT NULL UNIQUE,
  terms_version TEXT,
  terms_accepted_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  last_login_at INTEGER
);

CREATE TABLE IF NOT EXISTS influencer_registrations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  influencer_name TEXT NOT NULL,
  instagram_id TEXT NOT NULL DEFAULT '',
  upi_id TEXT NOT NULL DEFAULT '',
  coupon_code TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_influencer_registrations_email_created
  ON influencer_registrations(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_influencer_registrations_expiry
  ON influencer_registrations(expires_at);

CREATE TABLE IF NOT EXISTS influencer_login_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_influencer_login_codes_email_created
  ON influencer_login_codes(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_influencer_login_codes_expiry
  ON influencer_login_codes(expires_at);

CREATE TABLE IF NOT EXISTS influencer_sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS idx_influencer_sessions_expiry ON influencer_sessions(expires_at);
