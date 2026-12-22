ALTER TABLE influencer_coupons ADD COLUMN notes TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS influencer_payouts (
  coupon_code TEXT NOT NULL,
  period TEXT NOT NULL,
  amount_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'scheduled', 'paid')),
  reference TEXT NOT NULL DEFAULT '',
  paid_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (coupon_code, period)
);

CREATE INDEX IF NOT EXISTS idx_influencer_payouts_status ON influencer_payouts(status, period);
