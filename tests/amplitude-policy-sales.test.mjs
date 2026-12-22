import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { analyticsPolicy } from '../worker/analytics-policy.js';
import { captureAmplitude } from '../worker/amplitude.js';
import { saveAmplitudeCheckout, queueAmplitudePurchase, drainAmplitudeSales, revokeAmplitudeJourney, verifyRazorpayAnalytics } from '../worker/amplitude-sales.js';

const id = '11111111-1111-4111-8111-111111111111';
function request(country, body = {}, headers = {}) {
  const req = new Request('https://diy.invitestory.in/api/analytics/amplitude', {
    method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body)
  });
  Object.defineProperty(req, 'cf', {value: {country}});
  return req;
}
const readJson = req => req.json();
async function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(await readFile(new URL('../migrations/0020_amplitude_sales.sql', import.meta.url), 'utf8'));
  const env = {AMPLITUDE_ENABLED: 'true', AMPLITUDE_PRIVACY_READY: 'true', AMPLITUDE_SERVER_EVENTS_READY: 'true',
    AMPLITUDE_API_KEY: 'mock-only', AMPLITUDE_REGION: 'US', RAZORPAY_KEY_ID: 'mock', RAZORPAY_KEY_SECRET: 'mock',
    DB: {prepare(sql) {
      let values = [];
      return {bind(...args) {values = args; return this;},
        async first() {return db.prepare(sql).get(...values) || null;},
        async all() {return {results: db.prepare(sql).all(...values)};},
        async run() {return {meta: {changes: db.prepare(sql).run(...values).changes}};}};
    }, async batch(statements) {return Promise.all(statements.map(statement => statement.run()));}}
  };
  const draft = {id: 'private-draft', payment_provider: 'razorpay', razorpay_order_id: 'private-order',
    amount_paise: 99900, currency: 'INR', validity_months: 6, config_json: JSON.stringify({doorStyleId: '1', couple: {groom: 'PRIVATE'}})};
  const capture = {status: 'captured', orderId: draft.razorpay_order_id, amount: 99900, currency: 'INR', time: Date.now()};
  const snapshot = {deviceId: id, consent: false, collectionMode: 'automatic', expiresAt: Date.now() + 20 * 60 * 1000,
    qa: false, context: {acquisition_channel: 'meta', email: 'PRIVATE@example.com', selected_design: '1'}};
  return {db, env, draft, capture, snapshot};
}

test('India uses automatic collection; prior-consent markets and unknown locations cannot claim automatic mode', async () => {
  assert.equal(analyticsPolicy(request('IN'), Date.UTC(2026, 9, 14)), 'automatic');
  assert.equal(analyticsPolicy(request('IN'), Date.UTC(2027, 4, 13)), 'opt_in');
  for (const country of ['GB', 'DE', 'FR', 'NO']) assert.equal(analyticsPolicy(request(country)), 'opt_in');
  for (const country of [undefined, 'XX', 'US']) assert.equal(analyticsPolicy(request(country)), 'unavailable');
  const env = {AMPLITUDE_ENABLED: 'true', AMPLITUDE_PRIVACY_READY: 'true', AMPLITUDE_REGION: 'US', AMPLITUDE_API_KEY: 'mock',
    DB: {prepare() {return {bind() {return this;}, async first() {return {request_count: 1};}};}}};
  const body = {event: 'landing_viewed', deviceId: id, insertId: id, collectionMode: 'automatic', consent: false};
  const original = globalThis.fetch; let sent = 0;
  globalThis.fetch = async () => {sent++; return new Response('{}');};
  try {
    assert.equal((await captureAmplitude(request('IN', body), env, {readJson})).status, 202);
    for (const country of ['GB', undefined, 'XX']) assert.equal((await captureAmplitude(request(country, body), env, {readJson})).status, 204);
    assert.equal(sent, 1);
    assert.equal((await captureAmplitude(request('IN', body, {'sec-gpc': '1'}), env, {readJson})).status, 204);
  } finally {globalThis.fetch = original;}
});

test('verified purchases require an eligible checkout snapshot and matching capture; duplicate callbacks and retries use one event ID', async () => {
  const f = await fixture(); const original = globalThis.fetch; const outgoing = [];
  try {
    await saveAmplitudeCheckout(request('GB'), f.env, f.draft.id, f.snapshot);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_checkout_context').get().n, 0);
    await saveAmplitudeCheckout(request('IN'), f.env, f.draft.id, f.snapshot);
    for (const change of [{status: 'authorized'}, {amount: 1}, {currency: 'USD'}, {orderId: 'wrong'}]) {
      await queueAmplitudePurchase(f.env, f.draft, {...f.capture, ...change});
    }
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_sales_outbox').get().n, 0);
    await queueAmplitudePurchase(f.env, f.draft, f.capture);
    await queueAmplitudePurchase(f.env, f.draft, f.capture);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_sales_outbox').get().n, 1);
    globalThis.fetch = async (_url, options) => {outgoing.push(JSON.parse(options.body).events[0]); return new Response('{}', {status: outgoing.length === 1 ? 503 : 200});};
    await drainAmplitudeSales(f.env);
    assert.equal(f.db.prepare('SELECT attempts FROM amplitude_sales_outbox').get().attempts, 1);
    f.db.exec('UPDATE amplitude_sales_outbox SET next_attempt_at = 0');
    await drainAmplitudeSales(f.env); await drainAmplitudeSales(f.env);
    assert.equal(outgoing.length, 2);
    assert.equal(outgoing[0].insert_id, outgoing[1].insert_id);
    assert.equal(outgoing[1].event_properties.measurement, 'server_verified');
    assert.equal(outgoing[1].revenue, 999);
    assert.equal(outgoing[1].currency, 'INR');
    assert.equal(outgoing[1].event_properties.acquisition_channel, 'meta');
    assert.doesNotMatch(JSON.stringify(outgoing), /PRIVATE|private-order|private-draft|user_id/);
  } finally {globalThis.fetch = original; f.db.close();}
});

test('withdrawal cancels queued sales, expiry blocks opt-in purchases, and retention purges server context', async () => {
  const f = await fixture();
  try {
    const snapshot = {...f.snapshot, collectionMode: 'opt_in', consent: true, qa: true};
    await saveAmplitudeCheckout(request('GB'), f.env, f.draft.id, snapshot);
    await queueAmplitudePurchase(f.env, f.draft, {...f.capture, time: snapshot.expiresAt + 1});
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_sales_outbox').get().n, 0);
    await queueAmplitudePurchase(f.env, f.draft, f.capture);
    assert.equal(JSON.parse(f.db.prepare('SELECT payload_json FROM amplitude_sales_outbox').get().payload_json).event_properties.test_marker, 'qa_release_validation');
    assert.equal((await revokeAmplitudeJourney(request('GB', {deviceId: id}), f.env, readJson)).status, 204);
    await queueAmplitudePurchase(f.env, f.draft, f.capture);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_sales_outbox').get().n, 0);
    f.db.exec('UPDATE amplitude_revocations SET expires_at = 0');
    await drainAmplitudeSales(f.env);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_revocations').get().n, 0);
  } finally {f.db.close();}
});

test('Razorpay sales are independently checked against the provider before entering the outbox', async () => {
  const f = await fixture(); const original = globalThis.fetch; let providerCalls = 0, salesCalls = 0;
  try {
    await saveAmplitudeCheckout(request('IN'), f.env, f.draft.id, f.snapshot);
    globalThis.fetch = async url => {
      if (url.startsWith('https://api.razorpay.com/')) {providerCalls++; return Response.json({id: 'private-payment', status: providerCalls === 1 ? 'authorized' : 'captured', amount: 99900, currency: 'INR', order_id: 'private-order'});}
      salesCalls++; return new Response('{}');
    };
    await verifyRazorpayAnalytics(f.env, f.draft, 'private-payment');
    assert.equal(salesCalls, 0);
    await verifyRazorpayAnalytics(f.env, f.draft, 'private-payment');
    assert.equal(salesCalls, 1);
  } finally {globalThis.fetch = original; f.db.close();}
});

test('PayPal capture facts use the stored PayPal order and USD amount, never another provider order', async () => {
  const f = await fixture();
  try {
    const draft = {...f.draft, payment_provider: 'paypal', paypal_order_id: 'private-paypal', amount_paise: 1400, currency: 'USD'};
    await saveAmplitudeCheckout(request('IN'), f.env, draft.id, f.snapshot);
    const capture = {...f.capture, amount: 1400, currency: 'USD'};
    await queueAmplitudePurchase(f.env, draft, capture);
    assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM amplitude_sales_outbox').get().n, 0);
    await queueAmplitudePurchase(f.env, draft, {...capture, orderId: draft.paypal_order_id});
    const event = JSON.parse(f.db.prepare('SELECT payload_json FROM amplitude_sales_outbox').get().payload_json);
    assert.equal(event.revenue, 14);
    assert.equal(event.currency, 'USD');
    assert.equal(event.event_properties.payment_provider, 'paypal');
    assert.doesNotMatch(JSON.stringify(event), /private-paypal/);
  } finally {f.db.close();}
});
