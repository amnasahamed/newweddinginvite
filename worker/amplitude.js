import { cleanAmplitudeEvent, UUID_V4 } from '../amplitude-events.js';
import { analyticsPolicy } from './analytics-policy.js';

const ENDPOINTS = Object.freeze({ US: 'https://api2.amplitude.com/2/httpapi', EU: 'https://api.eu.amplitude.com/2/httpapi' });
export function amplitudeAvailable(env) {
  return env.AMPLITUDE_ENABLED === 'true' && env.AMPLITUDE_PRIVACY_READY === 'true'
    && Object.hasOwn(ENDPOINTS, env.AMPLITUDE_REGION)
    && typeof env.AMPLITUDE_API_KEY === 'string' && env.AMPLITUDE_API_KEY.trim().length > 0;
}
export async function captureAmplitude(request, env, { readJson }) {
  const reply = status => new Response(null, { status, headers: { 'cache-control': 'no-store' } });
  if (!amplitudeAvailable(env) || request.headers.get('dnt') === '1' || request.headers.get('sec-gpc') === '1') return reply(204);
  const body = await readJson(request, 4096);
  if (!body) return reply(400);
  const policy = analyticsPolicy(request);
  if (policy === 'unavailable') return reply(204);
  // Legacy explicit opt-in remains accepted while assets are being rolled out.
  if (body.consent !== true && !(policy === 'automatic' && body.collectionMode === 'automatic')) return reply(204);
  const clean = cleanAmplitudeEvent(body?.event, body?.properties);
  if (!clean || typeof body?.deviceId !== 'string' || typeof body?.insertId !== 'string' || !UUID_V4.test(body?.deviceId || '') || !UUID_V4.test(body?.insertId || '')) return reply(400);
  // Reuse the existing counter table, keyed only by this anonymous page ID.
  // Do not create a new IP-derived identifier for this integration.
  const windowStart = Math.floor(Date.now() / 3600000) * 3600;
  const counter = await env.DB.prepare(`INSERT INTO abuse_counters (scope, actor_hash, window_start, request_count)
    VALUES ('amplitude-analytics', ?, ?, 1) ON CONFLICT(scope, actor_hash, window_start)
    DO UPDATE SET request_count = request_count + 1 RETURNING request_count`)
    .bind(body.deviceId, windowStart).first();
  if (Number(counter?.request_count || 0) > 300) return reply(429);
  try {
    const response = await fetch(ENDPOINTS[env.AMPLITUDE_REGION], {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: env.AMPLITUDE_API_KEY, events: [{
        event_type: clean.event, event_properties: clean.properties,
        device_id: body.deviceId, insert_id: body.insertId,
        time: Number.isSafeInteger(body.occurredAt) && body.occurredAt <= Date.now() + 10000
          && body.occurredAt >= Date.now() - 5 * 60 * 1000 ? body.occurredAt : Date.now()
        // No user_id, user_properties, UA, IP, referrer, location or revenue fields.
      }] })
    });
    if (response.status !== 200) console.warn(JSON.stringify({ event: 'amplitude_delivery_failed', category: 'upstream_http', upstream_status: response.status }));
    return reply(response.status === 200 ? 202 : response.status === 429 ? 429 : 502);
  } catch {
    console.warn(JSON.stringify({ event: 'amplitude_delivery_failed', category: 'transport_exception' }));
    return reply(502);
  }
}
