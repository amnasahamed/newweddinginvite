CREATE TABLE IF NOT EXISTS influencer_coupons (
  code TEXT PRIMARY KEY,
  influencer_name TEXT NOT NULL,
  influencer_email TEXT NOT NULL COLLATE NOCASE,
  discount_bps INTEGER NOT NULL DEFAULT 1000 CHECK (discount_bps BETWEEN 0 AND 5000),
  commission_bps INTEGER NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 5000),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

ALTER TABLE drafts ADD COLUMN coupon_code TEXT;
ALTER TABLE drafts ADD COLUMN original_amount_paise INTEGER;
ALTER TABLE drafts ADD COLUMN discount_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE drafts ADD COLUMN commission_paise INTEGER NOT NULL DEFAULT 0;

ALTER TABLE invitations ADD COLUMN coupon_code TEXT;
ALTER TABLE invitations ADD COLUMN original_amount_paise INTEGER;
ALTER TABLE invitations ADD COLUMN discount_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invitations ADD COLUMN commission_paise INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invitations ADD COLUMN refund_updated_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_invitations_coupon_published ON invitations(coupon_code, published_at);
CREATE INDEX IF NOT EXISTS idx_invitations_coupon_refund ON invitations(coupon_code, refund_updated_at);

CREATE TABLE IF NOT EXISTS influencer_monthly_reports (
  coupon_code TEXT NOT NULL,
  period TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (coupon_code, period)
);
