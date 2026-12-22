-- Rebuild only the coupon table to widen its discount CHECK constraint.
-- Existing codes, timestamps, archive state, usage limits and partner details survive.
CREATE TABLE influencer_coupons_v17 (
  code TEXT PRIMARY KEY,
  influencer_name TEXT NOT NULL,
  influencer_email TEXT NOT NULL COLLATE NOCASE,
  discount_bps INTEGER NOT NULL DEFAULT 1000 CHECK (discount_bps BETWEEN 0 AND 9900),
  commission_bps INTEGER NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 5000),
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  notes TEXT NOT NULL DEFAULT '',
  upi_id TEXT NOT NULL DEFAULT '',
  instagram_id TEXT NOT NULL DEFAULT '',
  coupon_type TEXT NOT NULL DEFAULT 'partner' CHECK (coupon_type IN ('partner', 'promotion')),
  max_redemptions INTEGER CHECK (max_redemptions IS NULL OR max_redemptions BETWEEN 1 AND 100000),
  deleted_at INTEGER
);

INSERT INTO influencer_coupons_v17
  (code, influencer_name, influencer_email, discount_bps, commission_bps, active,
   created_at, updated_at, notes, upi_id, instagram_id, coupon_type, max_redemptions, deleted_at)
SELECT code, influencer_name, influencer_email, discount_bps, commission_bps, active,
       created_at, updated_at, notes, upi_id, instagram_id, coupon_type, max_redemptions, deleted_at
FROM influencer_coupons;

DROP TABLE influencer_coupons;
ALTER TABLE influencer_coupons_v17 RENAME TO influencer_coupons;
CREATE INDEX idx_coupons_type_active ON influencer_coupons(coupon_type, active, created_at DESC);
CREATE INDEX idx_coupons_visible_type ON influencer_coupons(deleted_at, coupon_type, created_at);
