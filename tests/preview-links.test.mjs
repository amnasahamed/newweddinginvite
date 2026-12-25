import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import worker from '../worker/index.js';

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
  assert.match(html, /"preview":true/);
  assert.doesNotMatch(html, /googletagmanager\.com/);
  assert.doesNotMatch(html, /connect\.facebook\.net/);
  assert.match(previewRes.headers.get('cache-control'), /no-store/);

  sql.prepare('UPDATE preview_links SET expires_at = ? WHERE token = ?').run(Math.floor(Date.now() / 1000) - 10, created.token);
  const expiredRes = await worker.fetch(new Request(created.url), env, {});
  assert.equal(expiredRes.status, 404);
  sql.close();
});
