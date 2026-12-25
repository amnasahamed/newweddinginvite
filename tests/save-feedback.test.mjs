import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
const saveSource = source.slice(source.indexOf('  async function saveCloudProject('), source.indexOf('  function scheduleCloudSave('));
const statusStart = source.indexOf('  function setBuilderSaveStatus(');
const statusSource = source.slice(statusStart, source.indexOf("  document.getElementById('otpRequestForm')", statusStart));

function setup({ signedIn = false, storageFails = false } = {}) {
  const elements = Object.fromEntries(['builderSaveStatus', 'builderSaveError', 'builderSaveNotice', 'publishSlug'].map(id => [id, { textContent: '', dataset: {}, hidden: true }]));
  const saved = new Map();
  const analytics = [];
  const context = vm.createContext({
    captureAmplitudeEvent: (event, properties) => analytics.push({event, properties}),
    document: { getElementById: id => elements[id] },
    correctingInvitation: null, cloudSaveTimer: null,
    exitGuard: { arm() { this.active = true; }, clear() { this.active = false; } },
    signedInClient: signedIn ? { email: 'test@example.com' } : null,
    currentProjectId: null,
    getClientConfigObject: () => ({ couple: { groom: 'A', bride: 'B' } }),
    setAccountMessage() {},
    localStorage: { setItem(key, value) { if (storageFails) throw new Error('Storage unavailable'); saved.set(key, value); } },
    fetch: async () => { throw new Error('Offline'); }
  });
  vm.runInContext(saveSource + statusSource, context);
  return { context, elements, saved, analytics };
}

test('signed-out save confirms only device storage', async () => {
  const { context, elements, saved } = setup();
  await context.saveCloudProject();
  assert.ok(saved.has('inviteStoryProgress'));
  assert.equal(elements.builderSaveStatus.textContent, 'Saved on this device');
  assert.equal(elements.builderSaveNotice.hidden, true);
});

test('storage failure shows persistent recovery instructions without claiming success', async () => {
  const { context, elements, analytics } = setup({ storageFails: true });
  await assert.rejects(context.saveCloudProject(), /Storage unavailable/);
  assert.equal(context.exitGuard.active, true);
  assert.equal(analytics[0].event, 'builder_save_failed');
  assert.equal(analytics[0].properties.stage, 'local');
  assert.equal(elements.builderSaveStatus.textContent, 'Draft not saved');
  assert.equal(elements.builderSaveNotice.hidden, false);
  assert.match(elements.builderSaveError.textContent, /Keep this page open/);
  context.setBuilderSaveStatus('Saving…');
  assert.equal(elements.builderSaveNotice.hidden, false);
  context.localStorage.setItem = () => {};
  await context.saveCloudProject();
  assert.equal(context.exitGuard.active, false);
});

test('cloud failure preserves local draft and successful retry clears the error', async () => {
  const { context, elements, saved, analytics } = setup({ signedIn: true });
  await assert.rejects(context.saveCloudProject(), /Offline/);
  assert.equal(analytics[0].event, 'builder_save_failed');
  assert.equal(context.exitGuard.active, false);
  assert.equal(analytics[0].properties.stage, 'account_sync');
  assert.ok(saved.has('inviteStoryProgress'));
  assert.equal(elements.builderSaveStatus.textContent, 'Saved on this device only');
  assert.equal(elements.builderSaveNotice.hidden, false);
  context.fetch = async () => ({ ok: true, json: async () => ({ project: { id: 'test-project' } }) });
  await context.saveCloudProject();
  assert.equal(elements.builderSaveStatus.textContent, 'Saved to your account');
  assert.equal(elements.builderSaveNotice.hidden, true);
  assert.equal(elements.builderSaveError.textContent, '');
});
