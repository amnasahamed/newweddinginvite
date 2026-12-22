import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

function fixture() {
  const stored = new Map();
  return { stored, DB: { prepare(sql) {
    let args;
    return {
      bind(...values) { args = values; return this; },
      async all() {
        assert.match(sql, /FROM admin_doors/);
        return { results: [] };
      },
      async first() {
        if (/FROM client_sessions/.test(sql)) return { id: 'owner', email: 'owner@example.com' };
        assert.match(sql, /FROM invitations/);
        return { config_json: JSON.stringify(stored.get(args[0])), audio_key: null };
      },
      async run() {
        assert.match(sql, /INSERT INTO projects/);
        stored.set(args[0], JSON.parse(args[4]));
      }
    };
  } } };
}

test('draft save preserves Cinematic and existing style identifiers', async () => {
  const { stored, DB } = fixture();
  for (const [layout, expected] of [['golden-vellum-seal', 'golden-vellum-seal'], ['golden-vellum-large', 'golden-vellum-large'], ['golden-vellum', 'golden-vellum'], ['botanical-vellum', 'botanical-vellum'], ['cinematic-heart', 'cinematic-heart'], ['cinematic', 'cinematic'], ['royal', 'royal'], ['garden', 'garden'], ['floral', 'floral'],
    ['ivory', 'ivory'], ['blush', 'blush'], ['classic', 'classic'], [undefined, 'classic'], ['unknown', 'classic']]) {
    const response = await worker.fetch(new Request('https://diy.invitestory.in/api/projects', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: '__Host-invitestory_session=fixture' },
      body: JSON.stringify({ config: { layout, doorStyleId: '1' } })
    }), { DB, PUBLIC_ROOT_DOMAIN: "invitestory.in" }, {});
    assert.equal(response.status, 201);
    const { project } = await response.json();
    assert.equal(project.config.layout, expected);
    assert.equal(stored.get(project.id).layout, expected);
  }
});

test('guest API returns the paid invitation config unchanged, even without a layout', async () => {
  const { stored, DB } = fixture();
  for (const layout of [undefined, 'classic', 'royal', 'garden', 'floral', 'ivory', 'blush', 'cinematic', 'cinematic-heart', 'botanical-vellum', 'golden-vellum', 'golden-vellum-large', 'golden-vellum-seal']) {
    const config = { doorStyleId: '1', couple: { groom: 'Ada', bride: 'Grace' }, ...(layout === undefined ? {} : { layout }) };
    stored.set('sample-wedding', config);
    const response = await worker.fetch(new Request('https://sample-wedding.invitestory.in/api/public/current'), { DB, PUBLIC_ROOT_DOMAIN: "invitestory.in" }, {});
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).config, config);
  }
});
