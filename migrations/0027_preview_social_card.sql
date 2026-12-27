ALTER TABLE preview_links ADD COLUMN og_image_key TEXT;
CREATE INDEX managed_social_card ON managed_invitations(og_image_key);
