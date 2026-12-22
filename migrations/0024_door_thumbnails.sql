-- Small thumbnails for admin-uploaded door posters, shown in the design switcher rail and gallery.
-- NULL means no thumbnail yet: the public config then falls back to the full poster.
ALTER TABLE admin_doors ADD COLUMN thumb_key TEXT;
