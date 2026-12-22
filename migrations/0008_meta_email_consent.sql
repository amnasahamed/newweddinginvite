-- Record the customer's optional, purchase-specific Meta email matching choice.
ALTER TABLE drafts ADD COLUMN marketing_email_consent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE drafts ADD COLUMN marketing_consent_at INTEGER;

ALTER TABLE invitations ADD COLUMN marketing_email_consent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invitations ADD COLUMN marketing_consent_at INTEGER;
