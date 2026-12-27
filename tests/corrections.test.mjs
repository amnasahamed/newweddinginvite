import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import worker from '../worker/index.js';
import { calendarDeadline } from '../invitation-policy.js';
import { WEDDING_TRACKS } from '../music-catalog.js';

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
    async batch(statements) { return Promise.all(statements.map((s) => /^\s*SELECT\b/i.test(s.query) ? s.all() : s.run())); }
  };
  const now = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO clients (id, email) VALUES (?, ?)').run('owner', 'owner@example.com');
  sql.prepare('INSERT INTO client_sessions (token_hash, client_id, expires_at) VALUES (?, ?, ?)')
    .run(createHash('sha256').update('test-session').digest('hex'), 'owner', now + 3600);
  sql.prepare('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)')
    .run(createHash('sha256').update('admin-test-session').digest('hex'), now + 3600);
  sql.prepare('INSERT INTO invitations (slug,email,config_json,payment_id,published_at,edit_until,hosted_until) VALUES (?,?,?,?,?,?,?)')
    .run('our-wedding', 'owner@example.com', JSON.stringify({ couple: { groom: 'Before' } }), 'pay-test', now, now + 432000, now + 15552000);
  const env = { DB, PUBLIC_ROOT_DOMAIN: 'invitestory.in', MEDIA: { async put() {}, async delete() {} }, ASSETS: { async fetch() { return new Response('<html><head></head><body>Invitation</body></html>'); } } };
  const pending = [];
  async function request(path, options = {}, authenticated = true) {
    const headers = new Headers(options.headers);
    if (authenticated) headers.set('cookie', '__Host-invitestory_session=test-session');
    headers.set('origin', 'https://diy.invitestory.in');
    return worker.fetch(new Request(`https://diy.invitestory.in${path}`, { ...options, headers }), env, { waitUntil(promise) { pending.push(promise); } });
  }
  async function adminRequest(path, options = {}) {
    const headers = new Headers(options.headers);
    headers.set('cookie', '__Host-invitestory_admin=admin-test-session');
    headers.set('origin', 'https://diy.invitestory.in');
    return worker.fetch(new Request(`https://diy.invitestory.in${path}`, { ...options, headers }), env, {});
  }
  function correction(config = { doorStyleId: '3', theme: 'emerald', couple: { groom: 'Corrected', bride: 'Bride' }, event: { occasionType: 'engagement', occasionLabel: 'Engagement' }, media: { audioTrackId: 'wedding-1' } }) {
    const body = new FormData(); body.set('config', JSON.stringify(config)); return { method: 'PATCH', body };
  }
  return { sql, env, request, adminRequest, correction, now, pending };
}

test('paid buyer without a pre-existing account can correct by verified delivery email; link and deadlines stay fixed', async () => {
  const f = fixture();
  const before = f.sql.prepare('SELECT * FROM invitations').get();
  const response = await f.request('/api/invitations/our-wedding', f.correction());
  assert.equal(response.status, 200, await response.text());
  const after = f.sql.prepare('SELECT * FROM invitations').get();
  assert.equal(JSON.parse(after.config_json).couple.groom, 'Corrected');
  assert.equal(JSON.parse(after.config_json).media.audioTrackId, 'wedding-1');
  assert.equal(JSON.parse(after.config_json).doorStyleId, '3');
  assert.equal(JSON.parse(after.config_json).theme, 'emerald');
  assert.equal(JSON.parse(after.config_json).event.occasionType, 'engagement');
  for (const key of ['slug','published_at','edit_until','hosted_until','payment_id']) assert.equal(after[key], before[key]);
  const second = await f.request('/api/invitations/our-wedding', f.correction());
  assert.equal(second.status, 200);

  const publicResponse = await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current'), f.env, {});
  const publicConfig = (await publicResponse.json()).config;
  assert.equal(publicConfig.doorStyleId, '3');
  assert.equal(publicConfig.theme, 'emerald');
  assert.equal(publicConfig.event.occasionType, 'engagement');
});

test('existing INR and USD purchases retain payment details and deadlines when corrected at the new price', async () => {
  for (const [currency, originalAmount, amount, discount, commission] of [
    ['INR', 49900, 44910, 4990, 4491],
    ['USD', 900, 810, 90, 81]
  ]) {
    const f = fixture();
    f.env.INVITATION_PRICE_PAISE = '199900';
    f.sql.prepare(`UPDATE invitations SET currency = ?, original_amount_paise = ?, amount_paise = ?,
      discount_paise = ?, commission_paise = ?, coupon_code = 'OLD10', razorpay_order_id = 'old-order'
      WHERE slug = 'our-wedding'`).run(currency, originalAmount, amount, discount, commission);
    const before = f.sql.prepare('SELECT * FROM invitations').get();
    const settings = await (await f.request(`/api/settings?region=${currency === 'USD' ? 'international' : 'india'}`)).json();
    assert.equal(settings.amountPaise, currency === 'USD' ? 1900 : 199900);
    const response = await f.request('/api/invitations/our-wedding', f.correction());
    assert.equal(response.status, 200, await response.text());
    const after = f.sql.prepare('SELECT * FROM invitations').get();
    for (const key of Object.keys(before).filter(key => !['config_json', 'audio_key', 'og_image_key'].includes(key))) {
      assert.equal(after[key], before[key], `${currency}: ${key} must remain unchanged`);
    }
    const guest = await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current'), f.env, {});
    assert.equal(guest.status, 200);
    assert.equal((await guest.json()).config.couple.groom, 'Corrected');
    f.sql.close();
  }
});

test('paid customers can repeatedly change doors without changing their link or extending deadlines', async () => {
  const f = fixture();
  const before = f.sql.prepare('SELECT * FROM invitations').get();
  for (const doorStyleId of ['1', '2', '3', '1', '3', '2']) {
    const response = await f.request('/api/invitations/our-wedding', f.correction({
      doorStyleId, couple: { groom: 'Before', bride: 'Partner' }, event: {}, media: {}
    }));
    assert.equal(response.status, 200, await response.text());
    const after = f.sql.prepare('SELECT * FROM invitations').get();
    assert.equal(JSON.parse(after.config_json).doorStyleId, doorStyleId);
    for (const key of ['slug', 'published_at', 'edit_until', 'hosted_until', 'payment_id']) assert.equal(after[key], before[key]);
    const publicResponse = await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current?design=1'), f.env, {});
    assert.equal((await publicResponse.json()).config.doorStyleId, doorStyleId);
  }
  f.sql.prepare('UPDATE invitations SET edit_until = ?, published_at = ?').run(f.now, f.now - 370 * 86400);
  assert.equal((await f.request('/api/invitations/our-wedding', f.correction())).status, 403);
  assert.equal(JSON.parse(f.sql.prepare('SELECT config_json FROM invitations').get().config_json).doorStyleId, '2');
});

test('corrections require sign-in and ownership', async () => {
  const f = fixture();
  assert.equal((await f.request('/api/invitations/our-wedding', f.correction(), false)).status, 401);
  f.sql.prepare('UPDATE invitations SET email = ?').run('someone-else@example.com');
  assert.equal((await f.request('/api/invitations/our-wedding', f.correction())).status, 404);
  const list = await (await f.request('/api/invitations/mine')).json();
  assert.equal(list.invitations.length, 0);
});

test('included editing deadline is enforced after six months', async () => {
  const f = fixture();
  f.sql.prepare('UPDATE invitations SET edit_until = ?, published_at = ?').run(f.now, f.now - 370 * 86400);
  assert.equal((await f.request('/api/invitations/our-wedding', f.correction())).status, 403);
  assert.equal(JSON.parse(f.sql.prepare('SELECT config_json FROM invitations').get().config_json).couple.groom, 'Before');
});

test('guest page, API and existing media remain accessible after the guaranteed hosting period', async () => {
  const f = fixture();
  f.env.MEDIA.get = async () => ({ body: new Uint8Array([1,2,3]), writeHttpMetadata(headers) { headers.set('content-type', 'image/png'); }, httpEtag: 'test' });
  f.sql.prepare('UPDATE invitations SET hosted_until = ?, audio_key = ?, og_image_key = ?').run(f.now - 1, 'audio.wav', 'image.png');
  for (const path of ['/', '/api/public/current', '/media/our-wedding/soundtrack', '/og/our-wedding.png']) {
    const response = await worker.fetch(new Request(`https://our-wedding.invitestory.in${path}`), f.env, {});
    assert.equal(response.status, 200, path);
  }
  f.sql.exec('UPDATE invitations SET hosted_until = NULL');
  assert.equal((await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current'), f.env, {})).status, 200);
});

test('unknown track URLs cannot be persisted and missing custom upload is rejected', async () => {
  const f = fixture();
  const response = await f.request('/api/invitations/our-wedding', f.correction({ media: { audioTrackId: 'https://bad.example/song', audioUrl: 'https://bad.example/song' } }));
  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(f.sql.prepare('SELECT config_json FROM invitations').get().config_json).media, { audioTrackId: null, hasCustomAudio: false });
  assert.equal((await f.request('/api/invitations/our-wedding', f.correction({ media: { hasCustomAudio: true } }))).status, 400);
});

test('all ten included tracks have local media and source/license attribution', () => {
  assert.equal(WEDDING_TRACKS.length, 10);
  for (const track of WEDDING_TRACKS) {
    assert.ok(statSync(new URL(`../public${track.url}`, import.meta.url)).size > 100000);
    assert.equal(track.license, 'https://creativecommons.org/licenses/by/4.0/');
    assert.ok(track.source.includes(track.isrc));
  }
});


test('a pending INR checkout keeps its old price and receipt after the price increase', async (t) => {
  const f = fixture();
  f.env.RAZORPAY_KEY_ID = 'rzp_test_sample';
  t.mock.method(globalThis, 'fetch', async () => Response.json({id:'payment-new',status:'captured',order_id:'order-test',amount:49900,currency:'INR'}));
  f.env.RAZORPAY_KEY_SECRET = 'local-test-secret';
  let receipt;
  f.env.EMAIL_FROM = 'invitations@invitestory.in';
  f.env.EMAIL = { async send(message) { receipt = message; } };
  f.sql.prepare('INSERT INTO projects (id, client_id, title, config_json) VALUES (?,?,?,?)').run('project-test', 'owner', 'Draft', '{}');
  f.sql.prepare(`INSERT INTO drafts (id,slug,email,config_json,razorpay_order_id,upload_token_hash,expires_at,terms_version,client_id,project_id)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run('draft-test', 'new-wedding', 'owner@example.com', JSON.stringify({couple:{groom:'Paid snapshot'},media:{audioTrackId:'wedding-2'}}), 'order-test', 'unused', f.now + 3600, '2026-09-05', 'owner', 'project-test');
  f.env.INVITATION_PRICE_PAISE = '99900';
  f.sql.prepare('UPDATE drafts SET amount_paise = ?, original_amount_paise = ?, currency = ? WHERE id = ?')
    .run(49900, 49900, 'INR', 'draft-test');
  const signature = createHmac('sha256', 'local-test-secret').update('order-test|payment-new').digest('hex');
  const response = await f.request('/api/payments/verify', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({razorpay_order_id:'order-test',razorpay_payment_id:'payment-new',razorpay_signature:signature})});
  assert.equal(response.status, 200, await response.text());
  await Promise.all(f.pending);
  assert.equal(receipt.to, 'owner@example.com');
  assert.match(receipt.text, /Thank you for choosing Vowvel/);
  assert.match(receipt.text, /https:\/\/new-wedding.invitestory.in/);
  assert.match(receipt.html, /COPY &amp; SHARE/);
  assert.match(receipt.html, />https:\/\/new-wedding.invitestory.in<\/a>/);
  assert.match(receipt.html, /Open invitation/);
  assert.match(receipt.text, /499\.00/);
  assert.doesNotMatch(receipt.text, /999\.00/);
  const invitation = f.sql.prepare('SELECT * FROM invitations WHERE slug = ?').get('new-wedding');
  assert.equal(invitation.amount_paise, 49900);
  assert.equal(invitation.original_amount_paise, 49900);
  assert.equal(invitation.currency, 'INR');
  assert.equal(invitation.edit_until, calendarDeadline(invitation.published_at));
  assert.equal(invitation.hosted_until, invitation.edit_until);
  const published = new Date(invitation.published_at * 1000);
  const hosted = new Date(invitation.hosted_until * 1000);
  assert.equal(hosted.getUTCFullYear()*12+hosted.getUTCMonth() - (published.getUTCFullYear()*12+published.getUTCMonth()), 6);
  const project = f.sql.prepare('SELECT * FROM projects WHERE id = ?').get('project-test');
  assert.equal(project.status, 'published');
  assert.equal(project.config_json, invitation.config_json);
});

test('permanent influencer coupon can be reused and server calculates discount and commission', async () => {
  const f = fixture();
  f.env.RAZORPAY_KEY_ID = 'rzp_test';
  f.env.RAZORPAY_KEY_SECRET = 'secret';
  f.env.AUTH_PEPPER = 'pepper';
  f.sql.prepare(`INSERT INTO influencer_coupons (code, influencer_name, influencer_email, discount_bps, commission_bps)
    VALUES (?,?,?,?,?)`).run('CREATOR10', 'Creator', 'creator@example.com', 1000, 1000);
  let orderNumber = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ id: `order-coupon-${++orderNumber}` }), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    const config = { doorStyleId: '1', theme: 'champagne', couple: { groom: 'A', bride: 'B' }, event: { venueName: 'Venue' }, media: {} };
    for (const slug of ['coupon-one', 'coupon-two']) {
      const response = await f.request('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        email: 'buyer@example.com', slug, config, termsAccepted: true, termsVersion: '2026-10-04', publicLinkAcknowledged: true,
        couponCode: 'creator10'
      }) });
      assert.equal(response.status, 200, await response.text());
    }
    const drafts = f.sql.prepare('SELECT coupon_code, original_amount_paise, amount_paise, discount_paise, commission_paise FROM drafts WHERE coupon_code = ? ORDER BY slug').all('CREATOR10');
    assert.equal(drafts.length, 2);
    assert.deepEqual({ ...drafts[0] }, { coupon_code: 'CREATOR10', original_amount_paise: 199900, amount_paise: 179910, discount_paise: 19990, commission_paise: 17991 });
    assert.deepEqual({ ...drafts[1] }, { ...drafts[0] });
  } finally { globalThis.fetch = originalFetch; }
});

test('admin can bulk-create promotion coupons and a successful-use limit stops later checkouts', async () => {
  const f = fixture();
  const bulk = await f.adminRequest('/api/admin/coupons/bulk', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prefix: 'META', count: 2, suffixLength: 8, discountPercent: 15, maxRedemptions: 1, active: true, notes: 'Meta launch' })
  });
  const bulkResult = await bulk.json();
  assert.equal(bulk.status, 201, JSON.stringify(bulkResult));
  assert.equal(bulkResult.codes.length, 2);
  assert.notEqual(bulkResult.codes[0], bulkResult.codes[1]);
  assert.match(bulkResult.codes[0], /^META-[23456789A-HJ-NP-Z]{8}$/);
  assert.match(bulkResult.codes[1], /^META-[23456789A-HJ-NP-Z]{8}$/);
  const coupon = f.sql.prepare('SELECT * FROM influencer_coupons WHERE code = ?').get(bulkResult.codes[0]);
  assert.equal(coupon.coupon_type, 'promotion');
  assert.equal(coupon.discount_bps, 1500);
  assert.equal(coupon.commission_bps, 0);
  assert.equal(coupon.max_redemptions, 1);

  f.sql.prepare(`INSERT INTO invitations (slug,email,config_json,payment_id,published_at,edit_until,hosted_until,coupon_code)
    VALUES (?,?,?,?,?,?,?,?)`).run('promo-sale', 'buyer@example.com', '{}', 'pay-promo', f.now, f.now + 100, f.now + 1000, bulkResult.codes[0]);
  const validation = await f.request(`/api/coupons/${bulkResult.codes[0]}`, {}, false);
  assert.equal(validation.status, 409);
  assert.match((await validation.json()).error, /usage limit/i);
});

test('admin deletes unused coupons and safely archives coupons with sales', async () => {
  const f = fixture();
  f.sql.prepare(`INSERT INTO influencer_coupons (code, influencer_name, influencer_email, discount_bps, commission_bps, coupon_type)
    VALUES ('UNUSED10', 'Vowvel promotion', '', 1000, 0, 'promotion'), ('USED10', 'Vowvel promotion', '', 1000, 0, 'promotion')`).run();
  f.sql.prepare(`INSERT INTO invitations (slug,email,config_json,payment_id,published_at,edit_until,hosted_until,coupon_code)
    VALUES (?,?,?,?,?,?,?,?)`).run('used-sale', 'buyer@example.com', '{}', 'pay-used', f.now, f.now + 100, f.now + 1000, 'USED10');

  const unused = await f.adminRequest('/api/admin/coupons/UNUSED10', { method: 'DELETE' });
  assert.deepEqual(await unused.json(), { deleted: true, archived: false });
  assert.equal(f.sql.prepare("SELECT COUNT(*) AS count FROM influencer_coupons WHERE code = 'UNUSED10'").get().count, 0);

  const used = await f.adminRequest('/api/admin/coupons/USED10', { method: 'DELETE' });
  assert.deepEqual(await used.json(), { deleted: true, archived: true });
  const archived = f.sql.prepare("SELECT active, deleted_at FROM influencer_coupons WHERE code = 'USED10'").get();
  assert.equal(archived.active, 0);
  assert.ok(archived.deleted_at);
  const list = await (await f.adminRequest('/api/admin/coupons')).json();
  assert.equal(list.coupons.some((coupon) => coupon.code === 'USED10'), false);
});

test('public partner registration requires email OTP and dashboard keeps buyers anonymous', async () => {
  const f = fixture();
  let deliveredEmail;
  f.env.AUTH_PEPPER = 'partner-test-pepper';
  f.env.EMAIL_FROM = 'invitations@invitestory.in';
  f.env.EMAIL = { async send(payload) { deliveredEmail = payload; } };
  const register = await f.request('/api/partners/register', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      name: 'Maya Creator', email: 'maya@example.com', instagramId: '@mayacreates', upiId: 'maya@ybl', acceptedTerms: true
    })
  }, false);
  assert.equal(register.status, 200, await register.text());
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS count FROM influencer_coupons').get().count, 0);
  const code = deliveredEmail.subject.match(/^([0-9]{6})/)?.[1];
  assert.match(code, /^\d{6}$/);
  const verify = await f.request('/api/partners/register/verify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'maya@example.com', code })
  }, false);
  assert.equal(verify.status, 201, await verify.text());
  const cookie = verify.headers.get('set-cookie').split(';')[0];
  const coupon = f.sql.prepare('SELECT * FROM influencer_coupons').get();
  assert.equal(coupon.discount_bps, 2500);
  assert.equal(coupon.commission_bps, 2500);
  assert.equal(coupon.upi_id, 'maya@ybl');
  f.sql.prepare(`INSERT INTO invitations (slug,email,config_json,payment_id,published_at,coupon_code,amount_paise,commission_paise)
    VALUES (?,?,?,?,?,?,?,?)`).run('partner-sale', 'private-buyer@example.com', '{}', 'pay-partner', f.now, coupon.code, 44910, 4491);
  const dashboard = await worker.fetch(new Request('https://diy.invitestory.in/api/partners/dashboard', { headers: { cookie } }), f.env, {});
  const dashboardText = await dashboard.text();
  assert.equal(dashboard.status, 200, dashboardText);
  const payload = JSON.parse(dashboardText);
  assert.equal(payload.partner.code, coupon.code);
  assert.equal(payload.stats.sales, 1);
  assert.equal(payload.sales[0].commissionPaise, 4491);
  assert.ok(!JSON.stringify(payload).includes('private-buyer@example.com'));
});

test('99 percent coupons work for individual, bulk and edited coupons; invalid discounts fail', async () => {
  const f = fixture();
  const save = (body, path = '/api/admin/coupons', method = 'POST') => f.adminRequest(path, {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  assert.equal((await save({ code: 'SAVE99', couponType: 'promotion', discountPercent: 99 })).status, 200);
  assert.equal(f.sql.prepare('SELECT discount_bps FROM influencer_coupons WHERE code = ?').get('SAVE99').discount_bps, 9900);
  assert.equal((await save({ code: 'PARTNER99', influencerName: 'Partner', influencerEmail: 'partner@example.com', discountPercent: 99, commissionPercent: 10 })).status, 200);
  assert.equal((await save({ couponType: 'promotion', discountPercent: 98 }, '/api/admin/coupons/SAVE99', 'PATCH')).status, 200);
  assert.equal((await save({ couponType: 'promotion', discountPercent: 99 }, '/api/admin/coupons/SAVE99', 'PATCH')).status, 200);
  assert.equal((await save({ prefix: 'BULK', count: 2, discountPercent: 99 }, '/api/admin/coupons/bulk')).status, 201);
  for (const discountPercent of [100, -1, 'invalid']) {
    assert.equal((await save({ code: 'INVALID', couponType: 'promotion', discountPercent })).status, 400);
    assert.equal((await save({ prefix: 'BAD', count: 1, discountPercent }, '/api/admin/coupons/bulk')).status, 400);
  }
  const quote = await (await f.request('/api/coupons/SAVE99')).json();
  assert.equal(quote.discountPercent, 99);
  assert.equal(quote.amountPaise, 1999);
});

test('admin verification binds OTP to entered email, rejects wrong codes and prevents reuse', async () => {
  const f = fixture();
  let email;
  Object.assign(f.env, { ADMIN_EMAIL: 'admin@example.com', AUTH_PEPPER: 'test-pepper', EMAIL_FROM: 'invitations@example.com', EMAIL: { async send(message) { email = message; } } });
  const post = (path, body) => f.request(`/api/admin/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, false);
  assert.equal((await post('request-code', { email: 'admin@example.com' })).status, 200);
  const code = email.subject.match(/\d{6}/)[0];
  assert.equal((await post('verify-code', { email: 'other@example.com', code })).status, 401);
  assert.equal((await post('verify-code', { code })).status, 401);
  assert.equal((await post('verify-code', { email: 'admin@example.com', code: code === '000000' ? '111111' : '000000' })).status, 401);
  const response = await post('verify-code', { email: 'admin@example.com', code });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /__Host-invitestory_admin=.*HttpOnly; Secure/);
  assert.equal((await post('verify-code', { email: 'admin@example.com', code })).status, 401);
});

test('coupon migration preserves existing coupon fields and related data', () => {
  const sql = new DatabaseSync(':memory:');
  const migrations = readdirSync(new URL('../migrations/', import.meta.url)).sort();
  for (const name of migrations.filter(name => !name.startsWith('0017'))) sql.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  sql.exec(`INSERT INTO influencer_coupons (code,influencer_name,influencer_email,discount_bps,commission_bps,notes,upi_id,instagram_id,coupon_type,max_redemptions,deleted_at) VALUES ('EXISTING','Partner','partner@example.com',5000,1000,'Keep notes','partner@bank','partner','partner',10,123);
    INSERT INTO influencer_accounts (email,coupon_code) VALUES ('partner@example.com','EXISTING');
    INSERT INTO influencer_payouts (coupon_code,period,amount_paise) VALUES ('EXISTING','2026-09',1000);`);
  const before = sql.prepare('SELECT * FROM influencer_coupons').get();
  sql.exec(readFileSync(new URL('../migrations/0017_coupon_discount_99.sql', import.meta.url), 'utf8'));
  assert.deepEqual(sql.prepare('SELECT * FROM influencer_coupons').get(), before);
  assert.equal(sql.prepare('SELECT coupon_code FROM influencer_accounts').get().coupon_code, 'EXISTING');
  assert.equal(sql.prepare('SELECT amount_paise FROM influencer_payouts').get().amount_paise, 1000);
  sql.exec('UPDATE influencer_coupons SET discount_bps = 9900');
  assert.throws(() => sql.exec('UPDATE influencer_coupons SET discount_bps = 10000'), /CHECK/);
  sql.close();
});

test('existing purchased invitations keep their data and serve the canonical Studio footer', async () => {
  const f = fixture();
  const before = f.sql.prepare('SELECT * FROM invitations WHERE slug = ?').get('our-wedding');
  f.env.ASSETS.fetch = async () => new Response(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), { headers: { 'content-type': 'text/html' } });
  const response = await worker.fetch(new Request('https://our-wedding.invitestory.in/'), f.env, {});
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /href="https:\/\/diy\.invitestory\.in\/\?utm_source=guest_footer&amp;ref=our-wedding"[^>]+class="attribution-link"/);
  assert.match(html, /__INVITESTORY_INVITATION__/);
  assert.deepEqual(f.sql.prepare('SELECT * FROM invitations WHERE slug = ?').get('our-wedding'), before);
});

test('previous five-day customers can edit beyond five days and see the effective six-month deadline', async () => {
  const f = fixture();
  const publishedAt = f.now - 30 * 86400;
  f.sql.prepare('UPDATE invitations SET published_at = ?, edit_until = ?').run(publishedAt, publishedAt + 432000);
  const list = await (await f.request('/api/invitations/mine')).json();
  assert.equal(list.invitations[0].editUntil, calendarDeadline(publishedAt));
  assert.equal((await f.request('/api/invitations/our-wedding', f.correction())).status, 200);
  assert.equal(f.sql.prepare('SELECT edit_until FROM invitations').get().edit_until, publishedAt + 432000);
});


test('server prices the six-month extension in both currencies, retains coupon base discount and publishes the purchased term', async () => {
  const f = fixture();
  f.env.RAZORPAY_KEY_ID = 'rzp_test'; f.env.RAZORPAY_KEY_SECRET = 'local-secret';
  f.env.EMAIL_FROM = 'invitations@invitestory.in';
  const receipts = []; const partnerMails = []; f.env.EMAIL = { async send(message) { if (message.to === 'owner@example.com') receipts.push(message); else if (message.to?.[0]?.email === 'partner@example.com') partnerMails.push(message); } };
  f.sql.exec("INSERT INTO influencer_coupons(code,influencer_name,influencer_email,discount_bps) VALUES ('SAVE10','Partner','partner@example.com',1000)");
  const originalFetch = globalThis.fetch;
  let number = 0; const sentOrders = [];
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/v1/payments/')) {
      const {amount,currency} = sentOrders.at(-1);
      return Response.json({id:String(url).split('/').pop(),status:'captured',order_id:'order-extension-'+number,amount,currency});
    }
    assert.match(String(url), /^https:\/\/api\.razorpay\.com\/v1\/orders$/);
    sentOrders.push(JSON.parse(options.body));
    return new Response(JSON.stringify({ id: `order-extension-${++number}` }), { headers: { 'content-type': 'application/json' } });
  };
  try {
    for (const [region, currency, base, extra] of [['india','INR',199900,49900],['international','USD',1900,499]]) {
      for (const months of [6,12]) {
        const slug = `extension-${region}-${months}`;
        const body = { region, slug, email: 'owner@example.com', validityMonths: months, amount: 1, extensionAmount: 1, currency: 'FAKE', couponCode: 'SAVE10', termsAccepted: true, termsVersion: '2026-10-04', publicLinkAcknowledged: true, config: { couple: { groom: 'A', bride: 'B' }, media: {} } };
        const response = await f.request('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
        assert.equal(response.status, 200, await response.clone().text());
        const draft = await response.json(); const expected = Math.round(base * .9) + (months === 12 ? extra : 0);
        assert.equal(draft.amount, expected); assert.equal(draft.currency, currency); assert.equal(draft.validityMonths, months);
        assert.equal(sentOrders.at(-1).amount, expected);
        const quote = await (await f.request(`/api/coupons/SAVE10?region=${region}&months=${months}`)).json();
        assert.equal(quote.amountPaise, expected);
        const signature = createHmac('sha256', 'local-secret').update(`${draft.orderId}|payment-${slug}`).digest('hex');
        const payment = { razorpay_order_id: draft.orderId, razorpay_payment_id: `payment-${slug}`, razorpay_signature: signature };
        const verify = () => f.request('/api/payments/verify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payment) });
        const verified = await verify(); assert.equal(verified.status, 200, await verified.clone().text());
        const result = await verified.json(); const row = f.sql.prepare('SELECT * FROM invitations WHERE slug = ?').get(slug);
        const end = calendarDeadline(row.published_at, months);
        assert.equal(row.amount_paise, expected); assert.equal(row.validity_months, months);
        assert.equal(row.edit_until, end); assert.equal(row.hosted_until, end);
        assert.equal(result.validityMonths, months); assert.equal(result.editUntil, end);
        assert.deepEqual(await (await verify()).json(), result, 'retry retains original purchased period');
        const owned = await (await f.request('/api/invitations/mine')).json();
        assert.equal(owned.invitations.find(i => i.slug === slug).editUntil, end);
      }
    }
    await Promise.all(f.pending);
    assert.equal(receipts.length, 4);
    assert.equal(partnerMails.length, 4, 'the partner is emailed once for every sale with their code');
    assert.match(partnerMails[0].subject, /^New sale with SAVE10/);
    assert.match(receipts[1].text, /12 months of unlimited editing and guaranteed hosting/);
    assert.match(receipts[3].text, /12 months/);
    assert.match(receipts[3].text, /22\.09/);
    const count = sentOrders.length;
    for (const validityMonths of [0, 7, 24, '12']) {
      const response = await f.request('/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ validityMonths }) });
      assert.equal(response.status, 400);
    }
    assert.equal(sentOrders.length, count, 'invalid periods never create payment orders');
  } finally { globalThis.fetch = originalFetch; }
});

test('a corrected legacy invitation stays classic unless the owner picks a new style', async () => {
  const f = fixture();
  assert.equal(JSON.parse(f.sql.prepare('SELECT config_json FROM invitations').get().config_json).layout, undefined);
  let response = await f.request('/api/invitations/our-wedding', f.correction());
  assert.equal(response.status, 200, await response.text());
  let guest = await (await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current'), f.env, {})).json();
  assert.equal(guest.config.layout, 'classic');
  response = await f.request('/api/invitations/our-wedding', f.correction({ couple: { groom: 'A', bride: 'B' }, layout: 'blush' }));
  assert.equal(response.status, 200);
  guest = await (await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current'), f.env, {})).json();
  assert.equal(guest.config.layout, 'blush');
  response = await f.request('/api/invitations/our-wedding', f.correction({ couple: { groom: 'A', bride: 'B' }, layout: 'neon' }));
  guest = await (await worker.fetch(new Request('https://our-wedding.invitestory.in/api/public/current'), f.env, {})).json();
  assert.equal(guest.config.layout, 'classic');
  f.sql.close();
});

test('Vowvel verifies the delivery address, requires a matching capture, retries a failed receipt and deduplicates callbacks', async t => {
  const f = fixture();
  const {retryReceipts, checkoutReady, guestUrl} = await import('../worker/client-services.js');
  assert.equal(guestUrl({PUBLIC_ROOT_DOMAIN:'localhost',CHECKOUT_MODE:'test'}, 'test-couple'), 'http://127.0.0.1:8787/?invite=test-couple');
  assert.equal(guestUrl({PUBLIC_ROOT_DOMAIN:'vowvel.com'}, 'test-couple'), 'https://test-couple.vowvel.com');
  const inbox = [];
  Object.assign(f.env, {PROJECT_MODE:'publishing', STUDIO_HOST:'diy.invitestory.in', CHECKOUT_MODE:'disabled',
    AUTH_PEPPER:'local-only', EMAIL_FROM:'invitations@vowvel.com',
    EMAIL:{send:async mail => { inbox.push(mail); }},
    RAZORPAY_KEY_ID:'rzp_live_fixture', RAZORPAY_KEY_SECRET:'mock-only', RAZORPAY_WEBHOOK_SECRET:'fixture-signature'});
  const email='sample@example.com';
  const post = (path,body,headers={}) => f.request(path,{method:'POST',headers,body:JSON.stringify(body)},false);
  assert.equal((await post('/api/orders',{})).status,503);
  assert.equal((await post('/api/auth/request-code',{email})).status,200);
  const code = inbox.shift().subject.slice(0,6);
  const verifyCode = () => post('/api/auth/verify-code',{email,code});
  const login = await verifyCode();
  assert.equal(login.status,200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await verifyCode()).status,401);
  f.env.CHECKOUT_MODE='live';
  assert.equal(checkoutReady({...f.env,RAZORPAY_KEY_ID:'rzp_test_fixture'}),false);
  assert.equal(checkoutReady({...f.env,RAZORPAY_WEBHOOK_SECRET:''}),false);
  assert.equal(checkoutReady({...f.env,AUTH_PEPPER:''}),false);
  const order = {email,slug:'demo-client',region:'india',termsAccepted:true,termsVersion:'2026-10-04',publicLinkAcknowledged:true,
    config:{couple:{groom:'Zayd',bride:'Layla'},event:{dateNum:'18',month:'October',year:'2027'}}};
  let payment = {id:'pay_fixture',order_id:'order_fixture',status:'authorized',currency:'INR',amount:199900};
  t.mock.method(globalThis,'fetch', async (url, options) => {
    assert.equal(options.redirect, 'manual');
    if (url === 'https://api.razorpay.com/v1/orders') return Response.json({id:payment.order_id});
    assert.equal(url, 'https://api.razorpay.com/v1/payments/pay_fixture');
    return Response.json(payment);
  });
  assert.equal((await post('/api/orders',order)).status,401);
  assert.equal((await post('/api/orders',{...order,email:'other@example.com'},{cookie})).status,401);
  assert.equal((await post('/api/orders',{...order,config:{couple:order.config.couple}},{cookie})).status,400);
  const res = await post('/api/orders',order,{cookie});
  assert.equal(res.status,200,await res.clone().text());
  const initial = await res.json();
  const retry = await (await post('/api/orders',order,{cookie})).json();
  assert.equal(retry.orderId,initial.orderId);
  assert.notEqual(retry.uploadToken,initial.uploadToken);
  payment.amount = initial.amount;
  const sign = (key,value) => createHmac('sha256',key).update(value).digest('hex');
  const verify = () => post('/api/payments/verify',{razorpay_order_id:payment.order_id,
    razorpay_payment_id:payment.id,razorpay_signature:sign('mock-only','order_fixture|pay_fixture')});
  assert.equal((await verify()).status,409);
  const webhook = (entity) => {
    const data={event:'payment.captured',payload:{payment:{entity}}};
    return post('/api/webhooks/razorpay',data,{'x-razorpay-signature':sign('fixture-signature',JSON.stringify(data))});
  };
  payment.status='captured';
  assert.equal((await webhook({...payment,amount:1})).status,409);
  assert.equal((await webhook({...payment,currency:'USD'})).status,409);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM invitations WHERE slug='demo-client'").get().n,0);
  const deliver = f.env.EMAIL.send;
  f.env.EMAIL.send = async () => {throw new Error('Temporary outage');};
  assert.equal((await webhook(payment)).status,200);
  await Promise.all(f.pending);
  assert.equal((await verify()).status,200);
  assert.equal((await webhook(payment)).status,200);
  const status = () => f.sql.prepare("SELECT * FROM client_receipts WHERE payment_id='pay_fixture'").get();
  assert.equal(status().attempts,1);
  assert.equal(status().sent_at,null);
  f.env.EMAIL.send = deliver;
  f.sql.exec("UPDATE client_receipts SET next_attempt=0 WHERE payment_id='pay_fixture'");
  const jobs=[];
  await worker.scheduled({},f.env,{waitUntil:p=>jobs.push(p)});
  await Promise.all(jobs);
  assert.equal(inbox.length,1);
  assert.equal(inbox[0].to,email);
  assert.ok(inbox[0].text.includes('https://demo-client.invitestory.in'));
  assert.ok(status().sent_at);
  await retryReceipts(f.env,()=>assert.fail('Already sent'));
  assert.equal(status().attempts,2);
  const mine = await f.request('/api/invitations/mine',{headers:{cookie}},false);
  assert.deepEqual((await mine.json()).invitations.map(i=>i.slug),['demo-client']);
  assert.equal((await post('/api/auth/logout',{},{cookie})).status,200);
  assert.equal((await f.request('/api/invitations/mine',{headers:{cookie}},false)).status,401);
});
