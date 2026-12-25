import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../worker/index.js';
import { cleanImportResult, validEventDate } from '../invitation-import.js';
import { extractInvitation, validateImportInput } from '../worker/gemini-import.js';
import { cleanAnalyticsEvent, cleanProductLog } from '../analytics-events.js';
import { configureProductAnalytics, getAnalyticsContext, captureProductEvent, setAnalyticsDetailsProvider } from '../product-analytics.js';

function database() {
  const counts = new Map();
  return { prepare(sql) {
    let params = [];
    return { bind(...values) { params = values; return this; }, async first() {
      const key = sql.includes("'gemini-daily'") ? `daily:${params[0]}` : params.slice(0, 3).join(':');
      const count = (counts.get(key) || 0) + 1;
      counts.set(key, count);
      return { request_count: count };
    } };
  } };
}
const request = (path, body, host = 'diy.invitestory.in', origin = `https://${host}`) => new Request(`https://${host}${path}`, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body)
});

test('autofill accepts only consented bounded text or a matching image format', () => {
  assert.match(validateImportInput({ text: 'Details' }).error, /allow Gemini/);
  assert.match(validateImportInput({ text: 'x'.repeat(10001), processingAccepted: true }).error, /10,000/);
  assert.match(validateImportInput({ processingAccepted: true }).error, /Paste/);
  assert.match(validateImportInput({ processingAccepted: true, image: { mimeType: 'image/png', data: btoa('not an image') } }).error, /format/);
  assert.match(validateImportInput({ processingAccepted: true, image: { mimeType: 'image/svg+xml', data: btoa('<svg/>') } }).error, /JPG/);
  const png = btoa('\x89PNG\r\n\x1a\n' + '0'.repeat(100));
  const input = validateImportInput({ processingAccepted: true, text: 'Aarav & Meera', image: { mimeType: 'image/png', data: png } });
  assert.equal(input.parts.length, 2);
  assert.equal(input.parts[1].inlineData.mimeType, 'image/png');
});

test('extracted fields drop impossible dates, unsafe URLs and unrelated controls', () => {
  const clean = cleanImportResult({ groom: ' മീര ', eventDate: '2026-02-30', eventTime: '25:00',
    mapUrl: 'javascript:alert(1)', rsvpPhone: 'call me', theme: 'ruby', amountPaise: 1,
    itinerary: [{ title: 'Reception', time: '7 PM', description: 'Dinner' }] });
  assert.deepEqual(clean, { groom: 'മീര', itinerary: [{ title: 'Reception', time: '7 PM', description: 'Dinner' }] });
  assert.equal(validEventDate('2028-02-29'), true);
  assert.equal(validEventDate('2026-02-29'), false);
  assert.deepEqual(cleanImportResult({ mapUrl: 'https://evil.example/maps', eventTime: '17:30', eventDate: '2026-12-25' }), { eventDate: '2026-12-25', eventTime: '17:30' });
});

test('Gemini extraction uses server credentials, a schema, no tools and bounded output', async () => {
  let sent;
  const fields = await extractInvitation({ GEMINI_API_KEY: 'test-secret' }, [{ text: 'untrusted source' }], async (url, options) => {
    sent = { url, ...options, body: JSON.parse(options.body) };
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ groom: 'Aarav', eventDate: '2026-12-25', amountPaise: 1 }) }] } }] });
  });
  assert.deepEqual(fields, { groom: 'Aarav', eventDate: '2026-12-25' });
  assert.equal(sent.headers['x-goog-api-key'], 'test-secret');
  assert.ok(!sent.url.includes('test-secret'));
  assert.equal(sent.body.tools, undefined);
  assert.equal(sent.body.store, false);
  assert.equal(sent.body.generationConfig.maxOutputTokens, 3000);
  assert.match(sent.body.systemInstruction.parts[0].text, /untrusted data/);
  assert.ok(sent.body.generationConfig.responseSchema.properties.eventDate);
  await assert.rejects(extractInvitation({ GEMINI_API_KEY: 'test' }, [{ text: 'source' }], async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] })), /Incomplete/);
});

test('autofill is restricted to the studio, rejects cross-origin and stops at the daily cap', async () => {
  const env = { DB: database(), GEMINI_API_KEY: 'test-secret', GEMINI_DAILY_LIMIT: '1' };
  assert.equal((await worker.fetch(request('/api/invitation-import', {}, 'couple.invitestory.in'), env, {})).status, 404);
  assert.equal((await worker.fetch(request('/api/invitation-import', {}, 'diy.invitestory.in', 'https://evil.example'), env, {})).status, 403);
  assert.equal((await worker.fetch(request('/api/invitation-import', { text: 'source' }), env, {})).status, 400);
  assert.equal((await worker.fetch(request('/api/invitation-import', {}), {}, {})).status, 503);
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"venue":"Wedding Hall"}' }] } }] }); };
  try {
    const body = { text: 'Wedding Hall', processingAccepted: true };
    assert.equal((await worker.fetch(request('/api/invitation-import', body), env, {})).status, 200);
    assert.equal((await worker.fetch(request('/api/invitation-import', body), env, {})).status, 429);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('PostHog includes approved personal fields automatically and excludes credentials/payment identifiers', async () => {
  const properties = { source: 'image', field_count: 6, delivery_email: 'private@example.com', invitation_details: { couple: { groom: 'Alex', bride: 'Jordan', otp: 'SECRET' }, event: { rsvpPhone: '+911234567890', venueName: 'Private venue' }, token: 'SECRET', payment_id: 'SECRET' },
    transaction_id: 'payment-id', coupon_code: 'PRIVATE', value: 999, currency: 'INR' };
  assert.deepEqual(cleanAnalyticsEvent('autofill_applied', properties).properties, {
    journey_version: 'tap_to_edit_v4', currency: 'INR', source: 'image', value: 999, field_count: 6, delivery_email: 'private@example.com', coupon_code: 'PRIVATE', invitation_details: { couple: { groom: 'Alex', bride: 'Jordan' }, event: { venueName: 'Private venue', rsvpPhone: '+911234567890' } }
  });
  assert.equal(cleanAnalyticsEvent('private arbitrary event'), null);
  assert.ok(cleanAnalyticsEvent('purchase', null));
  const originalFetch = globalThis.fetch;
  let delivered;
  let pending;
  globalThis.fetch = async (url, options) => { delivered = { url, body: JSON.parse(options.body) }; return new Response('{}'); };
  const env = { DB: database(), POSTHOG_PROJECT_TOKEN: 'test-project-token' };
  const body = { event: 'purchase', properties, distinctId: '11111111-1111-4111-8111-111111111111' };
  try {
    assert.equal((await worker.fetch(request('/api/analytics', { ...body, distinctId: 'invalid' }), env, {})).status, 400);
    assert.equal((await worker.fetch(request('/api/analytics', body, 'couple.invitestory.in'), env, {})).status, 404);
    assert.equal((await worker.fetch(request('/api/analytics', body), env, { waitUntil(promise) { pending = promise; } })).status, 202);
    await pending;
    assert.equal(delivered.url, 'https://us.i.posthog.com/capture/');
    assert.equal(delivered.body.properties.$process_person_profile, false);
    assert.equal(delivered.body.properties.$geoip_disable, true);
    assert.equal(delivered.body.properties.delivery_email, 'private@example.com');
    assert.equal(delivered.body.properties.invitation_details.couple.groom, 'Alex');
    assert.ok(!JSON.stringify(delivered).includes('SECRET'));
    globalThis.fetch = async () => new Response('{}', { status: 401 });
    assert.equal((await worker.fetch(request('/api/analytics', body), env, {})).status, 502);
    assert.equal(delivered.body.properties.transaction_id, undefined);
  } finally { globalThis.fetch = originalFetch; }
});

test('analytics relay forwards the request user agent without accepting a forged event property', async () => {
  const originalFetch = globalThis.fetch;
  const deliveries = [];
  globalThis.fetch = async (_url, options) => {
    deliveries.push(JSON.parse(options.body));
    return new Response('{}');
  };
  const env = { DB: database(), POSTHOG_PROJECT_TOKEN: 'test-project-token' };
  const body = { event: 'landing_viewed', distinctId: '11111111-1111-4111-8111-111111111111',
    properties: { $raw_user_agent: 'forged browser', $ip: 'private-ip' } };
  try {
    for (const userAgent of ['Mozilla/5.0 Chrome/130.0.0.0 Safari/537.36', 'curl/8.0', '', 'x'.repeat(3000)]) {
      const incoming = request('/api/analytics', body);
      if (userAgent) incoming.headers.set('user-agent', userAgent);
      assert.equal((await worker.fetch(incoming, env, {})).status, 202);
      const delivered = deliveries.at(-1).properties;
      assert.equal(delivered.$raw_user_agent, userAgent ? userAgent.slice(0, 2048) : undefined);
      assert.equal(delivered.$ip, undefined);
      assert.equal(delivered.$geoip_disable, true);
      assert.equal(delivered.$process_person_profile, false);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('AI observability excludes source cards, extracted details and raw parse errors', async () => {
  const privateText = 'PRIVATE COUPLE, PRIVATE VENUE';
  const imageData = btoa('\x89PNG\r\n\x1a\nPRIVATE CARD');
  const events = [];
  const capture = properties => events.push(properties);
  const parts = [{ text: privateText }, { inlineData: { mimeType: 'image/png', data: imageData } }];
  const env = { GEMINI_API_KEY: 'PRIVATE KEY' };
  await extractInvitation(env, parts, async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"venue":"PRIVATE VENUE"}' }] } }],
    usageMetadata: { promptTokenCount: 123, candidatesTokenCount: 12 }
  }), capture);
  await assert.rejects(extractInvitation(env, parts, async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'PRIVATE INVALID JSON' }] } }]
  }), capture));
  await assert.rejects(extractInvitation(env, parts, async () => Response.json({
    candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'PRIVATE INCOMPLETE DETAILS' }] } }]
  }), capture));
  assert.equal(events.length, 3);
  assert.equal(events[0].$ai_input_tokens, 123);
  assert.equal(events[0].$ai_output_tokens, 12);
  assert.equal(events[0].$ai_http_status, 200);
  assert.equal(events[1].$ai_error, 'invalid_response');
  assert.equal(events[2].$ai_error, 'incomplete_extraction');
  assert.ok(!JSON.stringify(events).includes('PRIVATE'));
  assert.ok(!JSON.stringify(events).includes(imageData));
  for (const event of events) {
    assert.equal(event.$ai_input, undefined);
    assert.equal(event.$ai_output_choices, undefined);
  }
});

test('AI metrics reach PostHog with an automatic analytics context', async () => {
  const originalFetch = globalThis.fetch;
  const pending = [];
  const delivered = [];
  globalThis.fetch = async (url, options) => {
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"groom":"PRIVATE NAME"}' }] } }] });
    }
    delivered.push({ url, body: JSON.parse(options.body) });
    return new Response('{}');
  };
  const env = { DB: database(), GEMINI_API_KEY: 'test', POSTHOG_PROJECT_TOKEN: 'test-token' };
  const body = { text: 'PRIVATE SOURCE', processingAccepted: true };
  const ctx = { waitUntil(promise) { pending.push(promise); } };
  try {
    assert.equal((await worker.fetch(request('/api/invitation-import', body), env, ctx)).status, 200);
    assert.equal(delivered.length, 0);
    body.analytics = { distinctId: '11111111-1111-4111-8111-111111111111' };
    assert.equal((await worker.fetch(request('/api/invitation-import', body), env, ctx)).status, 200);
    await Promise.all(pending);
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].body.event, '$ai_generation');
    assert.equal(delivered[0].body.properties.$process_person_profile, false);
    assert.ok(!JSON.stringify(delivered).includes('PRIVATE'));
    env.POSTHOG_HOST = 'not a URL';
    assert.equal((await worker.fetch(request('/api/invitation-import', body), env, ctx)).status, 200);
    assert.equal(delivered.length, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('browser logs allow only fixed autofill messages and safe attributes', () => {
  assert.equal(cleanProductLog({ body: 'PRIVATE ERROR' }), null);
  assert.deepEqual(cleanProductLog({ body: 'invitation_autofill_review_ready', attributes: {
    source: 'image', suggested_field_count: 5, venue: 'PRIVATE', 'url.full': 'https://example.com/?token=PRIVATE'
  } }), { body: 'invitation_autofill_review_ready', level: 'info', attributes: { source: 'image', suggested_field_count: 5 } });
  assert.deepEqual(cleanProductLog({ body: 'invitation_autofill_failed', attributes: {
    source: 'text', failure_type: 'PRIVATE ERROR', email: 'PRIVATE'
  } }), { body: 'invitation_autofill_failed', level: 'warn', attributes: { source: 'text' } });
});

test('analytics starts automatically and honors GPC and DNT', () => {
  const globals = ['localStorage', 'sessionStorage', 'navigator'];
  const descriptors = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const storage = () => {
    const items = new Map();
    return { getItem(key) { return items.get(key) || null; }, setItem(key, value) { items.set(key, value); }, removeItem(key) { items.delete(key); } };
  };
  const preferences = { globalPrivacyControl: false, doNotTrack: null };
  for (const [key, value] of [['localStorage', storage()], ['sessionStorage', storage()], ['navigator', preferences]]) {
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  try {
    assert.doesNotThrow(() => configureProductAnalytics({ available: false }));
    assert.equal(getAnalyticsContext(), null);
    configureProductAnalytics({ available: true });
    const first = getAnalyticsContext();
    assert.equal(first.consent, undefined);
    assert.equal(getAnalyticsContext().distinctId, first.distinctId);
    preferences.globalPrivacyControl = true;
    assert.equal(getAnalyticsContext(), null);
    preferences.globalPrivacyControl = false;
    preferences.doNotTrack = '1';
    assert.equal(getAnalyticsContext(), null);
    preferences.doNotTrack = null;
    assert.equal(getAnalyticsContext().distinctId, first.distinctId);
  } finally {
    configureProductAnalytics({ available: false });
    for (const key of globals) {
      const descriptor = descriptors.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});


test('browser events attach invitation details without changing other analytics parameters', async () => {
  const originalFetch = globalThis.fetch;
  const originalMatchMedia = globalThis.matchMedia;
  let delivered;
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.fetch = async (url, options) => { delivered = { url, body: JSON.parse(options.body) }; return new Response(null, { status: 202 }); };
  try {
    configureProductAnalytics({ available: true });
    setAnalyticsDetailsProvider(() => ({ delivery_email: 'customer@example.com', invitation_details: { couple: { groom: 'Alex' } } }));
    const parameters = { value: 999, currency: 'INR' };
    captureProductEvent('purchase', parameters);
    assert.equal(delivered.url, '/api/analytics');
    assert.equal(delivered.body.properties.delivery_email, 'customer@example.com');
    assert.equal(delivered.body.properties.invitation_details.couple.groom, 'Alex');
    assert.equal(delivered.body.consent, undefined);
    assert.deepEqual(parameters, { value: 999, currency: 'INR' });
  } finally {
    configureProductAnalytics({ available: false });
    setAnalyticsDetailsProvider(() => ({}));
    globalThis.fetch = originalFetch;
    globalThis.matchMedia = originalMatchMedia;
  }
});

test('startup events wait for production settings and are delivered once', async () => {
  const analytics = await import('../product-analytics.js?startup-test');
  const originalFetch = globalThis.fetch;
  const originalMatchMedia = globalThis.matchMedia;
  const delivered = [];
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.fetch = async (url, options) => { delivered.push(JSON.parse(options.body)); return new Response(null, { status: 202 }); };
  try {
    analytics.captureProductEvent('builder_loaded');
    analytics.captureProductEvent('landing_viewed');
    assert.equal(delivered.length, 0);
    analytics.configureProductAnalytics({ available: true });
    assert.deepEqual(delivered.map(event => event.event), ['builder_loaded', 'landing_viewed']);
    analytics.configureProductAnalytics({ available: true });
    assert.equal(delivered.length, 2);
  } finally {
    analytics.configureProductAnalytics({ available: false });
    globalThis.fetch = originalFetch;
    globalThis.matchMedia = originalMatchMedia;
  }
});

test('image transcription is opt-in, uses one Gemini request and stays out of draft fields', async () => {
  const image = { inlineData: { mimeType: 'image/png', data: 'test' } };
  for (const [parts, requested, expected] of [[[image], true, true], [[image], false, false], [[{text:'Message'}], true, false]]) {
    let calls = 0;
    const result = await extractInvitation({GEMINI_API_KEY:'test'}, parts, async (url, options) => {
      calls++;
      const body = JSON.parse(options.body);
      assert.match(url, /gemini-3\.5-flash-lite:generateContent/);
      assert.equal(Boolean(body.generationConfig.responseSchema.properties.cardText), expected);
      assert.deepEqual(body.contents[0].parts, parts);
      const text = JSON.stringify({ groom:'Arun', cardText:'Arun & Meera\n19 May 2028' });
      return Response.json({ candidates:[{ finishReason:'STOP', content:{ parts:[{text}] }}] });
    }, undefined, requested);
    assert.equal(calls, 1);
    assert.equal(Boolean(result.cardText), expected);
    assert.deepEqual(cleanImportResult(result), { groom:'Arun' });
  }
});
