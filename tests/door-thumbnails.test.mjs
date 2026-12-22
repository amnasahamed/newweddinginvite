import { extraOpenings } from '../extra-openings.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import worker from '../worker/index.js';

const BUILTIN_IDS = ['1', '2', '3', '4', '6', ...extraOpenings.map(item => item.id)];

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
    }
  };
  sql.prepare('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)')
    .run(createHash('sha256').update('admin-test-session').digest('hex'), Math.floor(Date.now() / 1000) + 3600);
  const objects = new Map();
  const MEDIA = {
    async put(key, bytes, options) { objects.set(key, { bytes: new Uint8Array(bytes), contentType: options?.httpMetadata?.contentType }); },
    async delete(keys) { for (const key of [].concat(keys)) objects.delete(key); },
    async get(key) {
      const object = objects.get(key);
      return object ? { body: object.bytes, size: object.bytes.byteLength, httpEtag: '"t"' } : null;
    }
  };
  const env = { DB, MEDIA, PUBLIC_ROOT_DOMAIN: 'invitestory.in' };
  const call = (path, options = {}, admin = false) => {
    const headers = new Headers(options.headers);
    headers.set('origin', 'https://diy.invitestory.in');
    if (admin) headers.set('cookie', '__Host-invitestory_admin=admin-test-session');
    return worker.fetch(new Request(`https://diy.invitestory.in${path}`, { ...options, headers }), env, { waitUntil() {} });
  };
  const upload = (id, kind, type, bytes) => call(`/api/admin/doors/${id}/${kind}`, { method: 'PUT', headers: { 'content-type': type, 'content-length': String(bytes.byteLength) }, body: bytes }, true);
  const publicDoors = async () => (await (await call('/api/public/config')).json()).doors;
  return { sql, objects, call, upload, publicDoors };
}

const png = () => { const bytes = new Uint8Array(512); bytes.set([137, 80, 78, 71, 13, 10, 26, 10]); return bytes; };
const webpThumb = () => new Uint8Array(readFileSync(new URL('../public/assets/doors/1-thumb.webp', import.meta.url)));

test('packaged doors ship small WebP thumbnails next to their full posters', () => {
  for (const id of BUILTIN_IDS) {
    const thumb = statSync(new URL(`../public/assets/doors/${id}-thumb.webp`, import.meta.url));
    const poster = statSync(new URL(`../public/assets/doors/${id}.png`, import.meta.url));
    assert.ok(thumb.size < 40 * 1024, `thumbnail ${id} is ${thumb.size} bytes`);
    assert.ok(thumb.size * 20 < poster.size);
    const head = readFileSync(new URL(`../public/assets/doors/${id}-thumb.webp`, import.meta.url)).subarray(0, 12);
    assert.equal(head.toString('latin1', 0, 4) + head.toString('latin1', 8, 12), 'RIFFWEBP');
  }
});

test('public config gives each door a thumbnail, falling back to the poster for uploads without one', async () => {
  const f = fixture();
  f.sql.prepare("INSERT INTO admin_doors (id, title, poster_key, video_key) VALUES ('rose-gate', 'Rose Gate', 'doors/rose-gate.png', 'doors/rose-gate.mp4')").run();
  const doors = await f.publicDoors();
  const builtin = doors.find((door) => door.id === '1');
  assert.equal(builtin.posterUrl, '/assets/doors/1.png');
  assert.equal(builtin.thumbUrl, '/assets/doors/1-thumb.webp');
  const custom = doors.find((door) => door.id === 'rose-gate');
  assert.equal(custom.posterUrl, '/door-media/rose-gate.png');
  assert.equal(custom.thumbUrl, custom.posterUrl);
});

test('admin thumbnail upload is served and replaced posters drop the stale thumbnail', async () => {
  const f = fixture();
  f.sql.prepare("INSERT INTO admin_doors (id, title, poster_key, video_key) VALUES ('rose-gate', 'Rose Gate', 'doors/rose-gate.png', 'doors/rose-gate.mp4')").run();

  assert.equal((await f.call('/api/admin/doors/rose-gate/thumb', { method: 'PUT', headers: { 'content-type': 'image/webp' }, body: webpThumb() })).status, 401);
  assert.equal((await f.upload('rose-gate', 'thumb', 'image/png', png())).status, 415);
  assert.equal((await f.upload('rose-gate', 'thumb', 'image/webp', png())).status, 422);
  assert.equal((await f.upload('rose-gate', 'thumb', 'image/webp', new Uint8Array(300 * 1024))).status, 413);

  const saved = await f.upload('rose-gate', 'thumb', 'image/webp', webpThumb());
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await saved.json()).door.thumbUrl, '/door-media/thumbs/rose-gate.webp');
  assert.equal((await f.publicDoors()).find((door) => door.id === 'rose-gate').thumbUrl, '/door-media/thumbs/rose-gate.webp');

  const served = await f.call('/door-media/thumbs/rose-gate.webp');
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/webp');

  const poster = await f.upload('rose-gate', 'poster', 'image/png', png());
  assert.equal(poster.status, 200);
  assert.equal(f.objects.has('doors/thumbs/rose-gate.webp'), false);
  const door = (await f.publicDoors()).find((item) => item.id === 'rose-gate');
  assert.equal(door.thumbUrl, door.posterUrl);
});

test('a built-in door with an uploaded poster does not keep showing the packaged thumbnail', async () => {
  const f = fixture();
  f.sql.prepare("INSERT INTO admin_doors (id, title, poster_key) VALUES ('2', 'Royal', 'doors/2.png')").run();
  const door = (await f.publicDoors()).find((item) => item.id === '2');
  assert.equal(door.thumbUrl, '/door-media/2.png');
});

test('opening video can seek when static storage ignores the Range header', async () => {
  const env = { ASSETS: { fetch: async () => new Response('abcdef') }, PUBLIC_ROOT_DOMAIN: 'invitestory.in' };
  const read = range => worker.fetch(new Request('https://diy.invitestory.in/assets/doors/7.mp4', {headers:{range}}), env, {});
  const response = await read('bytes=2-4');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 2-4/6');
  assert.equal(await response.text(), 'cde');
  assert.equal(await (await read('bytes=4-')).text(), 'ef');
  assert.equal((await read('bytes=9-')).status, 416);
});
