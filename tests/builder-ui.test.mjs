import test from 'node:test';
import assert from 'node:assert/strict';
import { getEssentialErrors, getPublishErrors, isPastEventDate } from '../builder-ui.js';

const valid = {
  inputGroom: 'A', inputBride: 'B', smartDatePicker: '2028-02-29',
  smartTimePicker: '00:00', inputVenue: 'Venue', inputLocation: 'Address'
};

test('review reports all missing essentials and clears only corrected fields', () => {
  assert.equal(getEssentialErrors({}).length, 6);
  assert.deepEqual(getEssentialErrors(valid), []);
  assert.deepEqual(getEssentialErrors({ ...valid, inputVenue: ' ', inputLocation: '' }).map(([id]) => id), ['inputVenue', 'inputLocation']);
  assert.deepEqual(getEssentialErrors({ ...valid, inputLocation: '' }).map(([id]) => id), ['inputLocation']);
});

test('review rejects impossible dates and times while accepting midnight', () => {
  assert.equal(getEssentialErrors({ ...valid, smartDatePicker: '2027-02-29' })[0][1], 'date');
  for (const time of ['24:00', '12:60', '9:30', '']) {
    assert.equal(getEssentialErrors({ ...valid, smartTimePicker: time })[0][1], 'time');
  }
  assert.deepEqual(getEssentialErrors(valid), []);
});

test('past-date hint uses the local calendar day and does not block valid historical dates', () => {
  const today = new Date(2026, 9, 1, 0, 15);
  assert.equal(isPastEventDate('1997-10-10', today), true);
  assert.equal(isPastEventDate('2026-10-01', today), false);
  assert.equal(isPastEventDate('2026-10-02', today), false);
  assert.equal(isPastEventDate('', today), false);
  assert.equal(isPastEventDate('2026-02-30', today), false);
  assert.deepEqual(getEssentialErrors({ ...valid, smartDatePicker: '1997-10-10' }), []);
});

test('only names and date block payment; optional details must be valid if entered', () => {
  const minimal = { inputGroom: 'A', inputBride: 'B', smartDatePicker: '2028-02-29' };
  assert.deepEqual(getPublishErrors(minimal), []);
  assert.deepEqual(getPublishErrors({}).map(([, key]) => key), ['names', 'names', 'date']);
  assert.deepEqual(getPublishErrors({ ...minimal, smartTimePicker: '24:00' }).map(([, key]) => key), ['time']);
  assert.deepEqual(getPublishErrors({ ...minimal, inputVenue: '  ' }), []);
});
