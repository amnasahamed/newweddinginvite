# Vowvel client links

Production uses the newweddinginvite Worker, vowvel-invitations D1 and private vowvel-invitations-media R2. Cloudflare builds main automatically. Apply migrations to this database before deploying changes that depend on them. Keep the wildcard route *.vowvel.com/* and the more specific ai.vowvel.com/* exception in Cloudflare.

1. Use Share in the www.vowvel.com editor. Anyone with the preview URL can view its snapshot for seven days. Review the names, date, location and artwork with the client. Managed snapshots do not support custom audio.
2. Choose an unused lowercase guest name. For a custom social card, upload the approved PNG to the private bucket as SLUG.png and append --image to the command below. Otherwise the invitation cover is used.
3. Run `node scripts/publish-managed.mjs 'PREVIEW_URL' SLUG`. Review the generated SQL and execute it in the **vowvel-invitations** D1 console. Only a returned slug indicates success. An expired, incomplete or conflicting snapshot requires correction.
4. Open https://SLUG.vowvel.com/ and verify its content before giving the link to the client. The published snapshot survives preview expiry. Further editor changes remain private.
5. To withdraw a managed link, run `UPDATE managed_invitations SET lifecycle_status='paused' WHERE slug='SLUG' RETURNING slug;` with the exact approved slug. This retains the record and reserves its name. Previously shared social cards may remain cached.

Managed publication requires operator database access and creates no payment or customer account. Keep checkout credentials unset until payment, login and delivery are ready.
