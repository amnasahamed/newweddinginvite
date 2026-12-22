-- Partner programme terms raised to 25% customer discount and 25% commission.
-- Moves partner coupons still on the original 10% / 10% self-serve terms to the new rates.
-- Coupons with custom rates set by an admin, and promotion coupons, are left unchanged.
UPDATE influencer_coupons
SET discount_bps = 2500, commission_bps = 2500
WHERE coupon_type = 'partner' AND discount_bps = 1000 AND commission_bps = 1000;
