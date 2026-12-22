import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ESSENTIAL_STEPS, firstIncompleteStep, nextStepAfter, completedStepCount, isStepComplete, isOptionalStep } from '../essentials-flow.js';
import { essentialRules, essentialsProgressText, getEssentialErrors } from '../builder-ui.js';
import { cleanAnalyticsEvent } from '../analytics-events.js';
import { cleanAmplitudeEvent } from '../amplitude-events.js';

const blank = { smartDatePicker: '', smartTimePicker: '', inputVenue: '', inputLocation: '' };
const full = { smartDatePicker: '2027-02-14', smartTimePicker: '18:30', inputVenue: 'Hall', inputLocation: 'Kochi' };

test('steps write into the existing essential fields the editor validates', () => {
  const ruleIds = essentialRules.map(([id]) => id);
  for (const step of ESSENTIAL_STEPS) assert.ok(ruleIds.includes(step.field), step.field);
  // Names are collected before the sheet; every other essential has a step.
  assert.deepEqual(ruleIds.filter(id => !ESSENTIAL_STEPS.some(step => step.field === id)), ['inputGroom', 'inputBride']);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const step of ESSENTIAL_STEPS) assert.match(html, new RegExp(`id="${step.field}"`));
  assert.equal((html.match(/class="essentials-dot"/g) || []).length, ESSENTIAL_STEPS.length);
});

test('flow starts at the first unanswered question and reports progress', () => {
  assert.equal(firstIncompleteStep(blank), 0);
  assert.equal(firstIncompleteStep({ ...full, inputVenue: ' ' }), 2);
  assert.equal(firstIncompleteStep(full), -1);
  assert.equal(completedStepCount(blank), 0);
  assert.equal(completedStepCount({ ...blank, smartDatePicker: '2027-02-14', inputVenue: 'Hall' }), 2);
  assert.equal(isStepComplete(ESSENTIAL_STEPS[0], '2027-02-30'), false);
  assert.equal(isStepComplete(ESSENTIAL_STEPS[1], '24:00'), false);
});

test('answering moves to the next unanswered question, wrapping, then finishes', () => {
  assert.equal(nextStepAfter({ ...blank, smartDatePicker: '2027-02-14' }, 0), 1);
  // Already-answered steps are skipped rather than asked again.
  assert.equal(nextStepAfter({ ...full, inputLocation: '' }, 0), 3);
  // Editing a later step wraps round to an earlier gap.
  assert.equal(nextStepAfter({ ...full, smartTimePicker: '' }, 3), 1);
  assert.equal(nextStepAfter(full, 2), -1);
});

test('editor progress copy is encouraging and names the next detail', () => {
  const names = { inputGroom: 'A', inputBride: 'B' };
  assert.equal(essentialsProgressText(getEssentialErrors(names)), '2 of 6 essentials added · Next: event date');
  assert.equal(essentialsProgressText(getEssentialErrors({ ...names, ...full, inputVenue: '' })), 'Ready to publish. Add venue now or anytime later.');
  assert.match(essentialsProgressText([]), /^All 6 essentials added/);
  assert.doesNotMatch(essentialsProgressText(getEssentialErrors({})), /payment/i);
});

test('new step events pass both analytics allow-lists without free text', () => {
  const event = cleanAnalyticsEvent('essentials_step_completed', { field: 'venue', venue: 'LEAK' });
  assert.deepEqual(event.properties, { journey_version: 'tap_to_edit_v4', field: 'venue' });
  assert.deepEqual(cleanAmplitudeEvent('essentials_step_viewed', { field: 'date', value: 'LEAK' }).properties.field, 'date');
  assert.equal(cleanAmplitudeEvent('essentials_flow_exited', { state: 'LEAK' }).properties.state, undefined);
  assert.equal(cleanAmplitudeEvent('essentials_flow_opened', { source: 'placeholder' }).properties.source, 'placeholder');
});

test('optional steps can be skipped without looping back to them', () => {
  assert.equal(isOptionalStep(ESSENTIAL_STEPS[0]), false);
  assert.deepEqual(ESSENTIAL_STEPS.filter(isOptionalStep).map(step => step.key), ['time', 'venue', 'address']);
  const dated = { ...blank, smartDatePicker: '2027-02-14' };
  assert.equal(nextStepAfter(dated, 1, new Set(['time'])), 2);
  assert.equal(nextStepAfter(dated, 3, new Set(['time', 'venue', 'address'])), -1);
  assert.equal(firstIncompleteStep(dated, new Set(['time', 'venue', 'address'])), -1);
  assert.equal(firstIncompleteStep(blank, new Set(['time', 'venue', 'address'])), 0);
});
