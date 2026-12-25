import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import worker from '../worker/index.js';
import { calendarDeadline } from '../invitation-policy.js';
import { completedCapture } from '../worker/paypal.js';

function fixture() {
  const sql = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).sort()) sql.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  const DB = { prepare(query) { let args = []; return { query, bind(...values) { args = values; return this; }, async first() { return sql.prepare(query).get(...args) || null; }, async all() { return {results: sql.prepare(query).all(...args)}; }, async run() { return {meta:{changes:Number(sql.prepare(query).run(...args).changes)}}; } }; }, async batch(statements) { sql.exec('BEGIN'); try { const results = []; for (const s of statements) results.push(await (/^\s*SELECT/.test(s.query) ? s.all() : s.run())); sql.exec('COMMIT'); return results; } catch (e) { sql.exec('ROLLBACK'); throw e; } } };
  const pending = [], mail = [];
  const env = { DB, AUTH_PEPPER:'test-pepper', PAYPAL_CLIENT_ID:'test-id', PAYPAL_CLIENT_SECRET:'test-secret', PAYPAL_WEBHOOK_ID:'test-webhook', PAYPAL_ENVIRONMENT:'sandbox', PAYPAL_RETURN_ORIGIN:'http://localhost:8787', PUBLIC_ROOT_DOMAIN:'invitestory.in', STUDIO_HOST:'diy.invitestory.in', EMAIL_FROM:'test@example.com', EMAIL:{async send(message){mail.push(message);}}, MEDIA:{async delete(){}}, RAZORPAY_KEY_ID:'rzp_test', RAZORPAY_KEY_SECRET:'test-secret' };
  const ctx = { waitUntil(promise) { pending.push(promise); } };
  const request = (path, body, token) => worker.fetch(new Request(`https://diy.invitestory.in${path}`, { method: body === undefined ? 'GET' : 'POST', headers:{'content-type':'application/json', ...(token ? {authorization:`Bearer ${token}`} : {})}, ...(body === undefined ? {} : {body:JSON.stringify(body)}) }), env, ctx);
  let rzpSeq = 0;
  const create = async (overrides = {}) => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, opts) => {
      if (String(url).includes('api.razorpay.com')) return new Response(JSON.stringify({ id: `order-test-${++rzpSeq}` }), { status: 200, headers: { 'content-type': 'application/json' } });
      return originalFetch(url, opts);
    };
    try {
      const response = await request('/api/orders', { region:'international', email:'buyer@example.com', slug:'paypal-wedding', config:{doorStyleId:'1',couple:{groom:'One',bride:'Two'},event:{},media:{}}, termsAccepted:true,termsVersion:'2026-10-04',publicLinkAcknowledged:true, ...overrides });
      assert.equal(response.status,200, await response.clone().text()); return response.json();
    } finally {
      globalThis.fetch = originalFetch;
    }
  };
  return {sql,env,ctx,request,create,pending,mail};
}
function orderFor(draft, overrides={}) {
  return {id:draft.paypal_order_id,status:'COMPLETED',purchase_units:[{custom_id:draft.id,amount:{currency_code:'USD',value:(draft.amount_paise/100).toFixed(2)},payments:{captures:[{id:'CAPTURE-1',status:'COMPLETED',amount:{currency_code:'USD',value:(draft.amount_paise/100).toFixed(2)}}]}}],...overrides};
}
async function mockPayPal(fn, run) {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options={}) => {
    if (String(url).includes('api.razorpay.com')) return new Response(JSON.stringify({ id: 'order-test-123' }), { status: 200, headers: { 'content-type': 'application/json' } });
    assert.ok(String(url).startsWith('https://api-m.sandbox.paypal.com/'), 'tests must never call live PayPal');
    const data = String(url).endsWith('/v1/oauth2/token') ? {access_token:'test-access'} : await fn(String(url), options);
    return new Response(JSON.stringify(data),{headers:{'content-type':'application/json'}});
  };
  try { await run(); } finally { globalThis.fetch = original; }
}

test('regional pricing uses edge country and explicit correction, with no shared cache', async()=>{
  const f=fixture();
  const request=new Request('https://diy.invitestory.in/api/settings');Object.defineProperty(request,'cf',{value:{country:'US'}});
  const response=await worker.fetch(request,f.env,f.ctx);const data=await response.json();
  assert.equal(data.currency,'USD');assert.equal(data.amountPaise,1900);assert.equal(data.priceLabel,'US$19');assert.equal(data.managedAddonUsdCents,2500);assert.equal(data.managedPriceLabel,'US$44');assert.equal(data.provider,'razorpay');assert.match(response.headers.get('cache-control'),/no-store/);
  const india=await (await f.request('/api/settings?region=india')).json();assert.equal(india.currency,'INR');assert.equal(india.amountPaise,199900);assert.equal(india.priceLabel,'₹1,999');assert.equal(india.managedPriceLabel,'₹1,999 + US$25');
  delete f.env.RAZORPAY_KEY_SECRET;assert.equal((await (await f.request('/api/settings?region=international')).json()).available,false);
});

test('international draft price is server-owned at $19 and supports coupons',async()=>{
  const f=fixture();const draft=await f.create({amount:1,currency:'INR'});
  assert.equal(draft.amount,1900);assert.equal(draft.currency,'USD');assert.equal(draft.provider,'razorpay');
  f.sql.exec("INSERT INTO influencer_coupons (code,influencer_name,influencer_email,discount_bps) VALUES ('SAVE99','Partner','partner@example.com',9900)");
  const discounted=await f.create({slug:'discount-wedding',couponCode:'SAVE99'});assert.equal(discounted.amount,19);
  const quote=await (await f.request('/api/coupons/SAVE99?region=international')).json();assert.equal(quote.amountPaise,19);
  const row=f.sql.prepare('SELECT * FROM drafts WHERE id=?').get(draft.draftId);assert.equal(row.payment_provider,'razorpay');assert.equal(row.currency,'USD');assert.equal(row.amount_paise,1900);
});

test('PayPal start requires the draft token, creates an idempotent USD order and preserves uploaded-media readiness',async()=>{
  const f=fixture();const d=await f.create();f.sql.prepare("UPDATE drafts SET payment_provider='paypal' WHERE id=?").run(d.draftId);
  assert.equal((await f.request('/api/paypal/start',{draftId:d.draftId},'wrong')).status,401);
  let creates=0;
  await mockPayPal((url,options)=>{
    if(options.method==='POST') {creates++;const body=JSON.parse(options.body);assert.equal(body.purchase_units[0].amount.value,'19.00');assert.equal(body.purchase_units[0].custom_id,d.draftId);assert.equal(options.headers['PayPal-Request-Id'],`order-${d.draftId}`);assert.ok(body.payment_source.paypal.experience_context.return_url.startsWith('http://localhost:8787/'));}
    return {id:'ORDER-1',status:'CREATED',links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token=ORDER-1'}]};
  },async()=>{
    assert.equal((await f.request('/api/paypal/start',{draftId:d.draftId},d.uploadToken)).status,200);
    assert.equal((await f.request('/api/paypal/start',{draftId:d.draftId},d.uploadToken)).status,200);
  });assert.equal(creates,1);
  const custom=await f.create({slug:'music-wedding',config:{doorStyleId:'1',couple:{groom:'A'},media:{hasCustomAudio:true}}});
  f.sql.prepare("UPDATE drafts SET payment_provider='paypal' WHERE id=?").run(custom.draftId);
  assert.equal((await f.request('/api/paypal/start',{draftId:custom.draftId},custom.uploadToken)).status,409);
});

test('capture validates amount, currency, draft binding and completed status',()=>{
  const draft={id:'DRAFT',paypal_order_id:'ORDER',currency:'USD',amount_paise:900};
  assert.equal(completedCapture(orderFor(draft),draft).id,'CAPTURE-1');
  for(const mutate of [o=>o.status='APPROVED',o=>o.id='OTHER',o=>o.purchase_units[0].custom_id='OTHER',o=>o.purchase_units[0].payments.captures[0].status='PENDING',o=>o.purchase_units[0].payments.captures[0].amount.value='0.01',o=>o.purchase_units[0].payments.captures[0].amount.currency_code='INR',o=>o.purchase_units[0].amount.value='10.00']) {const o=orderFor(draft);mutate(o);assert.equal(completedCapture(o,draft),null);}
});

test('PayPal capture publishes once with USD receipt and includes six months of editing and guaranteed hosting',async()=>{
  const f=fixture(),d=await f.create();f.sql.prepare("UPDATE drafts SET payment_provider='paypal',paypal_order_id=? WHERE id=?").run('ORDER-1',d.draftId);
  const row=f.sql.prepare('SELECT * FROM drafts').get();let captures=0;
  await mockPayPal((url,options)=>{if(url.endsWith('/capture')) {captures++;assert.equal(options.headers['PayPal-Request-Id'],`capture-${row.id}`);return orderFor(row);}return orderFor(row,{status:'APPROVED'});},async()=>{
    assert.equal((await f.request('/api/paypal/capture',{draftId:d.draftId},'wrong')).status,401);
    const result=await f.request('/api/paypal/capture',{draftId:d.draftId},d.uploadToken);assert.equal(result.status,200,await result.clone().text());
    const first=f.sql.prepare('SELECT * FROM invitations').get();
    assert.equal(first.currency,'USD');assert.equal(first.amount_paise,1900);assert.equal(first.paypal_order_id,'ORDER-1');assert.equal(first.razorpay_order_id,d.orderId);assert.equal(first.edit_until,calendarDeadline(first.published_at));assert.equal(first.hosted_until,first.edit_until);
    assert.equal((await f.request('/api/paypal/capture',{draftId:d.draftId},d.uploadToken)).status,200);
    assert.deepEqual(f.sql.prepare('SELECT * FROM invitations').get(),first);
  });await Promise.all(f.pending);assert.equal(captures,1);assert.equal(f.mail.length,1);assert.match(f.mail[0].text,/19\.00/);
});

test('an existing USD checkout still starts, captures and receipts at $9 after the increase to $19', async () => {
  const f = fixture();
  const d = await f.create();
  f.env.INVITATION_PRICE_PAISE = '199900';
  f.sql.prepare(`UPDATE drafts SET payment_provider = 'paypal', amount_paise = 900,
    original_amount_paise = 900 WHERE id = ?`).run(d.draftId);
  assert.equal((await (await f.request('/api/settings?region=international')).json()).amountPaise, 1900);
  await mockPayPal((url, options) => {
    if (url.endsWith('/v2/checkout/orders')) {
      assert.equal(JSON.parse(options.body).purchase_units[0].amount.value, '9.00');
      return { id: 'OLD-ORDER', links: [{ rel: 'approve', href: 'https://www.sandbox.paypal.com/checkoutnow?token=OLD-ORDER' }] };
    }
    return orderFor(f.sql.prepare('SELECT * FROM drafts WHERE id = ?').get(d.draftId));
  }, async () => {
    assert.equal((await f.request('/api/paypal/start', { draftId: d.draftId }, d.uploadToken)).status, 200);
    const response = await f.request('/api/paypal/capture', { draftId: d.draftId }, d.uploadToken);
    assert.equal(response.status, 200, await response.text());
    const paid = f.sql.prepare('SELECT * FROM invitations').get();
    assert.equal(paid.amount_paise, 900);
    assert.equal(paid.original_amount_paise, 900);
    assert.equal(paid.currency, 'USD');
    assert.equal((await f.request('/api/paypal/capture', { draftId: d.draftId }, d.uploadToken)).status, 200);
    assert.deepEqual(f.sql.prepare('SELECT * FROM invitations').get(), paid);
  });
  await Promise.all(f.pending);
  assert.equal(f.mail.length, 1);
  assert.match(f.mail[0].text, /9\.00/);
  assert.doesNotMatch(f.mail[0].text, /14\.00/);
  f.sql.close();
});

test('invalid PayPal webhook cannot publish; verified completed event recovers an abandoned browser',async()=>{
  const f=fixture(),d=await f.create();f.sql.prepare("UPDATE drafts SET payment_provider='paypal',paypal_order_id=? WHERE id=?").run('ORDER-1',d.draftId);const row=f.sql.prepare('SELECT * FROM drafts').get();
  const event={event_type:'PAYMENT.CAPTURE.COMPLETED',resource:{supplementary_data:{related_ids:{order_id:'ORDER-1'}}}};
  assert.equal((await f.request('/api/webhooks/paypal',event)).status,401);
  let valid=false;
  const send=()=>worker.fetch(new Request('https://diy.invitestory.in/api/webhooks/paypal',{method:'POST',headers:{'content-type':'application/json','paypal-auth-algo':'SHA256withRSA','paypal-cert-url':'https://api.paypal.com/cert','paypal-transmission-id':'test','paypal-transmission-sig':'test','paypal-transmission-time':'2026-09-18T00:00:00Z'},body:JSON.stringify(event)}),f.env,f.ctx);
  await mockPayPal(url=>url.endsWith('verify-webhook-signature')?{verification_status:valid?'SUCCESS':'FAILURE'}:orderFor(row),async()=>{
    assert.equal((await send()).status,401);assert.equal(f.sql.prepare('SELECT count(*) AS n FROM invitations').get().n,0);
    valid=true;assert.equal((await send()).status,200);assert.equal((await send()).status,200);assert.equal(f.sql.prepare('SELECT count(*) AS n FROM invitations').get().n,1);
  });await Promise.all(f.pending);assert.equal(f.mail.length,1);
});

test('PayPal pending captures never publish and scheduled cleanup retains unresolved orders',async()=>{
  const f=fixture(),d=await f.create();f.sql.prepare("UPDATE drafts SET payment_provider='paypal',paypal_order_id=?,expires_at=1 WHERE id=?").run('ORDER-1',d.draftId);const row=f.sql.prepare('SELECT * FROM drafts').get();
  await mockPayPal(()=>{const o=orderFor(row);o.purchase_units[0].payments.captures[0].status='PENDING';return o;},async()=>{
    assert.equal((await f.request('/api/paypal/capture',{draftId:d.draftId},d.uploadToken)).status,409);
    worker.scheduled({},f.env,f.ctx);await Promise.all(f.pending);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM invitations').get().n,0);assert.equal(f.sql.prepare('SELECT count(*) AS n FROM drafts').get().n,1);
  });
});

test('admin totals and coupon reports separate USD and INR and preserve separate payout records',async()=>{
  const f=fixture();f.sql.exec("INSERT INTO influencer_coupons(code,influencer_name,influencer_email) VALUES ('PARTNER','Partner','partner@example.com')");
  const now=Math.floor(Date.now()/1000);f.sql.prepare('INSERT INTO admin_sessions(token_hash,expires_at) VALUES (?,?)').run(createHash('sha256').update('admin').digest('hex'),now+600);
  for(const [slug,currency,amount] of [['india','INR',49900],['world','USD',900]]) f.sql.prepare('INSERT INTO invitations(slug,email,config_json,payment_id,published_at,currency,amount_paise,coupon_code,commission_paise) VALUES (?,?,?,?,?,?,?,?,?)').run(slug,'buyer@example.com','{}',slug,now,currency,amount,'PARTNER',Math.round(amount/10));
  const admin=(path,body)=>worker.fetch(new Request(`https://diy.invitestory.in${path}`,{method:body?'PATCH':'GET',headers:{cookie:'__Host-invitestory_admin=admin','content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}),f.env,f.ctx);
  const stats=await (await admin('/api/admin/purchases')).json();assert.equal(stats.stats.recordedRevenuePaise,49900);assert.equal(stats.stats.recordedRevenueUsdCents,900);
  for(const [currency,amount] of [['INR',49900],['USD',900]]) {
    const report=await (await admin(`/api/admin/coupons?currency=${currency}`)).json();assert.equal(report.coupons[0].revenue_paise,amount);
    assert.equal((await admin(`/api/admin/coupons/PARTNER/payouts/2026-09?currency=${currency}`,{amountPaise:Math.round(amount/10),status:'paid'})).status,200);
    const detail=await (await admin(`/api/admin/coupons/PARTNER?currency=${currency}`)).json();assert.equal(detail.transactions.length,1);assert.equal(detail.transactions[0].amount_paise,amount);assert.equal(detail.payouts.length,1);
  }
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM influencer_payouts').get().n,2);
});

test('PayPal migration preserves historical purchases and existing INR payout records',()=>{
  const sql=new DatabaseSync(':memory:');
  for(const name of readdirSync(new URL('../migrations/',import.meta.url)).sort().filter(n=>!n.startsWith('0018'))) sql.exec(readFileSync(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
  sql.exec("INSERT INTO invitations(slug,email,config_json,payment_id,published_at,amount_paise,currency,edit_until,hosted_until) VALUES ('legacy','buyer@example.com','{}','OLD-PAYMENT',100,49900,'INR',200,300); INSERT INTO influencer_payouts(coupon_code,period,amount_paise,status,reference,paid_at,updated_at) VALUES ('CREATOR','2026-08',4491,'paid','old-upi-ref',400,500)");
  const before=sql.prepare('SELECT * FROM invitations').get();const payout=sql.prepare('SELECT * FROM influencer_payouts').get();
  sql.exec(readFileSync(new URL('../migrations/0018_paypal.sql',import.meta.url),'utf8'));
  const after=sql.prepare('SELECT * FROM invitations').get();for(const key of Object.keys(before)) assert.deepEqual(after[key],before[key]);assert.equal(after.payment_provider,'razorpay');assert.equal(after.paypal_order_id,null);
  const afterPayout=sql.prepare('SELECT * FROM influencer_payouts').get();for(const key of Object.keys(payout)) assert.equal(afterPayout[key],payout[key]);assert.equal(afterPayout.currency,'INR');
});
