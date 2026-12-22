import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('wording section summary toggles reliably (no stopPropagation wrapper around the chevron)', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const section03Match = html.match(/<details[^>]*id="sectionEditorInvocation"[\s\S]*?<summary[^>]*>([\s\S]*?)<\/summary>/);
  assert.ok(section03Match, 'Wording section summary found');
  const summaryContent = section03Match[1];
  assert.ok(summaryContent.includes('tray-chevron'), 'tray-chevron must be present in summary');
  const trayActionsMatch = summaryContent.match(/<div class="tray-actions"[^>]*>([\s\S]*?)<\/div>/);
  if (trayActionsMatch) assert.ok(!trayActionsMatch[1].includes('tray-chevron'), 'tray-chevron must NOT be inside tray-actions (which stops propagation)');
  // The show/hide switch lives inside the section body, not the summary row.
  assert.ok(!summaryContent.includes('toggleSectionInvocation'));
  assert.ok(html.includes('id="toggleSectionInvocation"'));
});

test('collectCurrentSections does not mirror quote to dressCode', () => {
  const js = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  const collectMatch = js.match(/function collectCurrentSections\(\)\s*\{([\s\S]*?)\}/);
  assert.ok(collectMatch, 'collectCurrentSections found');
  assert.ok(!collectMatch[1].includes("dressCode: document.getElementById('toggleSectionQuote')"), 'dressCode must not check toggleSectionQuote');
});

test('applySectionVisibility does not disable parent atelier-tray when toggling subcards', () => {
  const js = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("targetContainer = toggleInput.closest('.atelier-subcard')"), 'applySectionVisibility must target subcard for sub-elements');
});

test('worker sanitiseConfig preserves sections, valetGate, and dietaryNotes', () => {
  const workerJs = readFileSync(new URL('../worker/index.js', import.meta.url), 'utf8');
  assert.ok(workerJs.includes('sections: input.sections && typeof input.sections'), 'worker must preserve sections');
  assert.ok(workerJs.includes('valetGate: text(input.event?.valetGate'), 'worker must preserve valetGate');
  assert.ok(workerJs.includes('dietaryNotes: text(input.event?.dietaryNotes'), 'worker must preserve dietaryNotes');
});

test('main.js connects valetGate and dietaryNotes, and honors connector on cover', () => {
  const js = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.ok(js.includes("valetGate: document.getElementById('inputValetGate')?.value"), 'getClientConfigObject must collect valetGate');
  assert.ok(js.includes("dietaryNotes: document.getElementById('inputDietaryNotes')?.value"), 'getClientConfigObject must collect dietaryNotes');
  assert.ok(js.includes("inputValetGate: config.event?.valetGate"), 'applyInvitationConfig must restore valetGate');
  assert.ok(js.includes("inputDietaryNotes: config.event?.dietaryNotes"), 'applyInvitationConfig must restore dietaryNotes');
  assert.ok(js.includes("coverNames.textContent = `${groomVal} ${connectorVal} ${valueOf('inputBride')}`"), 'coverNames must use connectorVal');
});
