import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import worker from '../worker/index.js';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const MANAGER = '__Host-invitestory_manager=mgr';
const ADMIN = '__Host-invitestory_admin=adm';
const PARTNER = '__Host-invitestory_partner=ptn';

function fixture({ managerEmail = 'themelon.in@gmail.com' } = {}) {
  const sql = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).sort()) sql.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  const DB = { prepare(query) { let args = []; return { query, bind(...values) { args = values; return this; }, async first() { return sql.prepare(query).get(...args) || null; }, async all() { return { results: sql.prepare(query).all(...args) }; }, async run() { return { meta: { changes: Number(sql.prepare(query).run(...args).changes) } }; } }; }, async batch(statements) { const results = []; for (const s of statements) results.push(await (/^\s*SELECT/.test(s.query) ? s.all() : s.run())); return results; } };
  const sent = [];
  const pending = [];
  const env = {
    DB, AUTH_PEPPER: 'pepper', PUBLIC_ROOT_DOMAIN: 'invitestory.in', STUDIO_HOST: 'diy.invitestory.in',
    ADMIN_EMAIL: 'owner@example.com', MANAGER_EMAIL: managerEmail, EMAIL_FROM: 'hello@invitestory.in',
    EMAIL: { async send(message) { sent.push(message); } }
  };
  const now = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO admin_sessions(token_hash,expires_at) VALUES (?,?)').run(hash('adm'), now + 600);
  sql.prepare('INSERT INTO manager_sessions(token_hash,email,expires_at) VALUES (?,?,?)').run(hash('mgr'), 'themelon.in@gmail.com', now + 600);
  sql.exec(`INSERT INTO influencer_coupons(code,influencer_name,influencer_email,commission_bps,discount_bps,upi_id) VALUES
    ('MAYA','Maya','maya@example.com',2500,2500,'maya@upi'),
    ('RAVI','Ravi','ravi@example.com',2500,2500,'')`);
  sql.exec("INSERT INTO influencer_coupons(code,influencer_name,influencer_email,coupon_type,discount_bps,commission_bps) VALUES ('META-AB12','InviteStory promotion','','promotion',9900,0)");
  sql.exec("INSERT INTO influencer_accounts(email,coupon_code) VALUES ('maya@example.com','MAYA')");
  sql.prepare('INSERT INTO influencer_sessions(token_hash,email,expires_at) VALUES (?,?,?)').run(hash('ptn'), 'maya@example.com', now + 600);
  const call = (method, path, { cookie = MANAGER, body } = {}) => worker.fetch(new Request(`https://diy.invitestory.in${path}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json', origin: 'https://diy.invitestory.in' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  }), env, { waitUntil(promise) { pending.push(promise); } });
  const sale = (slug, coupon, commission, { ago = 0, currency = 'INR', refund = 'none' } = {}) =>
    sql.prepare(`INSERT INTO invitations(slug,email,config_json,payment_id,published_at,currency,amount_paise,coupon_code,commission_paise,refund_status)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(slug, `${slug}@example.com`, '{}', `pay_${slug}`, now - ago, currency, commission * 3, coupon, commission, refund);
  return { sql, env, call, sale, sent, now, settle: () => Promise.all(pending) };
}

const previousMonth = () => {
  const date = new Date(Date.now() + 19800 * 1000);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
};
const DAYS_INTO_PREVIOUS_MONTH = () => {
  const now = new Date(Date.now() + 19800 * 1000);
  return (now.getUTCDate() + 3) * 86400; // a few days before the 1st of this month (IST)
};

test('a manager session cannot open any admin API, and the manager API needs a session', async () => {
  const f = fixture();
  for (const path of ['/api/admin/overview', '/api/admin/purchases', '/api/admin/customers', '/api/admin/coupons', '/api/admin/operations', '/api/admin/business-settings', '/api/admin/doors', '/api/admin/sections', '/api/admin/coupons/MAYA']) {
    assert.equal((await f.call('GET', path)).status, 401, path);
  }
  assert.equal((await f.call('PATCH', '/api/admin/coupons/MAYA', { body: { couponType: 'promotion' } })).status, 401);
  assert.equal((await (await f.call('GET', '/api/admin/me')).json()).admin, false);
  for (const path of ['/api/manager/overview', '/api/manager/partners', '/api/manager/payouts', '/api/manager/disputes', '/api/manager/activity']) {
    assert.equal((await f.call('GET', path, { cookie: '' })).status, 401, path);
    assert.equal((await f.call('GET', path, { cookie: PARTNER })).status, 401, path);
  }
  const me = await (await f.call('GET', '/api/manager/me')).json();
  assert.deepEqual(me, { signedIn: true, role: 'manager', email: 'themelon.in@gmail.com' });
  const adminMe = await (await f.call('GET', '/api/manager/me', { cookie: ADMIN })).json();
  assert.equal(adminMe.role, 'admin');
});

test('manager sessions stop working when MANAGER_EMAIL changes, and only that email gets a code', async () => {
  const moved = fixture({ managerEmail: 'someone.else@example.com' });
  assert.equal((await moved.call('GET', '/api/manager/partners')).status, 401);
  const f = fixture();
  await f.call('POST', '/api/manager/request-code', { cookie: '', body: { email: 'not.manager@example.com' } });
  assert.equal(f.sent.length, 0);
  const ok = await f.call('POST', '/api/manager/request-code', { cookie: '', body: { email: 'THEMELON.IN@gmail.com' } });
  assert.equal(ok.status, 200);
  assert.equal(f.sent.length, 1);
  const code = f.sent[0].subject.slice(0, 6);
  const wrongEmail = await f.call('POST', '/api/manager/verify-code', { cookie: '', body: { email: 'owner@example.com', code } });
  assert.equal(wrongEmail.status, 401);
  const verified = await f.call('POST', '/api/manager/verify-code', { cookie: '', body: { email: 'themelon.in@gmail.com', code } });
  assert.equal(verified.status, 200);
  assert.match(verified.headers.get('set-cookie'), /^__Host-invitestory_manager=/);
});

test('the manager sees and edits partners only, never promotions, within the 50% limit', async () => {
  const f = fixture();
  f.sale('one', 'MAYA', 25000);
  const list = await (await f.call('GET', '/api/manager/partners')).json();
  assert.deepEqual(list.partners.map((p) => p.code).sort(), ['MAYA', 'RAVI']);
  assert.equal(list.partners.find((p) => p.code === 'MAYA').outstanding_paise, 25000);
  assert.equal((await f.call('GET', '/api/manager/partners/META-AB12')).status, 404);
  assert.equal((await f.call('PATCH', '/api/manager/partners/META-AB12', { body: { active: false } })).status, 404);
  assert.equal((await f.call('DELETE', '/api/manager/partners/META-AB12')).status, 404);
  // Creating a partner with a code that is already used is refused rather than overwriting it.
  const clash = await f.call('POST', '/api/manager/partners', { body: { code: 'MAYA', influencerName: 'X', influencerEmail: 'x@example.com' } });
  assert.equal(clash.status, 409);
  const tooHigh = await f.call('PATCH', '/api/manager/partners/MAYA', { body: { discountPercent: 60 } });
  assert.equal(tooHigh.status, 400);
  const paused = await f.call('PATCH', '/api/manager/partners/MAYA', { body: { active: false, commissionPercent: 30 } });
  assert.equal(paused.status, 200);
  const row = f.sql.prepare("SELECT active, commission_bps, coupon_type FROM influencer_coupons WHERE code = 'MAYA'").get();
  assert.deepEqual([row.active, row.commission_bps, row.coupon_type], [0, 3000, 'partner']);
  const created = await f.call('POST', '/api/manager/partners', { body: { code: 'neha10', influencerName: 'Neha', influencerEmail: 'neha@example.com', upiId: 'neha@okaxis' } });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).code, 'NEHA10');
  const sameEmail = await f.call('POST', '/api/manager/partners', { body: { code: 'NEHA20', influencerName: 'Neha', influencerEmail: 'NEHA@example.com' } });
  assert.equal(sameEmail.status, 409);
  const removed = await f.call('DELETE', '/api/manager/partners/RAVI');
  assert.equal(removed.status, 200);
  assert.ok(f.sql.prepare("SELECT deleted_at FROM influencer_coupons WHERE code = 'RAVI'").get().deleted_at);
  const activity = await (await f.call('GET', '/api/manager/activity')).json();
  assert.deepEqual(activity.activity.map((a) => a.action), ['partner_removed', 'partner_created', 'partner_updated']);
  assert.match(activity.activity[2].detail, /commission 25% → 30%, paused/);
  assert.equal(activity.activity[0].actor, 'themelon.in@gmail.com');
});

test('the payout queue lists each partner month, nets refunds and logs the previous payout', async () => {
  const f = fixture();
  const last = previousMonth();
  f.sale('a', 'MAYA', 25000, { ago: DAYS_INTO_PREVIOUS_MONTH() });
  f.sale('b', 'MAYA', 10000, { ago: DAYS_INTO_PREVIOUS_MONTH(), refund: 'processed' });
  f.sale('c', 'RAVI', 5000, { ago: DAYS_INTO_PREVIOUS_MONTH() });
  f.sale('d', 'MAYA', 7000); // this month: still in progress
  const queue = await (await f.call('GET', '/api/manager/payouts')).json();
  assert.deepEqual(queue.rows.map((r) => [r.code, r.period, r.balancePaise]), [['MAYA', last, 25000], ['RAVI', last, 5000]]);
  assert.equal(queue.totals.duePaise, 30000);
  assert.equal(queue.totals.dueMissingUpi, 1);
  assert.equal(queue.totals.inProgressPaise, 7000);
  const missingRef = await f.call('PUT', `/api/manager/partners/MAYA/payouts/${last}`, { body: { status: 'paid', amountPaise: 25000 } });
  assert.equal(missingRef.status, 400);
  const future = await f.call('PUT', '/api/manager/partners/MAYA/payouts/2999-01', { body: { status: 'scheduled', amountPaise: 1 } });
  assert.equal(future.status, 400);
  await f.call('PUT', `/api/manager/partners/MAYA/payouts/${last}`, { body: { status: 'scheduled', amountPaise: 25000 } });
  const paid = await f.call('PUT', `/api/manager/partners/MAYA/payouts/${last}`, { body: { status: 'paid', amountPaise: 25000, reference: 'UPI123' } });
  assert.equal((await paid.json()).previous.status, 'scheduled');
  const after = await (await f.call('GET', '/api/manager/payouts')).json();
  assert.deepEqual(after.rows.map((r) => r.code), ['RAVI']);
  const settled = await (await f.call('GET', '/api/manager/payouts?status=settled')).json();
  assert.equal(settled.rows[0].state, 'settled');
  const log = await (await f.call('GET', '/api/manager/activity?q=UPI123')).json();
  assert.equal(log.activity.length, 1);
  assert.match(log.activity[0].detail, /^scheduled .*→ paid .*\(UPI123\)$/);
  const overview = await (await f.call('GET', '/api/manager/overview')).json();
  assert.deepEqual(overview.owed.find((o) => o.currency === 'INR'), { currency: 'INR', partners: 1, duePaise: 5000 });
  assert.equal(overview.partners.missingUpi, 1);
});

test('partners raise issues, the manager replies and resolves, and a partner reply reopens it', async () => {
  const f = fixture();
  const bad = await f.call('POST', '/api/partners/disputes', { cookie: PARTNER, body: { category: 'nope', subject: 'Hi', message: 'x' } });
  assert.equal(bad.status, 400);
  const created = await f.call('POST', '/api/partners/disputes', { cookie: PARTNER, body: { category: 'missing_sale', subject: 'Sale not counted', message: 'My friend used MAYA on the 3rd but it is not listed.', period: '2026-11' } });
  assert.equal(created.status, 201);
  const { id, ref } = await created.json();
  assert.equal(f.sent.at(-1).to, 'themelon.in@gmail.com');
  // Another partner cannot reply on Maya's issue.
  f.sql.exec("INSERT INTO influencer_accounts(email,coupon_code) VALUES ('ravi@example.com','RAVI')");
  f.sql.prepare('INSERT INTO influencer_sessions(token_hash,email,expires_at) VALUES (?,?,?)').run(hash('ravi'), 'ravi@example.com', f.now + 600);
  assert.equal((await f.call('POST', `/api/partners/disputes/${id}/messages`, { cookie: '__Host-invitestory_partner=ravi', body: { message: 'hello' } })).status, 404);

  const list = await (await f.call('GET', '/api/manager/disputes')).json();
  assert.deepEqual(list.disputes.map((d) => [d.ref, d.partner_name, d.status, d.last_author]), [[ref, 'Maya', 'open', 'partner']]);
  assert.equal((await (await f.call('GET', `/api/manager/disputes?q=${ref}`)).json()).disputes.length, 1);
  const noOutcome = await f.call('PATCH', `/api/manager/disputes/${id}`, { body: { status: 'resolved' } });
  assert.equal(noOutcome.status, 400);
  const resolved = await f.call('PATCH', `/api/manager/disputes/${id}`, { body: { status: 'resolved', resolution: 'Added the sale; it will be in the next payout.', message: 'Thanks for flagging this.' } });
  assert.equal(resolved.status, 200);
  assert.equal(f.sent.at(-1).to, 'maya@example.com');
  assert.match(f.sent.at(-1).text, /Outcome: Added the sale/);

  const dashboard = await (await f.call('GET', '/api/partners/dashboard', { cookie: PARTNER })).json();
  assert.equal(dashboard.disputes[0].status, 'resolved');
  assert.deepEqual(dashboard.disputes[0].messages.map((m) => m.author), ['partner', 'manager']);
  const reply = await f.call('POST', `/api/partners/disputes/${id}/messages`, { cookie: PARTNER, body: { message: 'It is still missing.' } });
  assert.equal((await reply.json()).reopened, true);
  const detail = await (await f.call('GET', `/api/manager/disputes/${id}`)).json();
  assert.equal(detail.dispute.status, 'open');
  assert.equal(detail.dispute.resolved_at, null);
  assert.equal(detail.messages.length, 3);
  assert.equal(detail.partner.code, 'MAYA');
});

test('manager pages and APIs are only served on the studio host', async () => {
  const f = fixture();
  const other = await worker.fetch(new Request('https://maya-ravi.invitestory.in/api/manager/me', { headers: { cookie: MANAGER } }), f.env, { waitUntil() {} });
  assert.equal(other.status, 404);
  const page = await worker.fetch(new Request('https://maya-ravi.invitestory.in/manager'), f.env, { waitUntil() {} });
  assert.equal(page.status, 404);
});

test('every element the manager and partner scripts look up exists in their pages', () => {
  for (const [script, page] of [['manager.js', 'manager.html'], ['partners.js', 'partners.html']]) {
    const js = readFileSync(new URL(`../${script}`, import.meta.url), 'utf8');
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    const ids = new Set([...js.matchAll(/\$\('([A-Za-z][\w-]*)'\)/g)].map((match) => match[1]));
    const missing = [...ids].filter((id) => !html.includes(`id="${id}"`));
    assert.deepEqual(missing, [], `${script} looks up ids missing from ${page}`);
  }
});

test('one payout covering several months settles them oldest first, and admin changes are logged', async () => {
  const f = fixture();
  const twoMonthsAgo = (() => { const d = new Date(Date.now() + 19800 * 1000); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 2); return d.toISOString().slice(0, 7); })();
  const last = previousMonth();
  f.sale('old', 'MAYA', 20000, { ago: DAYS_INTO_PREVIOUS_MONTH() + 35 * 86400 });
  f.sale('new', 'MAYA', 30000, { ago: DAYS_INTO_PREVIOUS_MONTH() });
  const before = await (await f.call('GET', '/api/manager/payouts?status=all')).json();
  assert.deepEqual(before.rows.filter((r) => r.code === 'MAYA').map((r) => r.period).sort(), [twoMonthsAgo, last]);
  // The admin panel records the whole outstanding amount under the latest month.
  const admin = await f.call('PATCH', `/api/admin/coupons/MAYA/payouts/${last}`, { cookie: ADMIN, body: { status: 'paid', amountPaise: 50000, reference: 'UTR-BOTH' } });
  assert.equal(admin.status, 200);
  const due = await (await f.call('GET', '/api/manager/payouts')).json();
  assert.deepEqual(due.rows.filter((r) => r.code === 'MAYA'), []);
  const overview = await (await f.call('GET', '/api/manager/overview')).json();
  assert.equal(overview.owed.find((o) => o.currency === 'INR').duePaise, 0);
  const settled = await (await f.call('GET', '/api/manager/payouts?status=settled')).json();
  assert.deepEqual(settled.rows.map((r) => [r.period, r.paidPaise, r.balancePaise, r.state]).sort(), [[twoMonthsAgo, 20000, 0, 'settled'], [last, 30000, 0, 'settled']].sort());
  // A refund after payout shows as a credit, not as money owed.
  f.sql.exec("UPDATE invitations SET refund_status = 'processed' WHERE slug = 'new'");
  const credit = await (await f.call('GET', '/api/manager/payouts?status=settled')).json();
  assert.deepEqual(credit.rows.find((r) => r.period === last).state, 'overpaid');
  assert.equal(credit.rows.find((r) => r.period === last).balancePaise, -30000);

  await f.call('PATCH', '/api/admin/coupons/RAVI', { cookie: ADMIN, body: { influencerName: 'Ravi', influencerEmail: 'ravi@example.com', discountPercent: 30, commissionPercent: 20, active: false } });
  await f.call('PATCH', '/api/admin/coupons/META-AB12', { cookie: ADMIN, body: { discountPercent: 50, active: true } });
  const log = await (await f.call('GET', '/api/manager/activity')).json();
  assert.deepEqual(log.activity.map((a) => [a.actor, a.action, a.target]), [['admin', 'partner_updated', 'RAVI'], ['admin', 'payout_recorded', `MAYA ${last}`]]);
  assert.match(log.activity[1].detail, /^none → paid .*UTR-BOTH.*admin panel/);
});

test('partners get an email when a sale is refunded and when a payout is sent, once each', async () => {
  const f = fixture();
  f.sale('maya-refund', 'MAYA', 25000);
  const refund = (refundStatus) => f.call('PATCH', '/api/admin/invitations/maya-refund', { cookie: ADMIN, body: { action: 'status', refundStatus } });
  assert.equal((await refund('requested')).status, 200);
  await f.settle();
  assert.equal(f.sent.length, 0, 'a refund request alone reverses nothing');
  await refund('approved'); await f.settle();
  await refund('processed'); await f.settle();
  const refundMails = f.sent.filter((m) => /refunded/.test(m.subject));
  assert.equal(refundMails.length, 1, 'approved then processed sends one email');
  assert.equal(refundMails[0].to, 'maya@example.com');
  assert.match(refundMails[0].text, /Commission reversed: ₹250/);

  const period = previousMonth();
  const pay = (cookie, path, method) => f.call(method, path, { cookie, body: { status: 'paid', amountPaise: 50000, reference: 'UPI123' } });
  assert.equal((await pay(MANAGER, `/api/manager/partners/MAYA/payouts/${period}`, 'PUT')).status, 200);
  assert.equal((await pay(MANAGER, `/api/manager/partners/MAYA/payouts/${period}`, 'PUT')).status, 200);
  assert.equal((await pay(ADMIN, `/api/admin/coupons/MAYA/payouts/${period}`, 'PATCH')).status, 200);
  const payoutMails = f.sent.filter((m) => /payout/.test(m.subject));
  assert.equal(payoutMails.length, 1, 'saving an already-paid payout again does not resend');
  assert.match(payoutMails[0].text, /₹500/);
  assert.match(payoutMails[0].text, /UPI123/);
});

test('the admin "invitation updated" email is actually sent', async () => {
  const f = fixture();
  f.sql.prepare("INSERT INTO invitations(slug,email,config_json,payment_id,published_at) VALUES ('anu-ravi','couple@example.com',?,'pay_x',?)").run(JSON.stringify({ couple: { groom: 'Anu', bride: 'Ravi' } }), f.now);
  const config = { couple: { groom: 'Anu', bride: 'Ravi' }, media: {} };
  const response = await f.call('PATCH', '/api/admin/invitations/anu-ravi', { cookie: ADMIN, body: { action: 'edit-live', slug: 'anu-ravi', config, notifyCustomer: true } });
  await f.settle();
  if (response.status === 200) {
    assert.equal(f.sent.length, 1, await response.clone().text());
    assert.equal(f.sent[0].to, 'couple@example.com');
    assert.match(f.sent[0].subject, /updated/);
  } else {
    assert.fail(`update failed: ${response.status} ${await response.text()}`);
  }
});

test('a partner cannot use their own code at checkout', async () => {
  const f = fixture();
  Object.assign(f.env, { RAZORPAY_KEY_ID: 'rzp', RAZORPAY_KEY_SECRET: 'secret' });
  const order = (email) => f.call('POST', '/api/orders', { cookie: '', body: { region: 'india', slug: 'own-code-test', email, validityMonths: 6, couponCode: 'MAYA', termsAccepted: true, termsVersion: '2026-10-04', publicLinkAcknowledged: true, config: { couple: { groom: 'A', bride: 'B' }, media: {} } } });
  const own = await order('Maya@Example.com');
  assert.equal(own.status, 400);
  assert.match((await own.json()).error, /own purchase/);
});
