CREATE TABLE IF NOT EXISTS preview_links (
  token TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_preview_links_expires ON preview_links(expires_at);
