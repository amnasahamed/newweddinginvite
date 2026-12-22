-- Partner manager portal (/manager): its own sign-in, partner issues ("disputes") and an activity log.
-- The manager signs in with MANAGER_EMAIL and can only manage partner coupons, payouts and disputes.

CREATE TABLE IF NOT EXISTS manager_login_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_manager_login_codes_email_created ON manager_login_codes(email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_manager_login_codes_expiry ON manager_login_codes(expires_at);

CREATE TABLE IF NOT EXISTS manager_sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_manager_sessions_expiry ON manager_sessions(expires_at);

-- An issue a partner raises about a sale, commission, payout or their account.
-- Keyed by the partner's email, because a partner's coupon code can change when they first pick it.
CREATE TABLE IF NOT EXISTS partner_disputes (
  id TEXT PRIMARY KEY,
  partner_email TEXT NOT NULL COLLATE NOCASE,
  coupon_code TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('missing_sale', 'commission', 'payout', 'refund', 'account', 'other')),
  subject TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'rejected')),
  resolution TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_partner_disputes_status ON partner_disputes(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_disputes_partner ON partner_disputes(partner_email, created_at DESC);

CREATE TABLE IF NOT EXISTS partner_dispute_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dispute_id TEXT NOT NULL,
  author TEXT NOT NULL CHECK (author IN ('partner', 'manager')),
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_partner_dispute_messages_dispute ON partner_dispute_messages(dispute_id, id);

-- Who changed what in the partner programme (manager or admin), including the previous payout values.
CREATE TABLE IF NOT EXISTS manager_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_manager_activity_created ON manager_activity(created_at DESC);
