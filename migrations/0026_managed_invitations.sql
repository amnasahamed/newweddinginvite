-- Operator-approved snapshots are separate from paid orders and sales reporting.
CREATE TABLE IF NOT EXISTS managed_invitations (
  slug TEXT PRIMARY KEY NOT NULL,
  config_json TEXT NOT NULL CHECK(json_valid(config_json)),
  published_at INTEGER NOT NULL DEFAULT (unixepoch()),
  og_image_key TEXT,
  audio_key TEXT,
  lifecycle_status TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle_status IN ('active','paused'))
);

CREATE VIEW IF NOT EXISTS public_invitations AS
  SELECT slug, config_json, og_image_key, audio_key, lifecycle_status FROM invitations
  UNION ALL
  SELECT slug, config_json, og_image_key, audio_key, lifecycle_status FROM managed_invitations;
