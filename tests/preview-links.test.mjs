import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import worker, { cleanPreviewCards } from '../worker/index.js';

function createDb(sql) {
  return {
    prepare(query) {
      let args = [];
      const stmt = {
        bind(...values) { args = values; return stmt; },
        async first() { return sql.prepare(query).get(...args) || null; },
        async all() { return { results: sql.prepare(query).all(...args) }; },
        async run() { return sql.prepare(query).run(...args); }
      };
      return stmt;
    },
    async batch(stmts) {
      const results = [];
      for (const s of stmts) results.push(await s.run());
      return results;
    }
  };
}

test('shareable preview links store sanitized snapshot, render watermarked HTML, and return 404 when expired', async () => {
  const sql = new DatabaseSync(':memory:');
  for (const name of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    sql.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
  }
  const env = {
    DB: createDb(sql),
    STUDIO_HOST: 'diy.invitestory.in',
    PUBLIC_ROOT_DOMAIN: 'invitestory.in',
    ASSETS: { fetch: async () => new Response(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), { headers: { 'content-type': 'text/html' } }) }
  };

  const createRes = await worker.fetch(new Request('https://diy.invitestory.in/api/preview-links', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: { doorStyleId: '2', couple: { groom: 'Aarav', bride: 'Meera' } } })
  }), env, {});
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.match(created.url, /^https:\/\/diy\.invitestory\.in\/preview\/[a-zA-Z0-9_-]+$/);

  const previewRes = await worker.fetch(new Request(created.url), env, {});
  assert.equal(previewRes.status, 200);
  const html = await previewRes.text();
  assert.match(html, /class="client-mode deliverable-mode preview-mode"/);
  assert.match(html, /Unpublished preview/);
  assert.match(html, /name="robots" content="noindex, nofollow, noarchive"/);
  assert.doesNotMatch(html, /rel="canonical"|application\/ld\+json|vowvel-stationery.jpg/);
  assert.equal(html.match(/property="og:title"/g).length, 1);
  assert.match(html, /"preview":true/);
  assert.doesNotMatch(html, /googletagmanager\.com/);
  assert.doesNotMatch(html, /connect\.facebook\.net/);
  assert.match(previewRes.headers.get('cache-control'), /no-store/);

  sql.prepare('UPDATE preview_links SET expires_at = ? WHERE token = ?').run(Math.floor(Date.now() / 1000) - 10, created.token);
  const expiredRes = await worker.fetch(new Request(created.url), env, {});
  assert.equal(expiredRes.status, 404);
  sql.close();
});

test('only approved previews get a guest hostname, with no fabricated order or payment', async () => {
  const { approvalSQL } = await import('../scripts/publish-managed.mjs');
  const sql = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    sql.exec(readFileSync(new URL('../migrations/'+file, import.meta.url), 'utf8'));
  }
  const images = new Map();
  const env = {
    ...JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url))).vars,
    DB: createDb(sql), ASSETS: { fetch: async () => new Response('<html><head><title>Studio</title><script src="./assets/app.js"></script></head><body></body></html>') },
    MEDIA: {put: async (key,value) => images.set(key,value), delete: async keys => keys.forEach(key => images.delete(key)),
      get: async key => images.has(key) && {body:'image', size:5, httpEtag:'"photo"'}}
  };
  const studio = 'https://www.vowvel.com', guest = 'https://demo-couple.vowvel.com';
  const get = url => worker.fetch(new Request(url), env, {});
  const post = (url, body) => worker.fetch(new Request(url, {method:'POST',body:JSON.stringify(body)}), env, {});
  assert.equal((await get(guest)).status, 404);
  assert.equal((await post(guest+'/api/preview-links',{})).status,404);
  assert.equal((await get(guest+'/admin')).status,404);
  assert.equal((await get(studio+'/api/slugs/cf-bounce')).status,200);
  assert.equal((await (await get(studio+'/api/slugs/cf-bounce')).json()).available,false);
  const draft = {couple:{groom:'Dev',bride:'Nora'},event:{dateNum:'21',month:'March',year:'2028'}};
  assert.equal((await post(studio+'/api/orders',{})).status,503);
  assert.equal((await post(studio+'/api/admin/request-code',{})).status,503);
  const form = new FormData();
  form.set('config',JSON.stringify(draft));
  const png = new Uint8Array(33);
  form.set('image',new Blob([png]),'cover.png');
  const upload = () => worker.fetch(new Request(studio+'/api/preview-links',{method:'POST',body:form}),env,{});
  assert.equal((await upload()).status,400);
  png.set([137,80,78,71,13,10,26,10]);
  new DataView(png.buffer).setUint32(16,1200);
  new DataView(png.buffer).setUint32(20,630);
  form.set('image',new Blob([png]),'cover.png');
  const preview = await (await upload()).json();
  assert.equal((await upload()).status,201);
  assert.equal(images.size,2);
  assert.match(await (await get(preview.url)).text(), /src="\/assets\/app.js"/);
  assert.throws(()=>approvalSQL(preview.url,'www'));
  const approve = sql.prepare(approvalSQL(preview.url,'demo-couple'));
  assert.equal(approve.get().slug,'demo-couple');
  assert.equal(approve.get(),undefined);
  assert.equal(sql.prepare('SELECT count(*) n FROM invitations').get().n,0);
  assert.equal((await (await get(studio+'/api/slugs/demo-couple')).json()).available,false);
  const page = await (await get(guest)).text();
  assert.match(page,/Dev &amp; Nora/);
  assert.ok(page.includes(guest+'/og/demo-couple.png'));
  assert.equal((await get(guest+'/og/demo-couple.png')).status,200);
  assert.equal((await get(guest+'/og/other.png')).status,404);
  assert.equal((await get(studio+'/i/demo-couple')).headers.get('location'),guest+'/');
  sql.exec('UPDATE preview_links SET expires_at = 0');
  assert.equal(sql.prepare(approvalSQL(preview.url,'another-couple')).get(),undefined);
  await cleanPreviewCards(env);
  assert.equal(images.size,1);
  assert.equal((await get(guest+'/og/demo-couple.png')).status,200);
  assert.equal((await get(guest)).status,200);
  sql.close();
});
