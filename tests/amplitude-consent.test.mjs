import test from 'node:test';
import assert from 'node:assert/strict';

test('floating consent collapses, reopens, withdraws and respects browser privacy', async () => {
  const keys = ['window', 'document', 'navigator'];
  const saved = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const nodes = new Map();
  let focused;
  for (const suffix of ['Choice', 'Prompt', 'Summary', 'Status', 'Allow', 'Decline', 'Settings', 'Withdraw']) {
    const classes = new Set();
    nodes.set('landingAmplitude' + suffix, {
      hidden: false, handlers: {},
      classList: { toggle(name, active) { active ? classes.add(name) : classes.delete(name); }, contains: name => classes.has(name) },
      addEventListener(name, handler) { this.handlers[name] = handler; },
      focus() { focused = suffix; }
    });
  }
  const storage = new Map();
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    location: { hostname: 'localhost', search: '' }, addEventListener() {},
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }
  } });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    body: { classList: { contains: () => false } },
    getElementById: id => nodes.get(id), addEventListener() {}
  } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { globalPrivacyControl: false } });
  try {
    const analytics = await import('../amplitude-analytics.js');
    const { setupAmplitudeConsent } = await import('../amplitude-consent.js');
    const node = suffix => nodes.get('landingAmplitude' + suffix);
    setupAmplitudeConsent();
    assert.equal(node('Choice').hidden, true, 'unconfigured analytics must stay hidden');
    analytics.configureAmplitudeAnalytics({ available: true });
    assert.equal(node('Prompt').hidden, false);
    node('Decline').handlers.click();
    assert.equal(analytics.getAmplitudeState().consent, false);
    assert.equal(node('Choice').classList.contains('is-collapsed'), true);
    assert.equal(focused, 'Settings');
    node('Settings').handlers.click();
    assert.equal(node('Prompt').hidden, false);
    assert.equal(node('Choice').classList.contains('is-collapsed'), false);
    node('Allow').handlers.click();
    assert.equal(analytics.getAmplitudeState().consent, true);
    assert.equal(node('Prompt').hidden, true);
    assert.equal(focused, 'Withdraw');
    node('Withdraw').handlers.click();
    assert.equal(analytics.getAmplitudeState().consent, false);
    node('Settings').handlers.click();
    node('Choice').handlers.keydown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
    assert.equal(node('Prompt').hidden, true);
    assert.equal(analytics.getAmplitudeState().consent, false);
    navigator.globalPrivacyControl = true;
    node('Settings').handlers.click();
    assert.equal(node('Allow').disabled, true);
    assert.equal(focused, 'Decline');
    analytics.configureAmplitudeAnalytics({ available: false });
    assert.equal(node('Choice').hidden, true);
    navigator.globalPrivacyControl = false;
    analytics.configureAmplitudeAnalytics({available: true, collectionMode: 'automatic', purchaseAvailable: true});
    assert.equal(node('Choice').hidden, true, 'Indian automatic collection must never show consent or settings');
    assert.equal(analytics.getAmplitudeState().consentRequired, false);
    assert.equal(analytics.getAmplitudeState().consent, true, 'automatic mode is eligible without an opt-in action');
    assert.equal(analytics.getAmplitudeCheckoutSnapshot().consent, false, 'automatic measurement is never labelled explicit consent');
    assert.ok(analytics.getAmplitudeCheckoutSnapshot().expiresAt > Date.now() + 23 * 60 * 60 * 1000);
    analytics.setAmplitudeContextProvider(() => {throw new Error('broken optional metadata');});
    assert.equal(analytics.getAmplitudeCheckoutSnapshot(), undefined, 'metadata failure cannot interrupt checkout');
    analytics.setAmplitudeContextProvider();
    analytics.configureAmplitudeAnalytics({available: true, collectionMode: 'opt_in'});
    assert.equal(analytics.getAmplitudeState().consent, false, 'automatic identity cannot grant consent in a regulated market');
  } finally {
    for (const [key, descriptor] of saved) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key];
  }
});
