import { cleanAmplitudeEvent, UUID_V4 } from '../amplitude-events.js';
import { amplitudeAvailable } from './amplitude.js';
import { analyticsPolicy } from './analytics-policy.js';

const endpoints = {US: 'https://api2.amplitude.com/2/httpapi', EU: 'https://api.eu.amplitude.com/2/httpapi'};
const TTL = 24 * 60 * 60 * 1000;
export function amplitudeSalesAvailable(env) {
  return amplitudeAvailable(env) && env.AMPLITUDE_SERVER_EVENTS_READY === 'true';
}
function log(category) { console.warn(JSON.stringify({event: 'amplitude_sales_failed', category})); }

export async function saveAmplitudeCheckout(request, env, draftId, snapshot) {
  if (!amplitudeSalesAvailable(env) || !snapshot || request.headers.get('dnt') === '1' || request.headers.get('sec-gpc') === '1') return;
  const mode = analyticsPolicy(request);
  if (mode === 'unavailable' || (mode === 'opt_in' && snapshot.consent !== true)
    || snapshot.collectionMode !== mode || !UUID_V4.test(snapshot.deviceId || '')
    || !Number.isSafeInteger(snapshot.expiresAt) || snapshot.expiresAt <= Date.now()
    || snapshot.expiresAt > Date.now() + (mode === 'automatic' ? TTL : 30 * 60 * 1000) || typeof snapshot.qa !== 'boolean') return;
  const context = cleanAmplitudeEvent('begin_checkout', snapshot.context)?.properties || {};
  try {
    await env.DB.prepare(`INSERT OR IGNORE INTO amplitude_checkout_context
      (draft_id, device_id, collection_mode, consent_expires_at, qa, context_json, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(draftId, snapshot.deviceId, mode, snapshot.expiresAt,
        snapshot.qa ? 1 : 0, JSON.stringify(context), Date.now() + TTL).run();
  } catch { log('snapshot'); }
}

export async function revokeAmplitudeJourney(request, env, readJson) {
  const body = await readJson(request, 256);
  if (!UUID_V4.test(body?.deviceId || '')) return new Response(null, {status: 400});
  if (!amplitudeSalesAvailable(env)) return new Response(null, {status: 204});
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO amplitude_revocations (device_id, expires_at) VALUES (?, ?)
      ON CONFLICT(device_id) DO UPDATE SET expires_at = excluded.expires_at`).bind(body.deviceId, Date.now() + TTL),
    env.DB.prepare('DELETE FROM amplitude_sales_outbox WHERE device_id = ? AND delivered_at IS NULL').bind(body.deviceId),
    env.DB.prepare('DELETE FROM amplitude_checkout_context WHERE device_id = ?').bind(body.deviceId)
  ]);
  return new Response(null, {status: 204, headers: {'cache-control': 'no-store'}});
}

// Only call with provider-confirmed capture facts, never browser success callbacks.
export async function queueAmplitudePurchase(env, draft, capture) {
  if (!amplitudeSalesAvailable(env) || capture?.status !== 'captured'
    || capture.orderId !== (draft.payment_provider === 'paypal' ? draft.paypal_order_id : draft.razorpay_order_id)
    || capture.amount !== draft.amount_paise || capture.currency !== draft.currency
    || !Number.isSafeInteger(capture.amount) || capture.amount <= 0
    || !['INR', 'USD'].includes(capture.currency) || !Number.isSafeInteger(capture.time)
    || capture.time <= 0 || capture.time > Date.now() + 10000) return;
  try {
    const context = await env.DB.prepare(`SELECT c.* FROM amplitude_checkout_context c
      WHERE c.draft_id = ? AND c.expires_at > ? AND NOT EXISTS
      (SELECT 1 FROM amplitude_revocations r WHERE r.device_id = c.device_id AND r.expires_at > ?)`)
      .bind(draft.id, Date.now(), Date.now()).first();
    if (!context || (context.collection_mode === 'opt_in' && capture.time > context.consent_expires_at)) return;
    const props = cleanAmplitudeEvent('begin_checkout', JSON.parse(context.context_json))?.properties || {};
    const config = JSON.parse(draft.config_json);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`amplitude-sale:${draft.id}`));
    const eventId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    const event = {
      event_type: 'purchase_verified', device_id: context.device_id, insert_id: eventId, time: capture.time,
      revenue: capture.amount / 100, currency: capture.currency, quantity: 1,
      productId: 'cinematic_invitation', revenueType: 'purchase',
      event_properties: {...props, schema_version: 'diy_amplitude_v2', measurement: 'server_verified',
        payment_provider: draft.payment_provider === 'paypal' ? 'paypal' : 'razorpay', currency: capture.currency,
        validity_months: draft.validity_months === 12 ? 12 : 6, discount_applied: Number(draft.discount_paise) > 0,
        selected_design: ['1', '2', '3', '4', '6'].includes(config.doorStyleId) ? config.doorStyleId : 'custom',
        ...(context.qa ? {test_marker: 'qa_release_validation'} : {})}
    };
    await env.DB.prepare(`INSERT OR IGNORE INTO amplitude_sales_outbox
      (event_id, draft_id, device_id, collection_mode, payload_json, next_attempt_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(eventId, draft.id, context.device_id, context.collection_mode,
        JSON.stringify(event), Date.now(), Date.now() + TTL).run();
  } catch { log('queue'); }
}

export async function verifyRazorpayAnalytics(env, draft, paymentId) {
  if (!amplitudeSalesAvailable(env)) return;
  try {
    const snapshot = await env.DB.prepare('SELECT draft_id FROM amplitude_checkout_context WHERE draft_id = ?').bind(draft.id).first();
    if (!snapshot) return;
    const response = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: {Authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}`},
      redirect: 'manual', signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return;
    const payment = await response.json();
    if (payment.id !== paymentId) return;
    await queueAmplitudePurchase(env, draft, {status: payment.status, orderId: payment.order_id,
      amount: payment.amount, currency: payment.currency, time: Date.now()});
    await drainAmplitudeSales(env);
  } catch { log('verification'); }
}

export async function drainAmplitudeSales(env) {
  if (!amplitudeSalesAvailable(env)) return;
  try {
    const rows = await env.DB.prepare(`SELECT o.* FROM amplitude_sales_outbox o WHERE delivered_at IS NULL
      AND next_attempt_at <= ? AND expires_at > ? AND attempts < 6 AND NOT EXISTS
      (SELECT 1 FROM amplitude_revocations r WHERE r.device_id = o.device_id AND r.expires_at > ?)
      ORDER BY next_attempt_at LIMIT 20`).bind(Date.now(), Date.now(), Date.now()).all();
    for (const row of rows.results || []) {
      // Stop automatic India collection once the notified consent tranche starts.
      if (row.collection_mode === 'automatic' && analyticsPolicy({cf: {country: 'IN'}}) !== 'automatic') continue;
      let status = 0;
      try {
        const response = await fetch(endpoints[env.AMPLITUDE_REGION], {method: 'POST', redirect: 'manual',
          signal: AbortSignal.timeout(5000), headers: {'content-type': 'application/json'},
          body: JSON.stringify({api_key: env.AMPLITUDE_API_KEY, events: [JSON.parse(row.payload_json)]})});
        status = response.status;
      } catch { /* Durable bounded retries happen on the existing maintenance cron. */ }
      const permanent = status >= 400 && status < 500 && status !== 429;
      await env.DB.prepare(`UPDATE amplitude_sales_outbox SET delivered_at = ?, attempts = attempts + 1,
        next_attempt_at = ?, expires_at = ? WHERE event_id = ?`).bind(status === 200 ? Date.now() : null,
        Date.now() + Math.min(6 * 60 * 60 * 1000, 30 * 60 * 1000 * 2 ** row.attempts),
        permanent ? Date.now() : row.expires_at, row.event_id).run();
      if (status !== 200) log(permanent ? 'permanent_delivery' : 'retryable_delivery');
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM amplitude_sales_outbox WHERE expires_at <= ?').bind(Date.now()),
      env.DB.prepare('DELETE FROM amplitude_checkout_context WHERE expires_at <= ?').bind(Date.now()),
      env.DB.prepare('DELETE FROM amplitude_revocations WHERE expires_at <= ?').bind(Date.now())
    ]);
  } catch { log('drain'); }
}
