import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import worker from '../worker/index.js';

function fixture() {
  const sql = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).sort()) sql.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  const DB = { prepare(query) { let args = []; return { query, bind(...values) { args = values; return this; }, async first() { return sql.prepare(query).get(...args) || null; }, async all() { return { results: sql.prepare(query).all(...args) }; }, async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; } }; }, async batch(statements) { const results = []; for (const s of statements) results.push(await (/^\s*SELECT/.test(s.query) ? s.all() : s.run())); return results; } };
  const env = { DB, AUTH_PEPPER: 'test-pepper', PUBLIC_ROOT_DOMAIN: 'invitestory.in', STUDIO_HOST: 'diy.invitestory.in' };
  const now = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO admin_sessions(token_hash,expires_at) VALUES (?,?)').run(createHash('sha256').update('admin').digest('hex'), now + 600);
  const admin = (path, cookie = '__Host-invitestory_admin=admin') => worker.fetch(new Request(`https://diy.invitestory.in${path}`, { headers: cookie ? { cookie } : {} }), env, { waitUntil() {} });
  const add = (slug, email, { currency = 'INR', amount = 99900, ago = 0, coupon = null, commission = 0, support = 'none', refund = 'none', lifecycle = 'active' } = {}) =>
    sql.prepare(`INSERT INTO invitations(slug,email,config_json,payment_id,published_at,currency,amount_paise,coupon_code,commission_paise,support_status,refund_status,lifecycle_status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(slug, email, JSON.stringify({ couple: { groom: 'A', bride: slug } }), `pay_${slug}`, now - ago, currency, amount, coupon, commission, support, refund, lifecycle);
  return { sql, admin, add, now };
}

test('admin overview compares periods, keeps currencies apart and lists what needs attention', async () => {
  const f = fixture();
  f.sql.exec("INSERT INTO influencer_coupons(code,influencer_name,influencer_email,commission_bps) VALUES ('MAYA','Maya','maya@example.com',2500)");
  f.add('one', 'a@example.com', { coupon: 'MAYA', commission: 24975 });
  f.add('two', 'B@example.com', { currency: 'USD', amount: 1400, ago: 86400, support: 'open' });
  f.add('three', 'a@example.com', { ago: 40 * 86400, refund: 'requested' });
  const response = await f.admin('/api/admin/overview?days=30');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const data = await response.json();
  assert.equal(data.days, 30);
  assert.equal(data.current.sales, 2);
  assert.equal(data.current.inr_paise, 99900);
  assert.equal(data.current.usd_cents, 1400);
  assert.equal(data.previous.sales, 1);
  assert.equal(data.lifetime.customers, 2);
  assert.equal(data.series.reduce((sum, day) => sum + day.sales, 0), 2);
  assert.deepEqual(data.topCoupons.map((c) => [c.code, c.sales]), [['MAYA', 1]]);
  assert.equal(data.recent[0].slug, 'one');
  assert.equal(data.attention.open_support, 1);
  assert.equal(data.attention.refund_attention, 1);
  assert.equal(data.attention.missingUpi, 1);
  assert.deepEqual(data.partners.outstanding, [{ currency: 'INR', partners: 1, owedPaise: 24975 }]);
});

test('admin purchases filter by status, currency and customer, and sort by amount', async () => {
  const f = fixture();
  f.add('cheap', 'a@example.com', { amount: 49900 });
  f.add('dear', 'b@example.com', { amount: 149900, support: 'open', ago: 10 });
  f.add('usd', 'b@example.com', { currency: 'USD', amount: 1400, lifecycle: 'archived', ago: 20 });
  const slugs = async (query) => (await (await f.admin(`/api/admin/purchases?${query}`)).json()).purchases.map((p) => p.slug);
  assert.deepEqual(await slugs('status=support'), ['dear']);
  assert.deepEqual(await slugs('status=archived'), ['usd']);
  assert.deepEqual(await slugs('currency=USD'), ['usd']);
  assert.deepEqual(await slugs('email=B@example.com'), ['dear', 'usd']);
  assert.deepEqual(await slugs('currency=INR&sort=amount_desc'), ['dear', 'cheap']);
  assert.deepEqual(await slugs('sort=oldest'), ['usd', 'dear', 'cheap']);
  const unknown = await (await f.admin('/api/admin/purchases?status=drop%20table&sort=x')).json();
  assert.equal(unknown.purchases.length, 3);
  assert.equal(unknown.filters.status, 'all');
  assert.equal(unknown.filters.sort, 'newest');
});

test('admin customers are grouped by email with totals per currency and paged', async () => {
  const f = fixture();
  f.add('one', 'a@example.com', { ago: 100 });
  f.add('two', 'A@example.com', { currency: 'USD', amount: 1400, ago: 50 });
  f.add('three', 'b@example.com', { ago: 10, support: 'open' });
  const page = await (await f.admin('/api/admin/customers?limit=1&sort=orders')).json();
  assert.equal(page.pagination.total, 2);
  assert.equal(page.customers.length, 1);
  assert.deepEqual([page.customers[0].email, page.customers[0].orders, page.customers[0].inrPaise, page.customers[0].usdCents], ['a@example.com', 2, 99900, 1400]);
  const next = await (await f.admin('/api/admin/customers?limit=1&offset=1&sort=orders')).json();
  assert.equal(next.customers[0].email, 'b@example.com');
  assert.equal(next.customers[0].openSupport, 1);
  const search = await (await f.admin('/api/admin/customers?q=b%40')).json();
  assert.deepEqual(search.customers.map((c) => c.email), ['b@example.com']);
});

test('new admin endpoints require an admin session', async () => {
  const f = fixture();
  for (const path of ['/api/admin/overview', '/api/admin/customers']) assert.equal((await f.admin(path, '')).status, 401);
});

test('every element admin.js looks up by id exists in admin.html', () => {
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const script = readFileSync(new URL('../admin.js', import.meta.url), 'utf8');
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const used = [...new Set([...script.matchAll(/(?:getElementById|\$)\('([^']+)'\)/g)].map((m) => m[1]))];
  assert.ok(used.length > 50);
  assert.deepEqual(used.filter((id) => !ids.has(id)), []);
});
