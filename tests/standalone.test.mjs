import test from 'node:test';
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
