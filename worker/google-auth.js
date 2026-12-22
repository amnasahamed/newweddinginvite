// Verifies Google Identity Services ID tokens ("Sign in with Google") inside the Worker.
// The browser receives a signed JWT from Google; we check its RS256 signature against
// Google's published keys and validate issuer, audience, expiry and the verified email.

const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const CLOCK_SKEW_SECONDS = 60;
const DEFAULT_KEY_CACHE_SECONDS = 3600;
const MAX_TOKEN_LENGTH = 4096;

let keyCache = { keys: new Map(), expiresAt: 0 };

export function resetGoogleKeyCache() {
  keyCache = { keys: new Map(), expiresAt: 0 };
}

function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function decodeJsonSegment(segment) {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment)));
}

function cacheSeconds(response) {
  const match = /max-age=(\d+)/i.exec(response.headers.get('cache-control') || '');
  const seconds = match ? Number(match[1]) : DEFAULT_KEY_CACHE_SECONDS;
  return Math.min(Math.max(seconds, 60), 24 * 3600);
}

async function loadGoogleKeys(fetchImpl, nowSeconds) {
  const response = await fetchImpl(GOOGLE_CERTS_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Google signing keys unavailable (${response.status}).`);
  const body = await response.json();
  const keys = new Map();
  for (const jwk of Array.isArray(body?.keys) ? body.keys : []) {
    if (jwk?.kty !== 'RSA' || !jwk.kid || !jwk.n || !jwk.e) continue;
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    keys.set(jwk.kid, key);
  }
  keyCache = { keys, expiresAt: nowSeconds + cacheSeconds(response) };
}

async function signingKey(kid, fetchImpl, nowSeconds) {
  if (keyCache.expiresAt <= nowSeconds || !keyCache.keys.has(kid)) {
    // Refresh on expiry, and once when Google has rotated to a key we have not seen.
    await loadGoogleKeys(fetchImpl, nowSeconds);
  }
  return keyCache.keys.get(kid) || null;
}

/**
 * Returns { email, name, sub } for a valid Google ID token issued to `clientId`, or null.
 * Network failures while fetching Google's keys throw, so callers can answer 503 rather than 401.
 */
export async function verifyGoogleIdToken(token, clientId, { fetchImpl = fetch, now = Date.now() } = {}) {
  if (!clientId || typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;

  let header;
  let claims;
  try {
    header = decodeJsonSegment(parts[0]);
    claims = decodeJsonSegment(parts[1]);
  } catch {
    return null;
  }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  const nowSeconds = Math.floor(now / 1000);
  const key = await signingKey(header.kid, fetchImpl, nowSeconds);
  if (!key) return null;

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlToBytes(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) return null;

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId)) return null;
  if (!GOOGLE_ISSUERS.has(claims.iss)) return null;
  if (!Number.isFinite(claims.exp) || claims.exp + CLOCK_SKEW_SECONDS <= nowSeconds) return null;
  if (Number.isFinite(claims.iat) && claims.iat - CLOCK_SKEW_SECONDS > nowSeconds) return null;
  if (claims.email_verified !== true && claims.email_verified !== 'true') return null;

  const email = String(claims.email || '').trim().toLowerCase();
  if (!email || email.length > 254 || !email.includes('@')) return null;
  return { email, name: String(claims.name || '').trim().slice(0, 100), sub: String(claims.sub || '') };
}
