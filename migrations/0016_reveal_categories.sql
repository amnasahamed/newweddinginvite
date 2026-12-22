-- Add category column to admin_doors to support doors, envelopes, windows, curtains, and custom reveals.
ALTER TABLE admin_doors ADD COLUMN category TEXT NOT NULL DEFAULT 'door';

CREATE INDEX IF NOT EXISTS idx_admin_doors_category
ON admin_doors(category, sort_order, created_at);
