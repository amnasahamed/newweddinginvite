import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as runtime from 'miniflare';
import { AMPLITUDE_EVENTS } from '../amplitude-events.js';

test('Workers runtime sends allowed events and never follows provider redirects', async () => {
  const appRoot = fileURLToPath(new URL('../', import.meta.url));
  const source = await readFile(new URL('../worker/amplitude.js', import.meta.url), 'utf8');
  const schema = await readFile(new URL('../amplitude-events.js', import.meta.url), 'utf8');
  for (const upstreamStatus of [200, 302]) {
    const outbound = [];
    const options = {
      log: new runtime.NoOpLog(), compatibilityDate: '2026-09-02', compatibilityFlags: ['nodejs_compat'],
      modulesRoot: appRoot,
      modules: [
        { type: 'ESModule', path: appRoot + 'runtime-test-entry.js', contents: `
          import { captureAmplitude } from './worker/amplitude.js';
          export default { fetch(request) {
            Object.defineProperty(request, 'cf', {value: {country: 'GB'}, configurable: true});
            return captureAmplitude(request, {
              AMPLITUDE_ENABLED: 'true', AMPLITUDE_PRIVACY_READY: 'true', AMPLITUDE_REGION: 'US',
              AMPLITUDE_API_KEY: 'mock-only',
              DB: { prepare() { return { bind() { return this; }, async first() { return {request_count: 1}; } }; } }
            }, {readJson: r => r.json()});
          } };
        ` },
        { type: 'ESModule', path: appRoot + 'worker/amplitude.js', contents: source },
        { type: 'ESModule', path: appRoot + 'worker/analytics-policy.js', contents: await readFile(new URL('../worker/analytics-policy.js', import.meta.url), 'utf8') },
        { type: 'ESModule', path: appRoot + 'amplitude-events.js', contents: schema }
      ],
      // Replace every outbound connection; this test cannot contact a provider.
      outboundService: async request => {
        outbound.push({url: request.url, method: request.method, body: await request.json()});
        return new Response('{}', {status: upstreamStatus, headers: upstreamStatus === 302 ? {location: 'https://redirect.invalid/'} : {}});
      }
    };
    const mf = new runtime.Miniflare(runtime.convertV4MiniflareOptions ? runtime.convertV4MiniflareOptions(options) : options);
    const body = {
      event: 'builder_step_viewed', properties: {step: 'design', test_marker: 'qa_release_validation'},
      deviceId: '11111111-1111-4111-8111-111111111111', insertId: '22222222-2222-4222-8222-222222222222', consent: true
    };
    const send = (consent = true, headers = {}) => mf.dispatchFetch('http://localhost/api/analytics/amplitude', {
      method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify({...body, consent})
    });
    try {
      assert.equal((await send(false)).status, 204);
      assert.equal((await send(true, {'sec-gpc': '1'})).status, 204);
      assert.equal(outbound.length, 0);
      assert.equal((await send()).status, upstreamStatus === 200 ? 202 : 502);
      assert.equal(outbound.length, 1, 'must send once to the ingestion host and never follow Location');
      assert.equal(outbound[0].url, 'https://api2.amplitude.com/2/httpapi');
      assert.equal(outbound[0].method, 'POST');
      assert.equal(outbound[0].body.api_key, 'mock-only');
      assert.equal(outbound[0].body.events[0].event_type, 'builder_step_viewed');
      assert.equal(outbound[0].body.events[0].event_properties.test_marker, 'qa_release_validation');
      if (upstreamStatus === 200) for (const [event, fields] of Object.entries(AMPLITUDE_EVENTS)) {
        const properties = { viewport: 'mobile', test_marker: 'qa_release_validation', email: 'PRIVATE', value: 999,
          ...Object.fromEntries(Object.entries(fields).map(([key, values]) => [key, values[0]])) };
        assert.equal((await mf.dispatchFetch('http://localhost/api/analytics/amplitude', {
          method: 'POST', headers: {'content-type':'application/json'}, body: JSON.stringify({...body, event, properties})
        })).status, 202, event);
        const received = outbound.at(-1).body.events[0];
        assert.equal(received.event_type, event);
        assert.equal(received.event_properties.schema_version, 'diy_amplitude_v2');
        assert.equal(received.event_properties.test_marker, 'qa_release_validation');
        assert.equal(received.event_properties.measurement, 'client_reported');
        assert.equal(received.event_properties.value, undefined);
        assert.doesNotMatch(JSON.stringify(received), /PRIVATE/);
      }
    } finally { await mf.dispose(); }
  }
});
