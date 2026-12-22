-- Existing invitations keep their original hosting policy (NULL = no new cutoff).
ALTER TABLE invitations ADD COLUMN edit_until INTEGER;
ALTER TABLE invitations ADD COLUMN hosted_until INTEGER;

-- Proprietor name supplied by the operator; preserve other saved business settings.
UPDATE admin_settings SET value_json = json_set(value_json, '$.legalName', 'AMNAS AHAMED KT') WHERE key = 'business';
