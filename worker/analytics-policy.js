const PRIOR_CONSENT_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR',
  'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK',
  'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB'
]);

// India is the supported advertising market. Never infer country from prices,
// query parameters or caller-supplied headers. Cloudflare supplies request.cf.
export function analyticsPolicy(request, now = Date.now()) {
  const country = request.cf?.country;
  if (country === 'IN') {
    // The notified DPDP notice/consent tranche starts in May 2027.
    return now < Date.UTC(2027, 4, 13) ? 'automatic' : 'opt_in';
  }
  if (PRIOR_CONSENT_COUNTRIES.has(country)) return 'opt_in';
  // Other markets have not been assessed. No tracking and no speculative banner.
  return 'unavailable';
}
