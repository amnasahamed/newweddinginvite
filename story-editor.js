import { eventIcons } from './event-icons.js';
import { guestNotes, guestNoteEnabled, MAX_GUEST_NOTES, NOTE_LENGTH, NOTE_ICONS, TITLE_LENGTH } from './guest-notes.js';
const notePaths = {
  parking: 'M42 24A18 18 0 1 1 6 24A18 18 0 1 1 42 24 M16 14H25C36 14 36 26 25 26H21 M21 14V34 M16 34H26',
  food: 'M7 5V15Q7 20 13 20Q19 20 19 15V5 M13 5V15 M13 20L12 41Q13 44 14 41L13 20 M37 42V5Q28 10 28 26H35L34 42Z',
  accommodation: 'M4 40V9 M44 40V26Q44 19 36 19H23V29 M4 29H44 M4 34H44 M19 21A5 5 0 1 1 9 21A5 5 0 1 1 19 21 M29 4Q29 10 35 10Q29 10 29 16Q29 10 23 10Q29 10 29 4Z',
  travel: 'M5 16L9 13L23 18L35 6C42 0 48 6 42 13L30 25L35 39L32 43L22 31L13 38L14 43L11 45L3 37L5 34L10 35L17 26Z',
  accessibility: 'M24 8A4 4 0 1 1 16 8A4 4 0 1 1 24 8Z M20 13L22 26H34L40 40L44 38 M21 19H32 M14 21A11 11 0 1 0 28 33',
  photography: eventIcons.photos
};

function noteSymbol(root, icon) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = root.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  const path = root.createElementNS(ns, 'path');
  path.setAttribute('d', notePaths[icon]);
  svg.append(path);
  return svg;
}

function setupNoteRow(row, note) {
  const title = row.querySelector('.note-title');
  title.maxLength = TITLE_LENGTH;
  title.value = note?.title || '';
  const picker = row.querySelector('.note-picker');
  row.dataset.icon = note?.icon || '';
  for (const key of NOTE_ICONS) {
    const label = key[0].toUpperCase() + key.slice(1);
    const button = document.createElement('button');
    button.type = 'button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(key === row.dataset.icon));
    button.append(noteSymbol(document, key));
    picker.append(button);
    button.onclick = () => {
      const previous = row.dataset.icon;
      const selected = previous === key ? '' : key;
      row.dataset.icon = selected;
      for (const option of picker.children) option.setAttribute('aria-pressed', String(option === button && !!selected));
      if (selected && (!title.value.trim() || (previous && title.value.toLowerCase() === previous))) title.value = label;
      title.dispatchEvent(new Event('input', { bubbles:true }));
    };
  }
}

let hostedNotes;
export function collectGuestNotes() {
  if (hostedNotes) return hostedNotes;
  return guestNotes({ guestNotes: [...document.querySelectorAll('#guestNotesEditor .note-row')].map(row => ({
    title: row.querySelector('.note-title').value,
    icon: row.dataset.icon,
    text: row.querySelector('textarea').value
  })) });
}

let noteTemplate;
function appendNote(value = '') {
  const row = noteTemplate.cloneNode(true);
  const field = row.querySelector('textarea');
  setupNoteRow(row, value);
  field.value = typeof value === 'string' ? value : value.text;
  field.maxLength = NOTE_LENGTH;
  field.placeholder = 'Add a detail your guests should know';
  document.getElementById('guestNotesEditor').append(row);
  return field;
}

function numberNotes() {
  const rows = document.querySelectorAll('#guestNotesEditor .note-row');
  rows.forEach((row, index) => {
    // The first field is also the legacy import and export binding.
    const field = row.querySelector('textarea');
    field.id = index ? 'guestNote' + (index + 1) : 'inputDietaryNotes';
    row.querySelector('label').htmlFor = field.id;
    const name = 'Note ' + (index + 1);
    row.querySelector('label').textContent = name;
    row.querySelector('.note-title').setAttribute('aria-label', name + ' title (optional)');
    row.querySelector('.note-picker').setAttribute('aria-label', name + ' icon. Select again to remove.');
    row.querySelector('.note-actions').hidden = rows.length === 1;
    for (const button of row.querySelectorAll('[data-note-action]')) {
      const action = button.dataset.noteAction;
      button.disabled = (action === 'up' && !index) || (action === 'down' && index === rows.length - 1);
      button.setAttribute('aria-label', action === 'remove' ? 'Remove ' + name : 'Move ' + name + ' ' + action);
    }
  });
  const add = document.getElementById('addGuestNote');
  add.disabled = rows.length >= MAX_GUEST_NOTES;
  add.textContent = add.disabled ? MAX_GUEST_NOTES + ' notes maximum' : '+ Add another note';
}

export function restoreGuestNotes(event) {
  const notes = guestNotes(event);
  document.getElementById('showGuestNote').checked = guestNoteEnabled(event);
  if (!noteTemplate) {
    hostedNotes = notes;
    return;
  }
  const list = document.getElementById('guestNotesEditor');
  list.replaceChildren();
  (notes.length ? notes : ['']).forEach(appendNote);
  numberNotes();
}

export function setupNotes() {
  const list = document.getElementById('guestNotesEditor');
  noteTemplate = list.firstElementChild.cloneNode(true);
  setupNoteRow(list.firstElementChild);
  numberNotes();
  document.getElementById('addGuestNote').onclick = () => {
    if (list.childElementCount >= MAX_GUEST_NOTES) return;
    const field = appendNote();
    numberNotes();
    field.focus();
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-note-action]');
    if (!button) return;
    const action = button.dataset.noteAction;
    const rows = [...list.children];
    const index = rows.indexOf(button.closest('.note-row'));
    const target = index + (action === 'up' ? -1 : 1);
    if (action === 'remove') rows[index].remove();
    else rows[index].parentNode.insertBefore(rows[index], action === 'up' ? rows[target] : rows[target].nextSibling);
    numberNotes();
    const next = action === 'remove' ? Math.min(index, list.childElementCount - 1) : target;
    const field = list.children[next].querySelector('textarea');
    field.dispatchEvent(new Event('input', { bubbles:true }));
    field.focus();
  });
}

// Use the same blank-section rules for live, hosted and downloaded invitations.
export function syncStoryContent(root) {
  for (const id of ['displayBismillah', 'displayGreeting', 'displayTagline', 'displayQuote', 'displayDressCode']) {
    const field = root.getElementById(id);
    const section = field.closest('[data-section]');
    const text = field.textContent.trim();
    section.classList.toggle('story-empty', !text);
    if (id === 'displayQuote') {
      const signature = root.getElementById('displayQuoteAttribution')?.textContent.trim() || '';
      section.classList.toggle('long-story', text.length > 68 || text.split('\n').length > 3 || signature.length > 48);
    }
  }
  const timeline = root.getElementById('timelineWrapper');
  timeline.closest('[data-section]').classList.toggle('story-empty', !timeline.childElementCount);
}

export function renderGuestNote(root) {
  root.getElementById('displayDressCode').textContent = document.getElementById('inputDressCode').value.trim();
  const list = root.getElementById('displayGuestNotes');
  const notes = collectGuestNotes();
  const show = document.getElementById('showGuestNote').checked;
  const visible = show ? notes : [];
  list.closest('[data-section]').classList.toggle('story-empty', !visible.length);
  const signature = JSON.stringify(visible);
  if (list.renderedNotes !== signature) {
    list.renderedNotes = signature;
    list.replaceChildren(...visible.map(note => {
      const item = root.createElement('li');
      if (typeof note === 'string') {
        item.textContent = note;
        return item;
      }
      const heading = root.createElement(note.title ? 'h4' : 'div');
      heading.className = 'guest-note-title';
      if (note.icon) heading.append(noteSymbol(root, note.icon));
      if (note.title) heading.append(note.title);
      item.append(heading, note.text);
      return item;
    }));
  }
}
