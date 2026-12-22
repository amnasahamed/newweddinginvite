ALTER TABLE influencer_coupons ADD COLUMN deleted_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_coupons_visible_type
ON influencer_coupons(deleted_at, coupon_type, created_at);
