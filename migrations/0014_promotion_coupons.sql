ALTER TABLE influencer_coupons ADD COLUMN coupon_type TEXT NOT NULL DEFAULT 'partner'
  CHECK (coupon_type IN ('partner', 'promotion'));
ALTER TABLE influencer_coupons ADD COLUMN max_redemptions INTEGER
  CHECK (max_redemptions IS NULL OR max_redemptions BETWEEN 1 AND 100000);

CREATE INDEX IF NOT EXISTS idx_coupons_type_active
  ON influencer_coupons(coupon_type, active, created_at DESC);
