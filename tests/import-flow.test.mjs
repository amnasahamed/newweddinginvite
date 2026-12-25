import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IMPORT_FIELDS, cleanImportResult, importTasks } from '../invitation-import.js';
import { validVenuePhoto, PHOTO_CHARS } from '../venue-photo.js';
import { allDayRange } from '../invitation-time.js';
import { validateImportInput } from '../worker/gemini-import.js';

test('the import contract matches the editor and refuses image or publication fields', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const [, id, max] of Object.values(IMPORT_FIELDS)) {
    const tag = html.match(new RegExp('<[^>]+id="' + id + '"[^>]*>'))?.[0];
    assert.ok(tag, id);
    if (tag.includes('maxlength=')) assert.ok(tag.includes('maxlength="' + max + '"'), id);
  }
  assert.deepEqual(cleanImportResult({ openingLine:'Welcome', venuePhoto:'x', publish:true,
    eventTime:'12:34 PM', rsvpPhone:'-------', mapUrl:'https://google.com/search?q=abc' }), {openingLine:'Welcome'});
  assert.deepEqual(validateImportInput({ processingAccepted:true, text:'  Our    wedding  ', venuePhoto:'private', draft:'private' }).parts, [{text:'Our wedding'}]);
});

test('completion checks use the reviewed draft and treat artwork as optional', () => {
  const empty = importTasks({}, false);
  assert.deepEqual(empty.filter(([, label])=>label.includes('Required')).map(([id])=>id), ['inputGroom','inputBride','smartDatePicker']);
  const saved = { groom:'Alex', bride:'Rae', eventDate:'2028-05-19', venue:'Willow Hall', rsvpPhone:'9876543210' };
  assert.deepEqual(importTasks(saved, false).map(([id]) => id), ['smartTimePicker','inputMapUrl','venuePhotoFile','inputRsvpPhone']);
  assert.deepEqual(importTasks({...saved, mapUrl:'https://maps.app.goo.gl/example',eventTime:'10:30'}, true).map(([id])=>id), ['inputRsvpPhone']);
});

test('date-only calendar invitations use the following day as the exclusive end', () => {
  assert.deepEqual(allDayRange('2028-02-29'), ['20280229','20280301']);
  assert.deepEqual(allDayRange('2028-12-31'), ['20281231','20290101']);
  assert.equal(allDayRange('2027-02-29'), null);
});

test('venue uploads reject arbitrary URLs, oversized files and incomplete frames', () => {
  for (const value of ['https://example.com/pic.jpg','data:image/svg+xml;base64,AAAA','data:image/jpeg;base64,/9j/2Q==','x'.repeat(PHOTO_CHARS+1)]) assert.equal(validVenuePhoto(value), '');
});

test('a changed venue prompts review of existing directions and artwork', () => {
  const tasks = importTasks({venue:'New Hall', mapUrl:'https://maps.app.goo.gl/old'}, true, true);
  assert.ok(tasks.some(([id]) => id === 'inputMapUrl'));
  assert.ok(tasks.some(([id]) => id === 'venuePhotoFile'));
});
