import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.js';

function statementFor(db, sql) {
  return {
    sql,
    params: [],
    bind(...params) {
      this.params = params;
      return this;
    },
    async all() {
      if (sql.includes('SELECT id, audio_key, og_image_key FROM drafts')) {
        return { results: db.expiredDrafts.slice(0, this.params[0]) };
      }
      return { results: [] };
    },
    async first() {
      if (sql.includes('SELECT id, upload_token_hash, status, expires_at FROM drafts')) return db.uploadDraft;
      if (sql.includes('SELECT token_hash FROM admin_sessions')) return db.adminSession;
      if (sql.includes('SELECT config_json, audio_key, og_image_key FROM invitations')) return db.invitation;
      if (sql.includes('SELECT audio_key FROM invitations')) return db.audioInvitation;
      return null;
    },
    async run() {
      if (sql.includes('DELETE FROM drafts') && sql.includes('id IN')) {
        const ids = new Set(this.params);
        db.expiredDrafts = db.expiredDrafts.filter((row) => !ids.has(row.id));
      }
      return { meta: { changes: 0 } };
    }
  };
}

function mockDatabase(overrides = {}) {
  const db = {
    expiredDrafts: [],
    uploadDraft: null,
    invitation: null,
    audioInvitation: null,
    prepare(sql) {
      return statementFor(db, sql);
    },
    async batch(statements) {
      return Promise.all(statements.map((statement) => statement.run()));
    },
    ...overrides
  };
  return db;
}

async function runScheduled(env) {
  let cleanupPromise;
  worker.scheduled({}, env, { waitUntil(promise) { cleanupPromise = promise; } });
  await cleanupPromise;
}

test('expired draft cleanup removes every selected R2 object before its D1 row', async () => {
  const db = mockDatabase();
  db.expiredDrafts = Array.from({ length: 205 }, (_, index) => ({
    id: `draft-${index}`,
    audio_key: `drafts/${index}.wav`,
    og_image_key: index % 2 === 0 ? `drafts/${index}-share.png` : null
  }));
  const deletedKeys = [];
  const env = {
    DB: db,
    MEDIA: { async delete(keys) { deletedKeys.push(...keys); } }
  };

  await runScheduled(env);

  assert.equal(db.expiredDrafts.length, 0);
  assert.equal(deletedKeys.length, 308);
  assert.equal(new Set(deletedKeys).size, 308);
});

test('expired draft rows remain available for retry when R2 cleanup fails', async () => {
  const db = mockDatabase();
  db.expiredDrafts = [{ id: 'retry-me', audio_key: 'drafts/retry.wav', og_image_key: null }];
  const env = {
    DB: db,
    MEDIA: { async delete() { throw new Error('temporary R2 failure'); } }
  };

  await assert.rejects(runScheduled(env), /temporary R2 failure/);
  assert.equal(db.expiredDrafts.length, 1);
});

test('chunked uploads without Content-Length stop at the configured byte limit', async () => {
  const token = 'valid-upload-token';
  const tokenHashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const tokenHash = [...new Uint8Array(tokenHashBuffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const db = mockDatabase({
    uploadDraft: {
      id: 'draft-upload',
      upload_token_hash: tokenHash,
      status: 'pending',
      expires_at: Math.floor(Date.now() / 1000) + 600
    }
  });
  let mediaPuts = 0;
  const env = {
    DB: db,
    MEDIA: { async put() { mediaPuts += 1; } }
  };
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(3 * 1024 * 1024));
      controller.enqueue(new Uint8Array([1]));
      controller.close();
    }
  });
  const request = new Request('https://diy.invitestory.in/api/drafts/draft-upload/share-image', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'image/png'
    },
    body,
    duplex: 'half'
  });

  const response = await worker.fetch(request, env, {});

  assert.equal(response.status, 413);
  assert.equal(mediaPuts, 0);
});

test('admin purchase reporting returns useful summaries without raw customer config or auth data', async () => {
  const db = mockDatabase({ adminSession: { token_hash: 'session-hash' } });
  db.batch = async (statements) => {
    assert.equal(statements.length, 3);
    return [
      { results: [{ total_sales: 1, unique_customers: 1, recorded_revenue_paise: 1000, legacy_sales: 0, last_30_days: 1, with_music: 1 }] },
      { results: [{ total: 1 }] },
      { results: [{
        slug: 'zayd-and-layla', email: 'customer@example.com', payment_id: 'pay_safe', razorpay_order_id: 'order_safe',
        amount_paise: 1000, currency: 'INR', published_at: 1700000000, audio_key: 'published/audio.wav',
        og_image_key: 'published/share.png', client_id: 'client-safe', project_id: 'project-safe',
        config_json: JSON.stringify({
          couple: { groom: 'Zayd', bride: 'Layla' }, theme: 'champagne', doorStyleId: '2',
          event: { dateNum: '24', month: 'OCTOBER', year: '2026', venueName: 'Crystal Pavilion', mapUrl: 'https://maps.app.goo.gl/example' }
        })
      }] }
    ];
  };
  const request = new Request('https://diy.invitestory.in/api/admin/purchases?limit=25', {
    headers: { Cookie: '__Host-invitestory_admin=test-session' }
  });

  const response = await worker.fetch(request, { DB: db, PUBLIC_ROOT_DOMAIN: 'invitestory.in' }, {});
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.stats.recordedRevenuePaise, 1000);
  assert.equal(payload.purchases[0].couple.displayName, 'Zayd & Layla');
  assert.equal(payload.purchases[0].invitationUrl, 'https://zayd-and-layla.invitestory.in');
  assert.equal('config_json' in payload.purchases[0], false);
  assert.equal(JSON.stringify(payload).includes('upload_token'), false);
});

test('admin OTP requires the configured email and never discloses it', async () => {
  const db = mockDatabase();
  let sentEmail;
  const request = new Request('https://diy.invitestory.in/api/admin/request-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'attacker@example.com' })
  });
  const env = {
    DB: db,
    AUTH_PEPPER: 'test-only-pepper',
    ADMIN_EMAIL: 'owner@example.com',
    EMAIL_FROM: 'invitations@invitestory.in',
    EMAIL: { async send(message) { sentEmail = message; } }
  };

  const response = await worker.fetch(request, env, {});
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.sent, true);
  assert.equal(sentEmail, undefined);
  assert.equal('destination' in payload, false);
  const validResponse = await worker.fetch(new Request('https://diy.invitestory.in/api/admin/request-code', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ' OWNER@example.com ' })
  }), env, {});
  assert.equal(validResponse.status, 200);
  assert.deepEqual(await validResponse.json(), payload);
  assert.equal(sentEmail.to, 'owner@example.com');
  sentEmail = undefined;
  const missingResponse = await worker.fetch(new Request('https://diy.invitestory.in/api/admin/request-code', { method: 'POST' }), env, {});
  assert.deepEqual(await missingResponse.json(), payload);
  assert.equal(sentEmail, undefined);
});

test('legacy Studio URLs permanently redirect to the diy domain', async () => {
  const response = await worker.fetch(
    new Request('https://opening.invitestory.in/admin?from=bookmark'),
    { PUBLIC_ROOT_DOMAIN: 'invitestory.in', STUDIO_HOST: 'diy.invitestory.in' },
    {}
  );

  assert.equal(response.status, 308);
  assert.equal(response.headers.get('location'), 'https://diy.invitestory.in/admin?from=bookmark');
  assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(response.headers.get('strict-transport-security'), /includeSubDomains/);
});

test('checkout requires an explicit public-link privacy acknowledgement', async () => {
  const request = new Request('https://diy.invitestory.in/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://diy.invitestory.in' },
    body: JSON.stringify({
      email: 'customer@example.com', slug: 'private-couple', termsAccepted: true,
      termsVersion: '2026-10-04', publicLinkAcknowledged: false, config: {}
    })
  });
  const response = await worker.fetch(request, {
    DB: mockDatabase(), RAZORPAY_KEY_ID: 'test-key', RAZORPAY_KEY_SECRET: 'test-secret',
    AUTH_PEPPER: 'test-pepper'
  }, {});
  const payload = await response.json();

  assert.equal(response.status, 400);
  assert.match(payload.error, /viewable by anyone/i);
});

test('state-changing browser requests from another subdomain are blocked', async () => {
  const response = await worker.fetch(new Request('https://diy.invitestory.in/api/auth/logout', {
    method: 'POST', headers: { Origin: 'https://attacker.invitestory.in' }
  }), { DB: mockDatabase() }, {});

  assert.equal(response.status, 403);
});

test('published couple pages do not load marketing analytics or expose names', async () => {
  const db = mockDatabase({
    invitation: {
      og_image_key: null,
      config_json: JSON.stringify({
        couple: { groom: 'Private Groom', bride: 'Private Bride' },
        event: { venueName: 'Private Venue' },
        invitationTagline: 'Request the honor of your presence at their engagement',
        doorStyleId: '3'
      })
    }
  });
  const sourceHtml = `<!doctype html><html><head><title>Studio</title>
    <link rel="preload" as="image" id="preloadPoster" href="./assets/doors/1.png"><link rel="preload" as="video" id="preloadVideo" href="./assets/doors/1.mp4">
    <!-- Google tag (gtag.js) --><script src="https://www.googletagmanager.com/gtag/js?id=G-EQ8HF4HG90"></script><!-- End Google tag -->
    <!-- Meta Pixel Code --><script>fbq('init', '877558961848422')</script><!-- End Meta Pixel Code -->
    <meta name="description"><meta property="og:title"><meta property="og:description"><meta property="og:url"><meta property="og:image"><meta property="og:image:alt"><meta name="twitter:title"><meta name="twitter:description"><meta name="twitter:image"></head><body>
    <img id="doorPoster" src="./assets/doors/1.png"><video id="doorVideo" poster="./assets/doors/1.png"><source id="videoSource" src="./assets/doors/1.mp4" type="video/mp4"></video>
    <!-- Meta Pixel NoScript --><noscript><img src="https://www.facebook.com/tr?id=877558961848422"></noscript><!-- End Meta Pixel NoScript -->
    </body></html>`;
  const response = await worker.fetch(new Request('https://private-couple.invitestory.in/'), {
    DB: db,
    PUBLIC_ROOT_DOMAIN: 'invitestory.in',
    STUDIO_HOST: 'diy.invitestory.in',
    ASSETS: { async fetch() { return new Response(sourceHtml, { headers: { 'content-type': 'text/html' } }); } }
  }, {});
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(html.includes('G-EQ8HF4HG90'), false);
  assert.equal(html.includes('googletagmanager.com'), false);
  assert.equal(html.includes('877558961848422'), false);
  assert.equal(html.includes('facebook.com/tr'), false);
  assert.match(html, /Private Groom &amp; Private Bride/);
  assert.match(html, /Private Groom &amp; Private Bride — Engagement invitation/);
  assert.match(html, /celebrate the engagement of Private Groom &amp; Private Bride/);
  assert.match(html, /<body class="client-mode deliverable-mode">/);
  assert.match(html, /window\.__INVITESTORY_INVITATION__=/);
  assert.match(html, /id="preloadPoster" href="\/assets\/doors\/3\.png"/);
  assert.match(html, /id="preloadVideo" href="\/assets\/doors\/3\.mp4"/);
  assert.match(html, /id="doorPoster" src="\/assets\/doors\/3\.png"/);
  assert.match(html, /id="doorVideo" poster="\/assets\/doors\/3\.png"/);
  assert.match(html, /id="videoSource" src="\/assets\/doors\/3\.mp4"/);
  assert.equal(html.includes('id="doorPoster" src="./assets/doors/1.png"'), false);
});

test('index.html names no door, and published pages still get the chosen door from the real markup', async () => {
  const sourceHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  // The studio picks its first design client-side; a hard-coded door here would
  // download a full poster (and video) that is usually not the one shown.
  assert.equal(/assets\/doors\/\d+\.(png|mp4)/.test(sourceHtml), false);

  const db = mockDatabase({ invitation: { og_image_key: null, config_json: JSON.stringify({ couple: { groom: 'A', bride: 'B' }, doorStyleId: '4' }) } });
  const response = await worker.fetch(new Request('https://private-couple.invitestory.in/'), {
    DB: db, PUBLIC_ROOT_DOMAIN: 'invitestory.in', STUDIO_HOST: 'diy.invitestory.in',
    ASSETS: { async fetch() { return new Response(sourceHtml, { headers: { 'content-type': 'text/html' } }); } }
  }, {});
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(html.includes('<!-- door-preload -->'), false);
  assert.equal((html.match(/id="preloadPoster"/g) || []).length, 1);
  assert.match(html, /<link rel="preload" as="image" id="preloadPoster" href="\/assets\/doors\/4\.png" fetchpriority="high">\s*<link rel="preload" as="video" id="preloadVideo" href="\/assets\/doors\/4\.mp4" type="video\/mp4">\s*<link rel="stylesheet" href="\.\/style\.css">/);
  assert.match(html, /<img id="doorPoster" src="\/assets\/doors\/4\.png" alt=/);
  assert.match(html, /<video id="doorVideo" poster="\/assets\/doors\/4\.png" class="door-media video-player"[^>]*>/);
  assert.equal((html.match(/poster="/g) || []).length, 1);
  assert.match(html, /<source id="videoSource" src="\/assets\/doors\/4\.mp4" type="video\/mp4">/);
});

test('guest audio supports Android-style byte range requests', async () => {
  const db = mockDatabase({ audioInvitation: { audio_key: 'published/client.wav' } });
  let receivedRange;
  const response = await worker.fetch(new Request('https://couple.invitestory.in/media/couple/soundtrack?v=2', {
    headers: { Range: 'bytes=10-29' }
  }), {
    DB: db,
    PUBLIC_ROOT_DOMAIN: 'invitestory.in',
    MEDIA: {
      async get(_key, options) {
        receivedRange = options?.range?.get('range');
        return {
          body: new Uint8Array(20), size: 100, range: { offset: 10, length: 20 },
          httpEtag: '"audio-v2"', httpMetadata: { contentType: 'audio/wav' }
        };
      }
    }
  }, {});

  assert.equal(receivedRange, 'bytes=10-29');
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('accept-ranges'), 'bytes');
  assert.equal(response.headers.get('content-range'), 'bytes 10-29/100');
  assert.equal(response.headers.get('content-length'), '20');
});

test('admin door deletion protects purchased designs used by active customers', async () => {
  let mediaDeleted = false;
  let doorDisabled = false;

  const db = mockDatabase({
    adminSession: { token_hash: 'session-hash' }
  });

  const originalPrepare = db.prepare;
  db.prepare = function(sql) {
    if (sql.includes('SELECT * FROM admin_doors WHERE id = ?')) {
      return {
        bind() { return this; },
        async first() { return { id: 'marigold-palace', poster_key: 'doors/marigold.png', video_key: 'doors/marigold.mp4', enabled: 1 }; }
      };
    }
    if (sql.includes('SELECT COUNT(*) as count FROM invitations')) {
      return {
        bind() { return this; },
        async first() { return { count: 3 }; } // 3 active customer invitations use this door
      };
    }
    if (sql.includes('UPDATE admin_doors SET enabled = 0')) {
      return {
        bind() { return this; },
        async run() { doorDisabled = true; return { meta: { changes: 1 } }; }
      };
    }
    return originalPrepare(sql);
  };

  const response = await worker.fetch(new Request('https://diy.invitestory.in/api/admin/doors/marigold-palace', {
    method: 'DELETE',
    headers: {
      cookie: '__Host-invitestory_admin=test-token',
      origin: 'https://diy.invitestory.in'
    }
  }), {
    DB: db,
    PUBLIC_ROOT_DOMAIN: 'invitestory.in',
    MEDIA: {
      async delete() { mediaDeleted = true; }
    }
  }, {});

  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.archived, true);
  assert.equal(data.deleted, false);
  assert.equal(data.inUseCount, 3);
  assert.equal(mediaDeleted, false); // R2 media NOT deleted!
  assert.equal(doorDisabled, true); // Safely unlisted from studio
});


test('client hosts cannot access admin pages or APIs, even with an admin cookie', async () => {
  for (const host of ['our-wedding.invitestory.in', 'invitestory.in', 'other.example']) {
    for (const path of ['/admin', '/admin/', '/admin.html', '/admin.js', '/%61dmin.html', '/api/admin/me', '/api/admin/request-code', '/api/admin/verify-code']) {
      const response = await worker.fetch(new Request(`https://${host}${path}`, {
        method: path.includes('code') ? 'POST' : 'GET',
        headers: { cookie: '__Host-invitestory_admin=valid-token' }
      }), { STUDIO_HOST: 'diy.invitestory.in' }, {});
      assert.equal(response.status, 404, `${host}${path}`);
      assert.equal(await response.text(), 'Not found');
    }
  }
  const response = await worker.fetch(new Request('https://diy.invitestory.in/admin'), {
    ASSETS: { async fetch(request) { assert.equal(new URL(request.url).pathname, '/admin.html'); return new Response('Admin sign in'); } }
  }, {});
  assert.equal(response.status, 200);
});
