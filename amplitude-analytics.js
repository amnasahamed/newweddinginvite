import { cleanAmplitudeEvent, UUID_V4 } from './amplitude-events.js';

// A new choice is needed because the notice now includes verified payment events.
export const AMPLITUDE_CONSENT_KEY = 'invitestory:amplitude-consent:v3';
export const AMPLITUDE_JOURNEY_TTL_MS = 30 * 60 * 1000;
const AUTOMATIC_JOURNEY_KEY = 'invitestory:amplitude-automatic:v1';
const automaticJourneyTtl = 24 * 60 * 60 * 1000;
const journeyTtl = () => collectionMode === 'automatic' ? automaticJourneyTtl : AMPLITUDE_JOURNEY_TTL_MS;
const storageKey = () => collectionMode === 'automatic' ? AUTOMATIC_JOURNEY_KEY : AMPLITUDE_CONSENT_KEY;
let enabled = false, configured = false, consent = false;
let deviceId = '', expiresAt = 0, qa = false, lastStep = '', expiryTimer;
let collectionMode = 'opt_in';
const stateListeners = new Set();
let storageListening = false, persistentChoice = false, contextProvider = () => ({}), serverPurchaseAvailable = false;
const pendingRequests = new Set();

function privacyBlocked() {
  return navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || window.doNotTrack === '1';
}
function revokeServerJourney() {
  if (!consent || !serverPurchaseAvailable) return;
  try {
    void Promise.resolve(fetch('/api/analytics/amplitude/revoke', {method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: {'content-type': 'application/json'}, body: JSON.stringify({deviceId}), keepalive: true})).catch(() => {});
  } catch { /* Browser collection still stops when the withdrawal request fails. */ }
}
function studioContext() {
  return ['diy.invitestory.in', 'localhost', '127.0.0.1'].includes(window.location.hostname)
    && !window.__INVITESTORY_INVITATION__ && !document.body.classList.contains('deliverable-mode');
}
function qaRequested() { return new URLSearchParams(window.location.search || '').get('amplitude_qa') === 'qa_release_validation'; }
function readChoice() {
  try {
    const value = JSON.parse(window.localStorage.getItem(storageKey()));
    if (value?.version === 2 && typeof value.id === 'string' && UUID_V4.test(value.id)
      && Object.keys(value).sort().join(',') === 'expiresAt,id,qa,version'
      && Number.isSafeInteger(value.expiresAt) && value.expiresAt > Date.now()
      && value.expiresAt <= Date.now() + journeyTtl() && typeof value.qa === 'boolean') return value;
    window.localStorage.removeItem(storageKey());
  } catch { /* Unavailable storage falls back to this page only. */ }
  return null;
}
function writeChoice() {
  try { window.localStorage.setItem(storageKey(), JSON.stringify({version: 2, id: deviceId, expiresAt, qa})); persistentChoice = true; } catch { /* Page-only fallback. */ }
}
function discardConsent(removeStored = true) {
  consent = false; deviceId = ''; expiresAt = 0; qa = false; lastStep = ''; persistentChoice = false;
  if (expiryTimer) window.clearTimeout?.(expiryTimer);
  expiryTimer = undefined;
  for (const controller of pendingRequests) controller.abort();
  pendingRequests.clear();
  if (removeStored) try { window.localStorage.removeItem(storageKey()); } catch { /* No storage available. */ }
}
function scheduleExpiry() {
  if (expiryTimer) window.clearTimeout?.(expiryTimer);
  if (typeof window.setTimeout === 'function') expiryTimer = window.setTimeout(() => { getAmplitudeState(); notifyState(); }, Math.max(0, expiresAt - Date.now()));
}
function restoreChoice() {
  const value = readChoice();
  if (!value) return;
  persistentChoice = true; consent = true; deviceId = value.id; expiresAt = value.expiresAt; qa = value.qa || qaRequested();
  if (qa !== value.qa) writeChoice();
  scheduleExpiry();
}
// Same-origin journeys: 24 hours in automatic India mode, 30 minutes with opt-in.
export function getAmplitudeState() {
  if (consent && persistentChoice) {
    const stored = readChoice();
    if (!stored || stored.id !== deviceId) discardConsent(false);
    else { qa ||= stored.qa; expiresAt = Math.min(expiresAt, stored.expiresAt); }
  }
  const blocked = privacyBlocked();
  if (blocked) revokeServerJourney();
  if (blocked || !studioContext() || (configured && !enabled) || (consent && expiresAt <= Date.now())) discardConsent();
  if (collectionMode === 'automatic' && enabled && studioContext() && !blocked && !consent) {
    restoreChoice();
    if (!consent) { deviceId = crypto.randomUUID(); expiresAt = Date.now() + journeyTtl(); consent = true; qa = qaRequested(); writeChoice(); scheduleExpiry(); }
  }
  return {available: enabled && studioContext(), consent, blocked, consentRequired: collectionMode === 'opt_in'};
}
function notifyState() {
  const state = getAmplitudeState();
  for (const listener of stateListeners) try { listener(state); } catch { /* Optional UI is fail-safe. */ }
}
export function onAmplitudeStateChange(listener) {
  stateListeners.add(listener);
  if (!storageListening && typeof window.addEventListener === 'function') {
    storageListening = true;
    window.addEventListener('storage', event => {
      if (event.key !== storageKey() && event.key !== null) return;
      const value = readChoice();
      if (!value || (consent && value.id !== deviceId)) discardConsent(false);
      // Another tab may withdraw, but cannot silently grant this tab a new choice.
      else if (consent) { qa ||= value.qa; expiresAt = Math.min(expiresAt, value.expiresAt); scheduleExpiry(); }
      notifyState();
    });
  }
  notifyState();
  return () => stateListeners.delete(listener);
}
export function setAmplitudeContextProvider(provider) { contextProvider = typeof provider === 'function' ? provider : () => ({}); }
export function getAmplitudeCheckoutSnapshot() {
  try {
    const state = getAmplitudeState();
    if (!serverPurchaseAvailable || !state.available || !state.consent || state.blocked) return undefined;
    return {deviceId, expiresAt, qa: qa || qaRequested(), consent: collectionMode === 'opt_in', collectionMode,
      context: cleanAmplitudeEvent('begin_checkout', contextProvider())?.properties || {}};
  } catch { return undefined; } // Optional measurement can never prevent an order.
}
export function refreshAmplitudePrivacy() { notifyState(); }
export function setAmplitudeConsent(accepted) {
  try {
    // Apply expiry, cross-tab withdrawal and sticky QA before updating a choice.
    getAmplitudeState();
    if (accepted === true && enabled && studioContext() && !privacyBlocked()) {
      if (!consent) restoreChoice();
      if (!consent) { deviceId = crypto.randomUUID(); expiresAt = Date.now() + journeyTtl(); lastStep = ''; }
      consent = true; qa ||= qaRequested(); writeChoice(); scheduleExpiry();
    } else {
      revokeServerJourney();
      discardConsent();
    }
    notifyState();
  } catch { discardConsent(); }
}
export function configureAmplitudeAnalytics(config = {}) {
  const firstConfiguration = !configured;
  configured = true; enabled = config.available === true;
  const nextMode = ['automatic', 'opt_in', 'unavailable'].includes(config.collectionMode) ? config.collectionMode : 'opt_in';
  if (collectionMode !== nextMode) discardConsent();
  collectionMode = nextMode;
  if (collectionMode === 'unavailable') enabled = false;
  // An automatic identifier must never masquerade as a later explicit choice.
  serverPurchaseAvailable = config.purchaseAvailable === true;
  if (!enabled || privacyBlocked() || !studioContext()) discardConsent();
  else if (firstConfiguration) restoreChoice();
  notifyState();
}
export function captureAmplitudeEvent(event, properties = {}) {
  let controller;
  try {
    const state = getAmplitudeState();
    if (!state.available || !state.consent || state.blocked) { notifyState(); return; }
    if (!qa && qaRequested()) { qa = true; writeChoice(); }
    const clean = cleanAmplitudeEvent(event, {...contextProvider(), ...properties, test_marker: qa ? 'qa_release_validation' : undefined,
      viewport: matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop'});
    if (!clean) return;
    if (event === 'builder_step_viewed') { if (lastStep === clean.properties.step) return; lastStep = clean.properties.step; }
    const journeyId = deviceId;
    const body = JSON.stringify({...clean, deviceId, insertId: crypto.randomUUID(),
      consent: collectionMode === 'opt_in', collectionMode, occurredAt: Date.now()});
    controller = new AbortController(); pendingRequests.add(controller);
    const options = {method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: {'content-type': 'application/json'}, body, keepalive: true,
      signal: controller.signal};
    async function send(attempt = 0) {
      const current = getAmplitudeState();
      if (controller.signal.aborted || !current.consent || current.blocked || !current.available || deviceId !== journeyId) return;
      let retry = false;
      try {
        const response = await fetch('/api/analytics/amplitude', {...options,
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])});
        retry = response.status === 429 || response.status >= 500;
      } catch { retry = !controller.signal.aborted; }
      if (retry && attempt < 2 && typeof window.setTimeout === 'function') {
        await new Promise(resolve => {
          const timer = window.setTimeout(resolve, (attempt + 1) * 1000);
          controller.signal.addEventListener('abort', () => { window.clearTimeout(timer); resolve(); }, {once: true});
        });
        return send(attempt + 1);
      }
    }
    void send().catch(() => {}).finally(() => pendingRequests.delete(controller));
  } catch { if (controller) pendingRequests.delete(controller); /* Never interrupt the builder. */ }
}
