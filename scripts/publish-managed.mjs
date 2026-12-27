// This produces a statement for the owner to review and execute in Vowvel D1.
// There is deliberately no public API that promotes an unpaid draft.
import { isValidSlug } from '../worker/guest-slug.js';
import { pathToFileURL } from 'node:url';

export function approvalSQL(preview, slug, image = false) {
  const url = new URL(preview);
  const token = url.pathname.match(/^\/preview\/([a-zA-Z0-9_-]{20})$/)?.[1];
  if (!token || url.origin !== 'https://www.vowvel.com' || !isValidSlug(slug)) {
    throw new Error('Provide a Vowvel preview URL and an available 3–40 character guest slug.');
  }
  return `INSERT INTO managed_invitations (slug, config_json, og_image_key)
SELECT '${slug}', config_json, ${image ? "'"+slug+".png'" : 'NULL'} FROM preview_links
WHERE token = '${token}' AND expires_at > unixepoch()
AND length(trim(json_extract(config_json, '$.couple.groom'))) > 0
AND length(trim(json_extract(config_json, '$.couple.bride'))) > 0
AND length(json_extract(config_json, '$.event.dateNum')) > 0
AND length(json_extract(config_json, '$.event.month')) > 0
AND length(json_extract(config_json, '$.event.year')) = 4
AND coalesce(json_extract(config_json, '$.media.hasCustomAudio'), 0) = 0
AND NOT EXISTS (SELECT 1 FROM drafts WHERE slug = '${slug}' AND status = 'pending')
AND NOT EXISTS (SELECT 1 FROM public_invitations WHERE slug = '${slug}')
RETURNING slug;`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , preview, slug, option] = process.argv;
  console.log(approvalSQL(preview, slug, option === '--image'));
}
