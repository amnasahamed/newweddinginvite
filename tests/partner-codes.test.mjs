import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';

function fixture() {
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
    // Like D1, a batch is all-or-nothing.
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(/^\s*SELECT\b/i.test(s.query) ? await s.all() : await s.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) { sql.exec('ROLLBACK'); throw error; }
    }
  };
  const sent = [];
  const env = {
    DB, PUBLIC_ROOT_DOMAIN: 'invitestory.in', AUTH_PEPPER: 'pepper', EMAIL_FROM: 'invitations@invitestory.in',
    EMAIL: { async send(message) { sent.push(message); } }
  };
  const call = (path, init = {}, cookie = '') => worker.fetch(new Request(`https://diy.invitestory.in${path}`, {
    ...init, headers: { 'content-type': 'application/json', origin: 'https://diy.invitestory.in', ...(cookie ? { cookie } : {}) }
  }), env, { waitUntil() {} });
  // Fast sign-up: name, email and terms, then the emailed code.
  async function signUp(email, name = 'Priya Sharma') {
    const register = await call('/api/partners/register', { method: 'POST', body: JSON.stringify({ name, email, acceptedTerms: true }) });
    assert.equal(register.status, 200, await register.clone().text());
    const code = sent.filter((m) => m.to === email).at(-1).subject.slice(0, 6);
    const verify = await call('/api/partners/register/verify', { method: 'POST', body: JSON.stringify({ email, code }) });
    assert.equal(verify.status, 201, await verify.clone().text());
    return verify.headers.get('set-cookie').split(';')[0];
  }
  const dashboard = (cookie) => call('/api/partners/dashboard', {}, cookie).then((r) => r.json());
  const choose = (cookie, couponCode) => call('/api/partners/coupon-code', { method: 'POST', body: JSON.stringify({ couponCode }) }, cookie);
  const available = (code) => call(`/api/partners/code-available?code=${encodeURIComponent(code)}`).then((r) => r.json());
  return { sql, signUp, dashboard, choose, available };
}

test('sign-up needs only name, email and terms; the account starts with a short placeholder code', async () => {
  const f = fixture();
  const cookie = await f.signUp('priya@example.com');
  const { partner } = await f.dashboard(cookie);
  assert.equal(partner.code_chosen, false);
  assert.match(partner.code, /^[A-Z0-9]{1,5}$/);
  assert.equal(partner.upi_id, '');
});

test('generated placeholder codes are at most five characters', async () => {
  const f = fixture();
  for (const [i, name] of ['Priya Sharma', 'Lo', 'X Æ', 'Venkataraman'].entries()) await f.signUp(`p${i}@example.com`, name);
  for (const { code } of f.sql.prepare('SELECT code FROM influencer_coupons').all()) assert.ok(/^[A-Z0-9]{1,5}$/.test(code), code);
});

test('a partner picks their own code once in the dashboard, stored in capitals', async () => {
  const f = fixture();
  const cookie = await f.signUp('priya@example.com');
  const response = await f.choose(cookie, 'priya25');
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { saved: true, couponCode: 'PRIYA25' });
  const { partner } = await f.dashboard(cookie);
  assert.equal(partner.code, 'PRIYA25');
  assert.equal(partner.code_chosen, true);
  assert.equal(f.sql.prepare("SELECT coupon_code FROM influencer_accounts WHERE email = 'priya@example.com'").get().coupon_code, 'PRIYA25');
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM influencer_coupons').get().n, 1, 'renamed, not duplicated');
  const again = await f.choose(cookie, 'PRIYA26');
  assert.equal(again.status, 409, 'the code cannot be changed after it is picked');
});

test('keeping the suggested placeholder code also counts as picking it', async () => {
  const f = fixture();
  const cookie = await f.signUp('priya@example.com');
  const { partner } = await f.dashboard(cookie);
  assert.equal((await f.choose(cookie, partner.code.toLowerCase())).status, 200);
  assert.equal((await f.dashboard(cookie)).partner.code_chosen, true);
});

test('codes are unique: nobody can pick a code another partner or promotion already holds', async () => {
  const f = fixture();
  f.sql.prepare("INSERT INTO influencer_coupons (code, influencer_name, influencer_email, coupon_type) VALUES ('DIWALI', 'InviteStory promotion', '', 'promotion')").run();
  const priya = await f.signUp('priya@example.com');
  const ravi = await f.signUp('ravi@example.com', 'Ravi');
  assert.equal((await f.choose(priya, 'PRIYA25')).status, 200);
  const taken = await f.choose(ravi, 'priya25');
  assert.equal(taken.status, 409);
  assert.match((await taken.json()).error, /PRIYA25 is already taken/);
  assert.equal((await f.choose(ravi, 'Diwali')).status, 409, 'promotion codes are taken too');
  f.sql.prepare("UPDATE influencer_coupons SET deleted_at = unixepoch() WHERE code = 'PRIYA25'").run();
  assert.equal((await f.choose(ravi, 'PRIYA25')).status, 409, 'archived codes stay taken');
  assert.equal((await f.dashboard(ravi)).partner.code_chosen, false, 'a refused pick leaves the account able to pick again');
});

test('a placeholder that was already used at checkout is kept', async () => {
  const f = fixture();
  const cookie = await f.signUp('priya@example.com');
  const { partner } = await f.dashboard(cookie);
  f.sql.prepare("INSERT INTO drafts (id, slug, email, config_json, upload_token_hash, expires_at, coupon_code) VALUES ('d1', 'x', 'b@example.com', '{}', 'h', unixepoch() + 60, ?)").run(partner.code);
  assert.equal((await f.choose(cookie, 'PRIYA25')).status, 409);
});

test('invalid and reserved codes are refused, and the availability check agrees', async () => {
  const f = fixture();
  const cookie = await f.signUp('priya@example.com');
  for (const code of ['AB', 'TOOLONGCODE123', 'PRI YA', 'PRIYA-25', 'प्रिया']) assert.equal((await f.choose(cookie, code)).status, 400, code);
  assert.equal((await f.choose(cookie, '')).status, 400);
  assert.equal((await f.choose(cookie, 'invitestory')).status, 409);
  assert.equal((await f.available('free')).available, false);
  assert.deepEqual(await f.available('ok'), { available: false, code: 'OK', error: 'Use 4 to 12 letters or numbers.' });
  assert.deepEqual(await f.available('newcode'), { available: true, code: 'NEWCODE', error: '' });
});

test('picking a code requires partner sign-in', async () => {
  const f = fixture();
  assert.equal((await f.choose('', 'PRIYA25')).status, 401);
});
