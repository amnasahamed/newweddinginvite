CREATE TABLE IF NOT EXISTS client_receipts (
  payment_id TEXT PRIMARY KEY NOT NULL REFERENCES invitations(payment_id) ON DELETE CASCADE,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT (unixepoch()),
  sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS pending_client_receipts ON client_receipts(next_attempt)
  WHERE sent_at IS NULL AND attempts < 8;
