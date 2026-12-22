-- Partners now sign up first and pick their coupon code in the dashboard.
-- New accounts start with a placeholder code (code_chosen = 0) until they pick one.
-- Existing partners keep their current codes, which count as chosen.
ALTER TABLE influencer_accounts ADD COLUMN code_chosen INTEGER NOT NULL DEFAULT 1;
