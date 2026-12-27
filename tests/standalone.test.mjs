import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.js';

const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url)));
const env = config.vars;
const call = (path, method='GET') => worker.fetch(new Request('https://'+env.STUDIO_HOST+path,{method}),env,{});

test('new Worker has no shared routes, scheduled jobs, or customer bindings', async () => {
  assert.equal(config.name,'newweddinginvite');
  assert.equal(config.workers_dev,true);
  assert.equal(env.STUDIO_HOST,'newweddinginvite.amnasahmd.workers.dev');
  assert.deepEqual(config.triggers.crons,[]);
  for (const key of ['route','routes','d1_databases','r2_buckets','send_email']) assert.equal(config[key],undefined);
  await worker.scheduled({},env,{waitUntil(){assert.fail('Unexpected maintenance job')}});
});

test('standalone studio offers all designs without cloud storage or live checkout', async () => {
  const catalogue = await (await call('/api/public/config')).json();
  assert.equal(catalogue.doors.length,17);
  assert.equal((await (await call('/api/settings')).json()).available,false);
  assert.equal((await call('/api/orders','POST')).status,503);
  assert.equal((await call('/api/public/current')).status,404);
  assert.deepEqual(await (await call('/api/auth/me')).json(),{client:null});
});

test('standalone autofill needs a secret and quota, and keeps checkout disabled', async t => {
  const { ImportQuota } = await import('../worker/import-quota.js');
  const storage = new Map();
  storage.put = storage.set;
  storage.setAlarm = () => {};
  const counter = new ImportQuota({ storage, blockConcurrencyWhile: fn => fn() });
  const configured = {
    ...env, GEMINI_API_KEY: 'test-secret', GEMINI_DAILY_LIMIT: '6',
    IMPORT_QUOTA: {
      idFromName: name => name,
      get: () => ({ fetch: (url, init) => counter.fetch(new Request(url, init)) })
    }
  };
  const base = 'https://' + env.STUDIO_HOST;
  const settings = async bindings => (await worker.fetch(new Request(base + '/api/settings'), bindings, {})).json();
  assert.equal((await settings({ ...configured, IMPORT_QUOTA: undefined })).aiAvailable, false);
  assert.equal((await settings({ ...configured, GEMINI_API_KEY: '' })).aiAvailable, false);
  const ready = await settings(configured);
  assert.equal(ready.aiAvailable, true);
  assert.equal(ready.available, false);
  assert.ok(!JSON.stringify(ready).includes('test-secret'));
  const post = (body, ip = '192.0.2.1', origin = base) => worker.fetch(new Request(base + '/api/invitation-import', {
    method: 'POST', headers: { origin, 'cf-connecting-ip': ip, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  }), configured, {});
  const details = { text: 'Example Hall', processingAccepted: true };
  assert.equal((await post(details, undefined, 'https://example.org')).status, 403);
  assert.equal((await post({ text: 'Example Hall' })).status, 400);
  const api = t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"venue":"Example Hall"}' }] } }]
  }));
  assert.equal((await (await post(details)).json()).fields.venue, 'Example Hall');
  const image = { mimeType: 'image/png', data: btoa('\x89PNG\r\n\x1a\nfixture') };
  assert.equal((await post({ image, processingAccepted: true })).status, 200);
  for (let n = 0; n < 3; n++) assert.equal((await post(details)).status, 200);
  assert.equal((await post(details)).status, 429);
  assert.equal((await post(details, '192.0.2.2')).status, 200);
  assert.equal((await post(details, '192.0.2.2')).status, 429);
  assert.equal(api.mock.callCount(), 6);
  assert.doesNotMatch(JSON.stringify(storage.get('usage')), /Example Hall|192\.0\.2|fixture/);
});

test('both public studio hosts initialize the editor and reach autofill validation', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const bootstrap = html.match(/<body>\s*<script>([\s\S]*?)<\/script>/)[1];
  assert.equal(env.STUDIO_ALIAS, 'www.vowvel.com');
  for (const host of [env.STUDIO_HOST, env.STUDIO_ALIAS, 'guest.vowvel.com']) {
    const studio = host !== 'guest.vowvel.com';
    const classes = new Set();
    const body = { dataset: {}, classList: {
      contains: name => classes.has(name), add: (...names) => names.forEach(name => classes.add(name))
    } };
    runInNewContext(bootstrap, {
      window: {}, document: { body }, location: { hostname: host, search: '', hash: '' },
      URLSearchParams, matchMedia: () => ({ matches: true })
    });
    assert.equal('studioHost' in body.dataset, studio);
    assert.equal(classes.has('builder-landing'), studio);
    const origin = 'https://' + host;
    const response = await worker.fetch(new Request(origin + '/api/invitation-import', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}'
    }), { ...env, GEMINI_API_KEY: 'test', IMPORT_QUOTA: {} }, {});
    assert.equal(response.status, studio ? 400 : 404);
    if (studio) assert.match((await response.json()).error, /allow Gemini/);
  }
});

test('bare Vowvel links redirect to HTTPS www without losing paths or query strings', async () => {
  for (const [method, path] of [['GET', '/'], ['HEAD', '/privacy'], ['GET', '/preview/abc123?name=A%26B&ref=one&ref=two'], ['GET', '//other.example/path']]) {
    const response = await worker.fetch(new Request('http://vowvel.com' + path, { method }), env, {});
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), 'https://' + env.STUDIO_ALIAS + path);
  }
  for (const host of [env.STUDIO_ALIAS, env.STUDIO_HOST]) {
    const response = await worker.fetch(new Request('https://' + host + '/api/settings'), env, {});
    assert.equal(response.status, 200);
  }
  const post = await worker.fetch(new Request('https://vowvel.com/api/invitation-import', { method: 'POST' }), env, {});
  assert.equal(post.status, 404);
});
