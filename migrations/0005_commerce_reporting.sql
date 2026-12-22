-- Preserve the actual checkout amount for accurate admin reporting.
ALTER TABLE drafts ADD COLUMN amount_paise INTEGER;
ALTER TABLE drafts ADD COLUMN currency TEXT;

ALTER TABLE invitations ADD COLUMN razorpay_order_id TEXT;
ALTER TABLE invitations ADD COLUMN amount_paise INTEGER;
ALTER TABLE invitations ADD COLUMN currency TEXT;

CREATE INDEX IF NOT EXISTS idx_invitations_published_at ON invitations(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_invitations_email ON invitations(email COLLATE NOCASE);
