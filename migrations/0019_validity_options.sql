-- Preserve payment records and legacy hosting dates. Dates represent included
-- guaranteed hosting; guest links continue to work after that period.
ALTER TABLE drafts ADD COLUMN validity_months INTEGER NOT NULL DEFAULT 6 CHECK (validity_months IN (6, 12));
ALTER TABLE invitations ADD COLUMN validity_months INTEGER NOT NULL DEFAULT 6 CHECK (validity_months IN (6, 12));
