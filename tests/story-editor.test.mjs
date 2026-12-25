import test from 'node:test';
import assert from 'node:assert/strict';
import { syncStoryContent } from '../story-editor.js';
import { guestNoteEnabled, guestNotes, MAX_GUEST_NOTES, NOTE_LENGTH } from '../guest-notes.js';

test('legacy guest notes migrate separately from dress code', () => {
  assert.deepEqual(guestNotes({dressCode:'Formal', dietaryNotes:' Parking at the gate '}), ['Parking at the gate']);
  assert.deepEqual(guestNotes({dressCode:'Formal'}), []);
  assert.deepEqual(guestNotes({guestNotes:[], dietaryNotes:'Removed'}), []);
});

test('keep only nonempty notes in order and respect the editor limits', () => {
  const event = {guestNotes:[' Shuttle ', '', 5, 'Food'], dietaryNotes:'Shuttle'};
  assert.deepEqual(guestNotes(event), ['Shuttle','Food']);
  assert.equal(guestNoteEnabled(event), false);
  assert.equal(guestNoteEnabled({...event, showGuestNote:true}), true);
  const notes = guestNotes({guestNotes:Array(25).fill('a'.repeat(300))});
  assert.equal(notes.length, MAX_GUEST_NOTES);
  assert.equal(notes[0].length, NOTE_LENGTH);
});

test('empty Story sections disappear and return independently of explicit visibility settings', () => {
  const ids = ['displayOpeningLine', 'displayGreeting', 'displayTagline', 'displayQuote', 'displayDressCode', 'timelineWrapper'];
  const fields = new Map(ids.map(id => {
    const classes = new Set(['section-hidden']);
    const classList = { toggle(name, on) { if (on) classes.add(name); else classes.delete(name); } };
    return [id, {classes, textContent:'  ', childElementCount:0, closest:() => ({classList})}];
  }));
  const root = {getElementById:id => fields.get(id)};
  syncStoryContent(root);
  for (const field of fields.values()) {
    assert.ok(field.classes.has('story-empty'));
    field.textContent = 'A memory';
  }
  syncStoryContent(root);
  assert.ok(fields.get('timelineWrapper').classes.has('story-empty'));
  fields.get('timelineWrapper').childElementCount = 1;
  syncStoryContent(root);
  for (const field of fields.values()) assert.deepEqual([...field.classes], ['section-hidden']);
});

test('new guest notes start visible without exposing saved hidden or legacy notes', () => {
  assert.equal(guestNoteEnabled(), true);
  assert.equal(guestNoteEnabled({ dietaryNotes: '', showGuestNote: false }), true);
  for (const showGuestNote of [false, undefined, 'true', true]) {
    assert.equal(guestNoteEnabled({dietaryNotes: 'Parking', showGuestNote}), showGuestNote === true);
  }
});

test('guest note titles and approved icons survive repeated saves alongside plain notes', () => {
  const notes = guestNotes({guestNotes:[
    {title:' Hotel ', icon:'accommodation', text:' Check in at noon '},
    {icon:'food',text:'Lunch'},
    {icon:'unknown',text:'Plain'},
    {title:'x'.repeat(100),text:''},
    {icon:'travel',text:'  '}
  ]});
  assert.deepEqual(notes, [
    {title:'Hotel',icon:'accommodation',text:'Check in at noon'},
    {title:'',icon:'food',text:'Lunch'}, 'Plain',
    {title:'x'.repeat(60),icon:'',text:''}
  ]);
  assert.deepEqual(guestNotes({guestNotes:notes}),notes);
});
