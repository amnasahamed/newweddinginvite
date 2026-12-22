import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';
import { verifyGoogleIdToken, resetGoogleKeyCache } from '../worker/google-auth.js';

const CLIENT_ID = 'test-client.apps.googleusercontent.com';
const KID = 'test-key-1';

const { privateKey, publicKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
);
const publicJwk = await crypto.subtle.exportKey('jwk', publicKey);
const otherKeys = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
  true,
  ['sign', 'verify']
);

const encode = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

async function idToken(overrides = {}, { key = privateKey, kid = KID } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1234567890', email: 'Maya@Example.com',
    email_verified: true, name: 'Maya Creator', iat: now, exp: now + 3600, ...overrides
  };
  const head = encode({ alg: 'RS256', kid, typ: 'JWT' });
  const body = encode(claims);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${Buffer.from(signature).toString('base64url')}`;
}

let certFetches = 0;
async function certsFetch(url) {
  assert.equal(url, 'https://www.googleapis.com/oauth2/v3/certs');
  certFetches++;
  return new Response(JSON.stringify({ keys: [{ ...publicJwk, kid: KID, alg: 'RS256', use: 'sig' }] }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' }
  });
}

test('accepts a valid Google ID token and normalises the email', async () => {
  resetGoogleKeyCache();
  const identity = await verifyGoogleIdToken(await idToken(), CLIENT_ID, { fetchImpl: certsFetch });
  assert.deepEqual(identity, { email: 'maya@example.com', name: 'Maya Creator', sub: '1234567890' });
});

test('caches Google signing keys between verifications', async () => {
  resetGoogleKeyCache();
  certFetches = 0;
  await verifyGoogleIdToken(await idToken(), CLIENT_ID, { fetchImpl: certsFetch });
  await verifyGoogleIdToken(await idToken(), CLIENT_ID, { fetchImpl: certsFetch });
  assert.equal(certFetches, 1);
});

test('rejects tokens with the wrong audience, issuer, expiry, unverified email or a forged signature', async () => {
  resetGoogleKeyCache();
  const verify = async (token) => verifyGoogleIdToken(token, CLIENT_ID, { fetchImpl: certsFetch });
  const now = Math.floor(Date.now() / 1000);
  assert.equal(await verify(await idToken({ aud: 'someone-else.apps.googleusercontent.com' })), null);
  assert.equal(await verify(await idToken({ iss: 'https://evil.example.com' })), null);
  assert.equal(await verify(await idToken({ exp: now - 600, iat: now - 4200 })), null);
  assert.equal(await verify(await idToken({ iat: now + 900 })), null);
  assert.equal(await verify(await idToken({ email_verified: false })), null);
  assert.equal(await verify(await idToken({ email: '' })), null);
  assert.equal(await verify(await idToken({}, { key: otherKeys.privateKey })), null, 'signed by a key Google did not publish');
  assert.equal(await verify(await idToken({}, { kid: 'unknown-kid' })), null);
  const [head, , sig] = (await idToken()).split('.');
  assert.equal(await verify(`${head}.${encode({ email: 'admin@example.com', email_verified: true, aud: CLIENT_ID })}.${sig}`), null, 'tampered claims');
  assert.equal(await verify('not-a-token'), null);
  assert.equal(await verifyGoogleIdToken(await idToken(), '', { fetchImpl: certsFetch }), null, 'no client id configured');
});

test('throws when Google keys cannot be fetched so callers can answer 503', async () => {
  resetGoogleKeyCache();
  await assert.rejects(
    verifyGoogleIdToken(await idToken(), CLIENT_ID, { fetchImpl: async () => new Response('down', { status: 500 }) })
  );
});

/* ---------- Worker endpoints ---------- */

function fixture(envOverrides = {}) {
  const sql = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    sql.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  const DB = {
    prepare(query) {
      let args = [];
      return {
        query,
        bind(...values) { args = values; return this; },
        async first() { return sql.prepare(query).get(...args) || null; },
        async all() { return { results: sql.prepare(query).all(...args) }; },
        async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; }
      };
    },
    async batch(statements) { return Promise.all(statements.map((s) => /^\s*SELECT\b/i.test(s.query) ? s.all() : s.run())); }
  };
  const env = { DB, PUBLIC_ROOT_DOMAIN: 'invitestory.in', GOOGLE_CLIENT_ID: CLIENT_ID, ADMIN_EMAIL: 'owner@example.com', ...envOverrides };
  async function post(path, body) {
    return worker.fetch(new Request(`https://diy.invitestory.in${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://diy.invitestory.in' },
      body: JSON.stringify(body)
    }), env, { waitUntil() {} });
  }
  async function get(path, cookie = '') {
    return worker.fetch(new Request(`https://diy.invitestory.in${path}`, { headers: cookie ? { cookie } : {} }), env, { waitUntil() {} });
  }
  return { sql, env, post, get };
}

const realFetch = globalThis.fetch;
test.beforeEach(() => { resetGoogleKeyCache(); globalThis.fetch = certsFetch; });
test.afterEach(() => { globalThis.fetch = realFetch; });

test('config endpoint exposes the public client ID, or null when Google sign-in is off', async () => {
  assert.deepEqual(await (await fixture().get('/api/auth/google/config')).json(), { clientId: CLIENT_ID });
  assert.deepEqual(await (await fixture({ GOOGLE_CLIENT_ID: '' }).get('/api/auth/google/config')).json(), { clientId: null });
});

test('customer Google sign-in creates one account per email and reuses it for email-code customers', async () => {
  const f = fixture();
  f.sql.prepare('INSERT INTO clients (id, email) VALUES (?, ?)').run('existing', 'maya@example.com');
  const response = await f.post('/api/auth/google', { credential: await idToken() });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual((await response.json()).client, { email: 'maya@example.com' });
  assert.match(response.headers.get('set-cookie'), /^__Host-invitestory_session=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Lax/);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 1);
  const me = await f.get('/api/auth/me', response.headers.get('set-cookie').split(';')[0]);
  assert.deepEqual((await me.json()).client, { email: 'maya@example.com' });
});

test('customer Google sign-in rejects bad tokens and is unavailable without a client ID', async () => {
  const f = fixture();
  assert.equal((await f.post('/api/auth/google', { credential: await idToken({ aud: 'other' }) })).status, 401);
  assert.equal((await f.post('/api/auth/google', {})).status, 400);
  assert.equal((await fixture({ GOOGLE_CLIENT_ID: '' }).post('/api/auth/google', { credential: await idToken() })).status, 503);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM client_sessions').get().n, 0);
});

test('admin Google sign-in only admits the configured administrator email', async () => {
  const f = fixture();
  const stranger = await f.post('/api/admin/google', { credential: await idToken() });
  assert.equal(stranger.status, 403);
  assert.equal(stranger.headers.get('set-cookie'), null);
  const unverified = await f.post('/api/admin/google', { credential: await idToken({ email: 'owner@example.com', email_verified: false }) });
  assert.equal(unverified.status, 401);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM admin_sessions').get().n, 0);

  const owner = await f.post('/api/admin/google', { credential: await idToken({ email: 'Owner@Example.com' }) });
  assert.equal(owner.status, 200, await owner.clone().text());
  const me = await f.get('/api/admin/me', owner.headers.get('set-cookie').split(';')[0]);
  assert.deepEqual(await me.json(), { admin: true });
});

test('Google button is skipped inside Instagram and Facebook in-app browsers', async () => {
  globalThis.navigator ??= { userAgent: '' };
  const { googleSignInSupported } = await import('../google-signin.js');
  assert.equal(googleSignInSupported('Mozilla/5.0 (iPhone) Mobile/15E148 Instagram 350.0.0.0'), false);
  assert.equal(googleSignInSupported('Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/480.0]'), false);
  assert.equal(googleSignInSupported('Mozilla/5.0 (Linux; Android 15; wv) Chrome/131 [FB_IAB/FB4A;FBAV/480.0]'), false);
  assert.equal(googleSignInSupported('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131 Mobile Safari/537.36'), true);
  assert.equal(googleSignInSupported('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1'), true);
});

test('content security policy allows Google Identity Services script, button frame, styles and calls', async () => {
  const response = await fixture().get('/api/auth/google/config');
  const csp = Object.fromEntries(response.headers.get('content-security-policy').split(';').map((part) => {
    const [name, ...values] = part.trim().split(/\s+/);
    return [name, values];
  }));
  assert.ok(csp['script-src'].includes('https://accounts.google.com/gsi/client'));
  assert.ok(csp['frame-src'].includes('https://accounts.google.com/gsi/'));
  assert.ok(csp['connect-src'].includes('https://accounts.google.com/gsi/'));
  assert.ok(csp['style-src'].includes('https://accounts.google.com/gsi/style'));
});

test('partner Google sign-in creates the account in one step once terms are accepted, then signs in', async () => {
  const f = fixture();
  const noTerms = await f.post('/api/partners/auth/google', { credential: await idToken() });
  assert.equal(noTerms.status, 404);
  assert.equal((await noTerms.json()).needsTerms, true);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM influencer_coupons').get().n, 0);

  const created = await f.post('/api/partners/auth/google', { credential: await idToken(), acceptedTerms: true, email: 'someone-else@example.com' });
  assert.equal(created.status, 201, await created.clone().text());
  const coupon = f.sql.prepare('SELECT * FROM influencer_coupons').get();
  assert.equal(coupon.influencer_email, 'maya@example.com', 'the Google-verified email is used');
  assert.equal(coupon.influencer_name, 'Maya Creator');
  assert.ok(coupon.code.length <= 5, coupon.code);
  assert.equal(coupon.discount_bps, 2500);
  assert.equal(coupon.commission_bps, 2500);
  const dashboard = await f.get('/api/partners/dashboard', created.headers.get('set-cookie').split(';')[0]);
  assert.equal(dashboard.status, 200);
  assert.equal((await dashboard.json()).partner.code_chosen, false, 'code still to be picked in the dashboard');

  const again = await f.post('/api/partners/auth/google', { credential: await idToken() });
  assert.equal(again.status, 200);
  assert.match(again.headers.get('set-cookie'), /^__Host-invitestory_partner=/);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM influencer_coupons').get().n, 1);
});
