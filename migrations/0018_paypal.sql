-- Monetary *_paise columns hold currency minor units (paise for INR, cents for USD).
-- Preserve all historical rows and Razorpay identifiers.
ALTER TABLE drafts ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'razorpay';
ALTER TABLE drafts ADD COLUMN paypal_order_id TEXT;
CREATE UNIQUE INDEX idx_drafts_paypal_order ON drafts(paypal_order_id);
ALTER TABLE invitations ADD COLUMN payment_provider TEXT NOT NULL DEFAULT 'razorpay';
ALTER TABLE invitations ADD COLUMN paypal_order_id TEXT;
CREATE UNIQUE INDEX idx_invitations_paypal_order ON invitations(paypal_order_id);

CREATE TABLE influencer_payouts_currency (
  coupon_code TEXT NOT NULL, period TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency IN ('INR','USD')),
  amount_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','scheduled','paid')),
  reference TEXT NOT NULL DEFAULT '', paid_at INTEGER,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (coupon_code, period, currency)
);
INSERT INTO influencer_payouts_currency
  (coupon_code,period,currency,amount_paise,status,reference,paid_at,updated_at)
SELECT coupon_code,period,'INR',amount_paise,status,reference,paid_at,updated_at FROM influencer_payouts;
DROP TABLE influencer_payouts;
ALTER TABLE influencer_payouts_currency RENAME TO influencer_payouts;
CREATE INDEX idx_influencer_payouts_status ON influencer_payouts(status, period);
