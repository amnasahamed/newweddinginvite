const RESERVED_SLUGS = new Set(['www', 'ai', 'cf-bounce', 'opening', 'diy', 'reveals', 'app', 'api', 'admin', 'mail', 'media', 'static', 'support']);

export function isValidSlug(slug) {
  return /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug) && !RESERVED_SLUGS.has(slug);
}
