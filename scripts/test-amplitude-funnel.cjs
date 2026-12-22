// Run against an existing local dist build. All requests are fulfilled or blocked;
// this script never starts a server or contacts an analytics/payment provider.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const root = path.resolve(__dirname, '../dist');
const consentKey = 'invitestory:amplitude-consent:v3';
const journeyId = '00000000-0000-4000-8000-000000000001';
const marker = 'SYNTHETIC_FUNNEL_PRIVATE';
const allowedProperties = new Set(['schema_version', 'measurement', 'viewport', 'test_marker', 'selected_design', 'selection_source', 'step', 'phase', 'field', 'reason', 'stage', 'source', 'gallery_type', 'state', 'acquisition_channel', 'payment_provider', 'currency', 'validity_months', 'discount_applied', 'occasion_type', 'theme', 'changed_field', 'variant']);
const settings = { available: true, analyticsAvailable: true, amplitude: { available: true }, aiAvailable: false, market: 'india', currency: 'INR', provider: 'razorpay', amountPaise: 99900, priceLabel: '₹999', rootDomain: 'invitestory.in' };

async function fixture(browser, { query = '', delaySettings = false, savedDraft = false, initiallyHidden = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const amplitude = [], posthog = [], errors = [], unexpectedApi = [];
  const events = new EventEmitter();
  let releaseSettings;
  const settingsGate = new Promise(resolve => { releaseSettings = resolve; });
  if (!delaySettings) releaseSettings();
  page.on('pageerror', error => errors.push(error.message));
  await context.addInitScript(({ consentKey, journeyId, savedDraft, marker, initiallyHidden }) => {
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: false, configurable: true });
    Object.defineProperty(navigator, 'doNotTrack', { value: null, configurable: true });
    if (initiallyHidden) Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
    // Seed once per context, so reload really tests persisted consent and sticky QA.
    if (!sessionStorage.getItem('synthetic-funnel-seeded')) {
      localStorage.setItem(consentKey, JSON.stringify({ version: 2, id: journeyId, expiresAt: Date.now() + 25 * 60 * 1000, qa: true }));
      if (savedDraft) localStorage.setItem('inviteStoryProgress', JSON.stringify({ doorStyleId: '1', couple: { groom: marker + ' One', bride: marker + ' Two' } }));
      sessionStorage.setItem('synthetic-funnel-seeded', '1');
    }
  }, { consentKey, journeyId, savedDraft, marker, initiallyHidden });
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost') return route.abort();
    if (url.pathname === '/__synthetic_funnel_barrier__') return route.fulfill({ status: 204 });
    if (url.pathname.startsWith('/api/')) {
      let status = 200, body = {};
      if (url.pathname === '/api/settings') { await settingsGate; body = settings; }
      else if (url.pathname === '/api/analytics/amplitude') {
        try {
          const event = JSON.parse(request.postData());
          assert.equal(request.method(), 'POST');
          assert.equal(request.headers().cookie, undefined);
          assert.equal(request.headers().referer, undefined);
          assert.equal(event.consent, true);
          assert.equal(event.deviceId, journeyId);
          assert.equal(event.properties.schema_version, 'diy_amplitude_v2');
          assert.equal(event.properties.measurement, 'client_reported');
          assert.equal(event.properties.test_marker, 'qa_release_validation');
          assert.doesNotMatch(JSON.stringify(event), /SYNTHETIC_FUNNEL_PRIVATE|example\.invalid|data:|blob:|amount|revenue/);
          assert.doesNotMatch(event.event, /purchase|published|payment_success/);
          for (const key of Object.keys(event.properties)) assert.ok(allowedProperties.has(key), `Unexpected Amplitude property: ${key}`);
          amplitude.push(event);
          events.emit('change');
        } catch (error) { errors.push(error.message); events.emit('change'); }
        status = 202;
      } else if (url.pathname === '/api/analytics') {
        posthog.push(JSON.parse(request.postData())); events.emit('change'); status = 204;
      } else if (url.pathname === '/api/auth/me') body = { authenticated: false };
      else if (url.pathname === '/api/public/config') body = {};
      else if (url.pathname === '/api/invitations/mine') body = { invitations: [] };
      else if (url.pathname === '/api/public/current') status = 404;
      else {
        unexpectedApi.push(`${request.method()} ${url.pathname}`);
        status = 503; body = { error: 'Synthetic fixture blocked this endpoint' };
      }
      return route.fulfill({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(body) });
    }
    const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: '' });
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg' };
    return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
  });
  const matching = (name, list = amplitude) => list.filter(event => event.event === name);
  async function until(predicate, label) {
    if (predicate()) return;
    await new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); events.off('change', check); };
      const check = () => {
        if (errors.length) { cleanup(); reject(new Error(errors.join('\n'))); }
        else if (predicate()) { cleanup(); resolve(); }
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for ${label}; received ${amplitude.map(event => event.event).join(', ')}`)); }, 12000);
      events.on('change', check); check();
    });
  }
  const waitEvent = (name, count = 1) => until(() => matching(name).length >= count, `${name} (${count})`);
  async function barrier() {
    await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await fetch('/__synthetic_funnel_barrier__');
    });
  }
  async function configured(currentExposure = 'landing_viewed') {
    await page.waitForFunction(() => !document.getElementById('publishCheckoutBtn')?.disabled);
    await waitEvent(currentExposure);
    await barrier();
  }
  function verify() {
    assert.deepEqual(errors, [], 'No page or payload errors');
    assert.deepEqual(unexpectedApi, [], 'No unmocked API path, checkout, payment, or infrastructure calls');
    assert.equal(new Set(amplitude.map(event => event.insertId)).size, amplitude.length, 'Unique event IDs');
  }
  await page.goto(`http://localhost/?amplitude_qa=qa_release_validation${query}&utm_source=${marker}#${marker}`, { waitUntil: 'domcontentloaded' });
  return { context, page, amplitude, posthog, matching, waitEvent, until, barrier, configured, releaseSettings, verify };
}

async function landingCase(browser, query, savedDraft = false) {
  const f = await fixture(browser, { query, savedDraft });
  try {
    await f.configured();
    assert.equal(f.matching('landing_viewed').length, 1);
    assert.equal(f.matching('design_landing_viewed').length, query ? 1 : 0);
    assert.equal(f.matching('design_changed').length, 0, 'Restoring a design is not a user change');
    if (savedDraft) {
      assert.equal(await f.page.locator('#inputGroom').inputValue(), marker + ' One');
      assert.equal(f.matching('names_completed').length, 0, 'Restored names are not a new completion');
    }
    // Remove the QA URL and reload: the same bounded consent keeps its QA marker.
    await f.page.evaluate(() => history.replaceState(null, '', '/'));
    await f.page.reload({ waitUntil: 'domcontentloaded' });
    await f.waitEvent('landing_viewed', 2);
    await f.barrier();
    assert.equal(f.matching('landing_viewed').length, 2);
    f.verify();
    console.log(JSON.stringify({ case: savedDraft ? 'persisted-names-draft-landing-and-sticky-qa' : query ? 'persisted-design-landing-and-sticky-qa' : 'persisted-landing-and-sticky-qa', result: 'PASS', amplitudeEvents: f.amplitude.length }));
  } finally { await f.context.close(); }
}

async function galleryCase(browser, closeBeforeSettings) {
  const f = await fixture(browser, { query: '&designs=1,2', delaySettings: true });
  try {
    await f.page.locator('#designGallery[open]').waitFor({ state: 'visible' });
    assert.equal(f.amplitude.length, 0, 'Settings have not enabled collection');
    if (closeBeforeSettings) {
      await f.page.locator('#closeDesignGallery').click();
      await f.page.locator('#designGallery').waitFor({ state: 'hidden' });
    }
    f.releaseSettings();
    await f.configured(closeBeforeSettings ? 'landing_viewed' : 'design_gallery_viewed');
    if (!closeBeforeSettings) await f.waitEvent('design_gallery_viewed');
    await f.barrier();
    assert.equal(f.matching('landing_viewed').length, closeBeforeSettings ? 1 : 0, 'An open gallery occludes the landing');
    assert.equal(f.matching('design_landing_viewed').length, closeBeforeSettings ? 1 : 0);
    assert.deepEqual(f.matching('design_gallery_viewed').map(event => event.properties.gallery_type), closeBeforeSettings ? [] : ['ad_collection']);
    if (!closeBeforeSettings) {
      await f.page.locator('#closeDesignGallery').click();
      await f.barrier();
      assert.equal(f.matching('design_gallery_viewed').length, 1, 'Closing does not repeat the exposure');
    }
    f.verify();
    console.log(JSON.stringify({ case: closeBeforeSettings ? 'gallery-closed-before-settings-no-backfill' : 'gallery-visible-at-settings-once', result: 'PASS', amplitudeEvents: f.amplitude.length }));
  } finally { f.releaseSettings(); await f.context.close(); }
}

async function uiFunnelCase(browser) {
  const f = await fixture(browser);
  const { page } = f;
  try {
    await f.configured();
    await page.locator('#tapOverlay').click();
    await f.waitEvent('demo_opened');
    await page.locator('#replayBtn').click();
    await f.waitEvent('invitation_replayed');
    await page.locator('#floatingCreateBtn').click();
    await page.locator('#quickYourName').fill(marker + ' One');
    await page.locator('#quickPartnerName').fill(marker + ' Two');
    await page.getByRole('button', { name: 'See Our Invitation' }).click();
    await f.waitEvent('names_completed');
    await f.waitEvent('personalized_preview_viewed');
    await page.locator('#tapOverlay').click();
    await f.waitEvent('personalized_preview_opened');
    await page.locator('#floatingCreateBtn').click();
    await page.locator('#studioDashboard').waitFor({ state: 'visible' });
    await page.locator('#previewEssentialsBtn').click();
    await f.waitEvent('guest_preview_toggled');
    await page.locator('#exitClientModeBtn').click();
    await f.waitEvent('guest_preview_toggled', 2);
    assert.deepEqual(f.matching('guest_preview_toggled').map(event => event.properties.state), ['opened', 'closed']);
    // Drive validation with genuinely empty inputs, including both name fields.
    for (const id of ['inputGroom', 'inputBride', 'smartDatePicker', 'smartTimePicker', 'inputVenue', 'inputLocation']) await page.locator('#' + id).fill('');
    await page.getByRole('button', { name: 'Continue to payment', exact: true }).click();
    await f.waitEvent('field_validation_error', 5);
    assert.deepEqual(f.matching('field_validation_error').map(event => event.properties.field).sort(), ['address', 'date', 'names', 'time', 'venue']);
    assert.equal(await page.locator('#inputGroom').getAttribute('aria-invalid'), 'true');
    await page.locator('[data-builder-view="design"]').click();
    await page.locator('#tabMusic > summary').click();
    // The browser's real decoder rejects this in-memory malformed custom audio.
    await page.locator('#localAudioFileInput').setInputFiles({ name: marker + '.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from(marker + ' is not valid audio') });
    await f.waitEvent('music_prepare_failed');
    await f.until(() => f.matching('music_upload_failed', f.posthog).length === 1, 'existing PostHog music failure');
    await page.waitForFunction(() => document.getElementById('localAudioFileInput').value === '');
    assert.notEqual(await page.locator('#audioFileName').innerText(), 'Trimming the first 30 seconds…');
    await f.barrier();
    for (const name of ['demo_opened', 'invitation_replayed', 'create_clicked', 'builder_started', 'names_completed', 'personalized_preview_viewed', 'personalized_preview_opened', 'continue_personalizing', 'music_prepare_failed']) assert.equal(f.matching(name).length, 1, name);
    assert.equal(f.matching('music_upload_failed').length, 0, 'The legacy name is PostHog-only');
    assert.equal(f.matching('begin_checkout').length, 0);
    f.verify();
    console.log(JSON.stringify({ case: 'real-ui-demo-names-previews-validation-malformed-audio', result: 'PASS', amplitudeEvents: f.amplitude.length }));
  } finally { await f.context.close(); }
}

async function foregroundCase(browser) {
  const f = await fixture(browser, { initiallyHidden: true, query: '&design=1' });
  try {
    await f.page.waitForFunction(() => !document.getElementById('publishCheckoutBtn')?.disabled);
    await f.barrier();
    assert.equal(f.amplitude.length, 0, 'Background settings resolution is not a visible exposure');
    await f.page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await f.waitEvent('landing_viewed');
    await f.waitEvent('design_landing_viewed');
    await f.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await f.barrier();
    assert.equal(f.matching('landing_viewed').length, 1);
    assert.equal(f.matching('design_landing_viewed').length, 1);
    f.verify();
    console.log(JSON.stringify({ case: 'foreground-current-exposure-once', result: 'PASS', amplitudeEvents: f.amplitude.length }));
  } finally { await f.context.close(); }
}

(async () => {
  assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Build dist before running this test');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  try {
    await landingCase(browser, '');
    await landingCase(browser, '&design=1');
    await landingCase(browser, '', true);
    await galleryCase(browser, false);
    await galleryCase(browser, true);
    await uiFunnelCase(browser);
    await foregroundCase(browser);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
