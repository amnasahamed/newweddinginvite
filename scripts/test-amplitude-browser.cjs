// Local built-assets only. Every browser request is fulfilled or blocked; no backend is started.
// PLAYWRIGHT_MODULE_PATH may point to a preinstalled Playwright package.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../dist');
const privateMarker = 'PRIVATE_AUDIT';

async function run(browser, { width, enabled = true, gpc = false, dnt = false, visitorChoice = 'allow', failUpload = false, analyticsOffline = false, landingChoice = false, mode = 'opt_in' }) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = await context.newPage();
    const collect = enabled && !gpc && !dnt && (mode === 'automatic' || visitorChoice === 'allow');
    const amplitude = [], amplitudeAttempts = [], posthog = [], calls = [], errors = [];
    let orders = 0, verifyFail = true;
    page.on('pageerror', error => errors.push(error.message));
    await context.addInitScript(({ gpc, dnt }) => {
      Object.defineProperty(navigator, 'globalPrivacyControl', { value: gpc, configurable: true });
      Object.defineProperty(navigator, 'doNotTrack', { value: dnt ? '1' : null, configurable: true });
      window.Razorpay = class {
        constructor(options) { window.mockCheckout = options; }
        on(name, handler) { if (name === 'payment.failed') window.mockPaymentFailure = handler; }
        open() { window.checkoutOpened = true; }
      };
    }, { gpc, dnt });
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url());
      if (url.hostname !== 'localhost') return route.abort();
      if (url.pathname.startsWith('/api/')) {
        calls.push(request.method() + ' ' + url.pathname);
        let body = {}, status = 200;
        if (url.pathname === '/api/settings') body = { available: true, analyticsAvailable: true, amplitude: { available: enabled, collectionMode: mode }, aiAvailable: false, market: 'india', currency: 'INR', provider: 'razorpay', amountPaise: 99900, priceLabel: '₹999', rootDomain: 'invitestory.in' };
        else if (url.pathname === '/api/analytics/amplitude') {
          const headers = request.headers();
          assert.equal(headers.cookie, undefined); assert.equal(headers.referer, undefined);
          const event = JSON.parse(request.postData()); assert.equal(event.consent, mode === 'opt_in');
          assert.equal(event.properties.test_marker, 'qa_release_validation');
          amplitudeAttempts.push(event);
          if (!amplitude.some(previous => previous.insertId === event.insertId)) amplitude.push(event);
          assert.doesNotMatch(JSON.stringify(event), /PRIVATE_AUDIT|private-audit|example\.com|token=|draft=|mock-payment|mock-only|data:|blob:/);
          for (const key of Object.keys(event.properties)) assert.ok(['schema_version', 'measurement', 'viewport', 'test_marker', 'selected_design', 'selection_source', 'step', 'phase', 'field', 'reason', 'stage', 'source', 'gallery_type', 'state', 'acquisition_channel', 'payment_provider', 'currency', 'validity_months', 'discount_applied', 'occasion_type', 'theme', 'changed_field', 'variant'].includes(key));
          if (analyticsOffline) return route.abort();
          status = 202;
        } else if (url.pathname === '/api/analytics') { posthog.push(JSON.parse(request.postData())); status = 204; }
        else if (url.pathname === '/api/orders') {
          const input = JSON.parse(request.postData());
          body = { draftId: 'mock-' + ++orders, uploadToken: 'mock-only', orderId: 'order-mock-' + orders, keyId: 'mock-only', amount: input.validityMonths === 12 ? 149800 : 99900, currency: 'INR', provider: 'razorpay', validityMonths: input.validityMonths };
        } else if (url.pathname === '/api/payments/verify') { status = verifyFail ? 503 : 200; body = verifyFail ? { error: privateMarker + ' verification failure' } : { url: 'https://audit-only.example.com', validityMonths: 12 }; }
        else if (url.pathname.startsWith('/api/paypal/')) { status = 503; body = { error: privateMarker + ' recovery failure' }; }
        else if (failUpload && url.pathname.endsWith('/share-image')) { status = 503; body = { error: privateMarker + ' upload failure' }; }
        else if (url.pathname.startsWith('/api/slugs/')) body = { available: true };
        else if (url.pathname === '/api/public/current') status = 404;
        else if (url.pathname === '/api/auth/me') body = { authenticated: false };
        return route.fulfill({ status, contentType: 'application/json', body: status === 204 ? '' : JSON.stringify(body) });
      }
      const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: '' });
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.svg': 'image/svg+xml' };
      return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
    });
    await page.goto('http://localhost/?amplitude_qa=qa_release_validation&utm_source=PRIVATE_AUDIT&token=PRIVATE_AUDIT#PRIVATE_AUDIT');
    await page.waitForTimeout(300);
    if (mode !== 'automatic' || !collect) assert.equal(amplitude.length, 0, 'no preconsent events');
    else { assert.equal(await page.locator('#landingAmplitudeChoice').isVisible(), false); assert.ok(amplitude.some(event => event.event === 'landing_viewed')); }
    if (landingChoice) {
      const allow = await page.locator('#landingAmplitudeAllow').boundingBox(), decline = await page.locator('#landingAmplitudeDecline').boundingBox();
      assert.ok(Math.abs(allow.width - decline.width) < 2); assert.ok(allow.height >= 44 && decline.height >= 44);
      await page.locator('#landingAmplitudeAllow').click();
      await page.waitForTimeout(50);
      assert.equal(amplitude.filter(event => event.event === 'landing_viewed').length, 1, 'record the currently visible landing after acceptance');
    }
    await page.locator('#floatingCreateBtn').click();
    await page.locator('#quickYourName').fill(privateMarker); await page.locator('#quickPartnerName').fill(privateMarker);
    await page.getByRole('button', { name: 'See Our Invitation' }).click();
    await page.locator('#floatingCreateBtn').click();
    // Visit real editor views before deciding; none may be buffered for Amplitude.
    for (const view of ['design', 'extras', 'details']) await page.locator(`[data-builder-view="${view}"]`).click();
    await page.waitForTimeout(50);
    if (!landingChoice && mode !== 'automatic') assert.equal(amplitude.length, 0);
    else if (collect) for (const event of ['create_clicked', 'builder_started', 'names_completed', 'personalized_preview_viewed', 'continue_personalizing']) assert.ok(amplitude.some(x => x.event === event), event);
    if (enabled && mode !== 'automatic') {
      assert.equal(await page.locator('#landingAmplitudeChoice').isVisible(), true);
      if (!landingChoice) {
        const allowBox=await page.locator('#landingAmplitudeAllow').boundingBox(), declineBox=await page.locator('#landingAmplitudeDecline').boundingBox();
        assert.ok(Math.abs(allowBox.width-declineBox.width)<2);assert.ok(allowBox.height>=44 && declineBox.height>=44);
      }
      if (gpc || dnt) assert.equal(await page.locator('#landingAmplitudeAllow').isDisabled(), true);
      else if (visitorChoice==='allow' && !landingChoice) { await page.locator('#landingAmplitudeAllow').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#landingAmplitudeWithdraw').evaluate(el=>el===document.activeElement),true); }
      else if (visitorChoice==='decline') { await page.locator('#landingAmplitudeDecline').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#landingAmplitudeSettings').evaluate(el=>el===document.activeElement),true); }
    } else assert.equal(await page.locator('#landingAmplitudeChoice').isVisible(), false);
    // The floating prompt can be dismissed without opting in before continuing.
    if (enabled && mode !== 'automatic' && (gpc || dnt || visitorChoice === 'none')) {
      await page.locator('#landingAmplitudeDecline').focus();
      await page.keyboard.press('Escape');
    }
    await page.waitForTimeout(50);
    if (!landingChoice && mode !== 'automatic' && collect) assert.ok(amplitude.every(event => event.event === 'builder_step_viewed'), 'only the currently visible editor step is observed at acceptance');
    const navigationStart = amplitude.filter(x => x.event === 'builder_step_viewed').length;
    for (const view of ['details', 'design', 'design', 'extras', 'details']) {
      await page.locator(`[data-builder-view="${view}"]`).click();
    }
    await page.waitForTimeout(50);
    if (collect) assert.deepEqual(amplitude.filter(x => x.event === 'builder_step_viewed').slice(navigationStart).map(x => x.properties.step), ['design', 'extras', 'details']);
    await page.locator('[data-builder-view="design"]').click();
    await page.locator('#tabDoors > summary').click();
    await page.locator('.door-option-card:not(.active)').first().click();
    await page.locator('.door-option-card.active').click(); // Same selection must not create a second change.
    await page.locator('[data-builder-view="details"]').click();
    await page.locator('#smartDatePicker').fill('2027-01-20'); await page.locator('#smartTimePicker').fill('17:00');
    await page.locator('#inputVenue').fill(privateMarker); await page.locator('#inputLocation').fill(privateMarker);
    await page.getByRole('button', { name: 'Continue to payment', exact: true }).click();
    await page.locator('#publishCheckoutBtn').click(); assert.equal(orders, 0);
    await page.locator('#publishEmail').fill('PRIVATE_AUDIT@example.com'); await page.locator('#publishSlug').fill('private-audit');
    await page.locator('#publishTermsCheck').check(); await page.locator('#extendValidity').check();
    assert.equal(await page.locator('#publishPrice').innerText(), '₹1,498');
    await page.locator('#publishCheckoutBtn').click(); await page.waitForFunction(() => window.checkoutOpened);
    await page.evaluate(() => window.mockPaymentFailure({ error: { description: 'PRIVATE_AUDIT provider text' } }));
    await page.evaluate(() => window.mockCheckout.modal.ondismiss());
    await page.locator('#publishCheckoutBtn').click(); await page.waitForFunction(() => window.mockCheckout.order_id === 'order-mock-2');
    await page.evaluate(() => window.mockCheckout.handler({ razorpay_order_id: 'order-mock-2', razorpay_payment_id: 'mock-payment', razorpay_signature: 'mock-only' }));
    assert.equal(await page.locator('#publishCheckoutBtn').innerText(), 'Verify payment and publish');
    // Repeated verification failures are attempts, not new orders or verified revenue.
    await page.locator('#publishCheckoutBtn').click();
    verifyFail = false; await page.locator('#publishCheckoutBtn').click();
    await page.locator('#publishSuccess').waitFor({ state: 'visible' });
    await page.waitForTimeout(100);
    assert.equal(orders, 2); assert.deepEqual(errors, []);
    if (collect && mode !== 'automatic') {
      assert.equal(amplitude.filter(x => x.event === 'design_changed').length, 1);
      assert.ok(amplitude.some(x => x.event === 'checkout_validation_error'));
      assert.ok(amplitude.some(x => x.event === 'checkout_error' && x.properties.stage === 'finalize'));
      assert.ok(amplitude.some(x => x.event === 'checkout_error' && x.properties.stage === 'verification_retry'));
      assert.equal(amplitude.filter(x => x.event === 'payment_button_clicked' && x.properties.phase === 'verification_retry').length, 2);
      assert.equal(amplitude.filter(x => x.event === 'begin_checkout').length, 2);
      assert.ok(amplitude.some(x => x.event === 'payment_failed'));
      assert.equal(amplitude.some(x => /purchase|revenue|published/.test(x.event)), false);
      assert.equal(new Set(amplitude.map(x => x.insertId)).size, amplitude.length);
      if (analyticsOffline) {
        assert.ok(amplitudeAttempts.length > amplitude.length, 'failed sends are retried');
        for (const event of amplitude) assert.ok(amplitudeAttempts.filter(attempt => attempt.insertId === event.insertId).length <= 3, 'bounded retries preserve insert ID');
      }
      assert.equal(new Set(amplitude.map(x => x.deviceId)).size, 1);
      assert.notEqual(amplitude[0].deviceId, posthog[0].distinctId);
      const originalDevice = amplitude[0].deviceId;
      const restoredDesignCount = amplitude.filter(x => x.event === 'design_changed').length;
      await page.locator('#landingAmplitudeWithdraw').click();
      assert.equal(await page.locator('#landingAmplitudeSettings').evaluate(el=>el===document.activeElement),true);
      const withdrawalCount=amplitude.length;
      await page.locator('#closeStudioBtn').click();
      await page.locator('#floatingCreateBtn').click();
      for(const view of ['design','extras','details']) await page.locator(`[data-builder-view="${view}"]`).click();
      await page.waitForTimeout(50);assert.equal(amplitude.length,withdrawalCount);
      await page.locator('#landingAmplitudeSettings').click();await page.keyboard.press('Enter');
      await page.waitForTimeout(50);
      assert.ok(amplitude.slice(withdrawalCount).every(event => event.event === 'builder_step_viewed'), 'only current step after reacceptance');
      await page.locator('[data-builder-view="design"]').click();await page.waitForTimeout(50);
      assert.notEqual(amplitude.at(-1).deviceId,originalDevice);
      // A changed browser privacy signal overrides an already granted choice.
      await page.evaluate(()=>{Object.defineProperty(navigator,'globalPrivacyControl',{value:true,configurable:true});window.dispatchEvent(new Event('focus'));});
      assert.equal(await page.locator('#landingAmplitudeAllow').isDisabled(),true);
      const privacyCount=amplitude.length;
      await page.locator('[data-builder-view="extras"]').click();await page.waitForTimeout(50);assert.equal(amplitude.length,privacyCount);
      await page.evaluate(()=>{Object.defineProperty(navigator,'globalPrivacyControl',{value:false,configurable:true});window.dispatchEvent(new Event('focus'));});
      await page.locator('[data-builder-view="details"]').click();await page.waitForTimeout(50);assert.equal(amplitude.length,privacyCount);
      // Privacy revoked the stored choice; reloading cannot silently restore it.
      await page.reload(); await page.waitForTimeout(300);
      assert.equal(amplitude.filter(x => x.event === 'design_changed').length, restoredDesignCount);
      await page.locator('#floatingCreateBtn').click();
      const reloadCount=amplitude.length;
      await page.locator('[data-builder-view="design"]').click();await page.waitForTimeout(50);assert.equal(amplitude.length,reloadCount);
      await page.locator('#landingAmplitudeAllow').click();
      await page.locator('[data-builder-view="extras"]').click(); await page.waitForTimeout(50);
      assert.notEqual(amplitude.at(-1).deviceId, originalDevice);
      // Existing legacy PayPal recovery uses a separate button flow.
      await page.evaluate(() => sessionStorage.setItem('invitestory:paypal-checkout:v1', JSON.stringify({ draftId: 'mock-legacy', uploadToken: 'PRIVATE_AUDIT', orderId: 'PRIVATE_AUDIT', amount: 1400, currency: 'USD', email: 'PRIVATE_AUDIT@example.com' })));
      await page.evaluate(() => history.replaceState(null, '', '/'));
      await page.reload();
      await page.locator('#paypalVerifyBtn').waitFor({ state: 'visible' });
      const paypalReloadCount=amplitude.length;
      assert.equal(await page.locator('#landingAmplitudeWithdraw').isVisible(), true, 'consented journey survives PayPal recovery reload');
      const recoveryIdentity = amplitude.at(-1).deviceId;
      for (const button of ['#paypalVerifyBtn', '#paypalContinueBtn']) {
        await page.locator(button).click();
        await page.waitForFunction(selector => !document.querySelector(selector).disabled, button);
      }
      await page.waitForTimeout(50);
      assert.equal(amplitude.filter(x => x.event === 'payment_button_clicked' && x.properties.phase === 'paypal_recovery').length, 2);
      assert.equal(amplitude.filter(x => x.event === 'checkout_error' && x.properties.stage === 'paypal_recovery').length, 2);
      assert.equal(amplitude.filter(x => x.event === 'design_changed').length, restoredDesignCount);
      assert.equal(amplitude.at(-1).deviceId, recoveryIdentity);
    } else if (!collect) assert.equal(amplitude.length, 0);
    assert.deepEqual(errors, []);
    if (!gpc && !dnt) assert.equal(posthog.filter(x => x.event === 'purchase').length, 1, 'existing PostHog purchase behavior remains unchanged');
    console.log(JSON.stringify({ width, enabled, gpc, dnt, visitorChoice, failUpload, analyticsOffline, landingChoice, amplitudeEvents: amplitude.length, orders, pageErrors: errors.length, result: 'PASS' }));
  } finally { await context.close(); }
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  try {
    await run(browser, { width: 390 });
    await run(browser, { width: 360, landingChoice: true });
    await run(browser, { width: 360, failUpload: true, analyticsOffline: true });
    await run(browser, { width: 390, enabled: false });
    await run(browser, { width: 390, gpc: true });
    await run(browser, { width: 360, dnt: true });
    await run(browser, { width: 390, visitorChoice: 'decline' });
    await run(browser, { width: 360, visitorChoice: 'none' });
    await run(browser, { width: 390, mode: 'automatic' });
    await run(browser, { width: 360, mode: 'automatic', gpc: true });
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
