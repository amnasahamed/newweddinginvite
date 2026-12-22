-- Preserve affirmative purchase consent and give the admin operational controls.
ALTER TABLE drafts ADD COLUMN terms_version TEXT;
ALTER TABLE drafts ADD COLUMN terms_accepted_at INTEGER;
ALTER TABLE drafts ADD COLUMN consent_ip_hash TEXT;
ALTER TABLE drafts ADD COLUMN public_link_acknowledged INTEGER NOT NULL DEFAULT 0;
ALTER TABLE drafts ADD COLUMN last_reconciled_at INTEGER;
ALTER TABLE drafts ADD COLUMN reconciliation_status TEXT;

ALTER TABLE invitations ADD COLUMN terms_version TEXT;
ALTER TABLE invitations ADD COLUMN terms_accepted_at INTEGER;
ALTER TABLE invitations ADD COLUMN consent_ip_hash TEXT;
ALTER TABLE invitations ADD COLUMN public_link_acknowledged INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invitations ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE invitations ADD COLUMN support_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE invitations ADD COLUMN refund_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE invitations ADD COLUMN admin_note TEXT NOT NULL DEFAULT '';
ALTER TABLE invitations ADD COLUMN archived_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_invitations_lifecycle ON invitations(lifecycle_status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_invitations_support ON invitations(support_status, refund_status);

-- Coarse edge abuse counters. Identifiers are keyed hashes, never raw IP addresses.
CREATE TABLE IF NOT EXISTS abuse_counters (
  scope TEXT NOT NULL,
  actor_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (scope, actor_hash, window_start)
);

CREATE INDEX IF NOT EXISTS idx_abuse_counters_window ON abuse_counters(window_start);
