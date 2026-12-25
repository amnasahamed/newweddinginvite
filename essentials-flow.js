import { essentialRules, isPastEventDate, isPublishRequired } from './builder-ui.js';

// One question at a time, answered on top of the live invitation.
// The sheet never owns data: it writes into the existing editor fields and
// dispatches their events, so autosave, validation and import keep working.
export const ESSENTIAL_STEPS = Object.freeze([
  { key: 'date', field: 'smartDatePicker', type: 'date', section: 'date', title: 'When is the big day?', hint: 'Your guests’ countdown starts from this date.', next: 'Next: start time' },
  { key: 'time', field: 'smartTimePicker', type: 'time', section: 'date', title: 'What time does it start?', hint: 'Guests see this beside your date. Optional.', next: 'Next: venue' },
  { key: 'venue', field: 'inputVenue', type: 'text', section: 'venue', title: 'Where are you celebrating?', hint: 'The venue name, as guests know it. Optional.', placeholder: 'e.g. Grand Palace Hotel', maxLength: 120, next: 'Next: address' },
  { key: 'address', field: 'inputLocation', type: 'text', section: 'venue', title: 'What’s the address?', hint: 'Guests tap your invitation for directions. Optional.', placeholder: 'Street, landmark, city', maxLength: 240, next: 'Finish' }
]);

const PLACEHOLDER_LABELS = { date: 'Add your date & time', time: 'Add your start time', venue: 'Add your venue', address: 'Add the venue address' };
const STEP_ERRORS ={ date: 'Pick a date, including the year.', time: 'Pick a start time.', venue: 'Add the venue name.', address: 'Add the venue address.' };

export function isStepComplete(step, value) {
  const rule = essentialRules.find(([id]) => id === step.field);
  return Boolean(rule && rule[3](String(value || '')));
}

export const isOptionalStep = step => !isPublishRequired(step.key);

// Returns -1 when every step is complete (or skipped for now).
export function firstIncompleteStep(values, skipped = new Set()) {
  return ESSENTIAL_STEPS.findIndex(step => !skipped.has(step.key) && !isStepComplete(step, values[step.field]));
}

// After answering step `current`, move to the next unanswered step (wrapping
// round), so customers never re-confirm answers they have already given.
export function nextStepAfter(values, current, skipped = new Set()) {
  const total = ESSENTIAL_STEPS.length;
  for (let offset = 1; offset <= total; offset++) {
    const candidate = (current + offset) % total;
    const step = ESSENTIAL_STEPS[candidate];
    if (!skipped.has(step.key) && !isStepComplete(step, values[step.field])) return candidate;
  }
  return -1;
}

export function completedStepCount(values) {
  return ESSENTIAL_STEPS.filter(step => isStepComplete(step, values[step.field])).length;
}

export function setupEssentialsFlow({ revealInvitation, onExit, onAction, track }) {
  const sheet = document.getElementById('essentialsSheet');
  if (!sheet) return null;
  const input = document.getElementById('essentialsInput');
  const title = document.getElementById('essentialsTitle');
  const hint = document.getElementById('essentialsHint');
  const error = document.getElementById('essentialsError');
  const warning = document.getElementById('essentialsWarning');
  const cue = document.getElementById('essentialsCue');
  const nextBtn = document.getElementById('essentialsNext');
  const backBtn = document.getElementById('essentialsBack');
  const dots = [...sheet.querySelectorAll('.essentials-dot')];
  const count = document.getElementById('essentialsCount');
  const askView = document.getElementById('essentialsAsk');
  const doneView = document.getElementById('essentialsDone');
  const field = id => document.getElementById(id);
  const values = () => Object.fromEntries(ESSENTIAL_STEPS.map(step => [step.field, field(step.field)?.value || '']));
  let index = 0;
  let isOpen = false;
  // Optional questions skipped in this session are not asked again until reopened on purpose.
  const skipped = new Set();

  function setOffsetForKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport || viewport.scale !== 1) return;
    const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
    sheet.classList.toggle('compact-viewport', viewport.height < 520);
    if (isOpen && viewport.height < 520 && document.activeElement === input) {
      requestAnimationFrame(() => input.scrollIntoView({ block: 'nearest' }));
    }
    sheet.style.setProperty('--visible-height', `${viewport.height}px`);
    sheet.style.setProperty('--essentials-keyboard', `${covered}px`);
  }
  window.visualViewport?.addEventListener('resize', setOffsetForKeyboard);
  window.visualViewport?.addEventListener('scroll', setOffsetForKeyboard);

  function focusSection(sectionKey) {
    document.querySelectorAll('.essentials-focus').forEach(node => node.classList.remove('essentials-focus'));
    const section = document.querySelector(`#contentScrollable [data-section="${sectionKey}"]`);
    if (!section) return;
    section.classList.add('essentials-focus');
    const scroller = document.getElementById('contentScrollable');
    const top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    // Keep the edited section in the visible band above the sheet.
    scroller.scrollTo({ top: Math.max(0, top - 72), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function renderPlaceholders() {
    const editing = document.body.classList.contains('editor-details-preview') && !document.body.classList.contains('client-mode');
    const current = values();
    for (const sectionKey of ['date', 'venue']) {
      const section = document.querySelector(`#contentScrollable [data-section="${sectionKey}"]`);
      if (!section) continue;
      const missing = ESSENTIAL_STEPS.find(step => step.section === sectionKey && !isStepComplete(step, current[step.field]));
      const show = editing && Boolean(missing);
      // Hide the empty card only when its main detail is missing; a venue
      // without an address still shows the venue name.
      section.classList.toggle('essentials-empty', show && ESSENTIAL_STEPS.find(step => step.section === sectionKey) === missing);
      let button = section.querySelector('.essentials-placeholder');
      if (show && !button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'essentials-placeholder';
        button.addEventListener('click', event => {
          event.stopPropagation();
          open({ stepKey: button.dataset.step, source: 'placeholder' });
        });
        section.append(button);
      }
      if (button) {
        button.hidden = !show;
        if (missing) {
          button.dataset.step = missing.key;
          button.textContent = `＋ ${PLACEHOLDER_LABELS[missing.key]}`;
        }
      }
    }
  }

  function renderProgress() {
    const current = values();
    const done = completedStepCount(current);
    dots.forEach((dot, dotIndex) => {
      const step = ESSENTIAL_STEPS[dotIndex];
      dot.classList.toggle('is-done', isStepComplete(step, current[step.field]));
      const active = doneView.hidden && dotIndex === index;
      dot.classList.toggle('is-current', active);
      if (active) dot.setAttribute('aria-current', 'step');
      else dot.removeAttribute('aria-current');
    });
    count.textContent = `${done} of ${ESSENTIAL_STEPS.length}`;
    count.setAttribute('aria-label', `${done} of ${ESSENTIAL_STEPS.length} essentials added`);
  }

  function showStep(nextIndex) {
    index = nextIndex;
    const step = ESSENTIAL_STEPS[index];
    askView.hidden = false;
    doneView.hidden = true;
    title.textContent = step.title;
    hint.textContent = step.hint;
    error.hidden = true;
    error.textContent = '';
    input.type = step.type;
    input.value = field(step.field)?.value || '';
    input.placeholder = step.placeholder || '';
    if (step.maxLength) input.maxLength = step.maxLength; else input.removeAttribute('maxLength');
    input.setAttribute('enterkeyhint', index === ESSENTIAL_STEPS.length - 1 ? 'done' : 'next');
    input.autocomplete = 'off';
    input.dataset.step = step.key;
    updateNextLabel();
    backBtn.hidden = index === 0;
    updateWarning();
    renderProgress();
    focusSection(step.section);
    track('essentials_step_viewed', { field: step.key });
    // Text answers open the keyboard straight away; native date/time pickers open on tap.
    if (step.type === 'text') requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }

  function showDone() {
    askView.hidden = true;
    doneView.hidden = false;
    document.querySelectorAll('.essentials-focus').forEach(node => node.classList.remove('essentials-focus'));
    renderProgress();
    document.getElementById('contentScrollable')?.scrollTo({ top: 0, behavior: 'smooth' });
    requestAnimationFrame(() => document.getElementById('essentialsDoneTitle')?.focus({ preventScroll: true }));
  }

  function updateNextLabel() {
    const step = ESSENTIAL_STEPS[index];
    document.getElementById('skipStep').hidden = !isOptionalStep(step) || Boolean(input.value.trim());
    nextBtn.textContent = step.next;
  }

  function updateWarning() {
    const step = ESSENTIAL_STEPS[index];
    warning.hidden = !(step.key === 'date' && isPastEventDate(input.value));
    // Some phones render an empty date/time box as a blank field; say what to do.
    cue.hidden = step.type === 'text' || Boolean(input.value);
    cue.textContent = step.type === 'date' ? 'Tap the box below to choose a date' : 'Tap the box below to choose a time';
  }

  function writeThrough() {
    const step = ESSENTIAL_STEPS[index];
    const target = field(step.field);
    if (!target || target.value === input.value) return;
    target.value = input.value;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    const section = document.querySelector(`#contentScrollable [data-section="${step.section}"]`);
    if (section) {
      section.classList.remove('essentials-landed');
      void section.offsetWidth;
      section.classList.add('essentials-landed');
    }
    renderPlaceholders();
    renderProgress();
  }

  function advance() {
    const step = ESSENTIAL_STEPS[index];
    writeThrough();
    if (isOptionalStep(step) && !input.value.trim()) {
      skipped.add(step.key);
      track('essentials_step_skipped', { field: step.key });
      const next = nextStepAfter(values(), index, skipped);
      if (next === -1) showDone();
      else showStep(next);
      return;
    }
    skipped.delete(step.key);
    if (!isStepComplete(step, input.value)) {
      error.textContent = STEP_ERRORS[step.key];
      error.hidden = false;
      input.focus({ preventScroll: true });
      return;
    }
    track('essentials_step_completed', { field: step.key });
    const next = nextStepAfter(values(), index, skipped);
    if (next === -1) showDone();
    else showStep(next);
  }

  function open({ stepKey = '', source = 'cta' } = {}) {
    revealInvitation();
    isOpen = true;
    sheet.hidden = false;
    document.body.classList.add('essentials-open');
    setOffsetForKeyboard();
    const requested = ESSENTIAL_STEPS.findIndex(step => step.key === stepKey);
    const next = requested >= 0 ? requested : firstIncompleteStep(values(), skipped);
    track('essentials_flow_opened', { source });
    if (next === -1) showDone();
    else showStep(next);
    renderPlaceholders();
  }

  function hide(action) {
    if (!isOpen) return false;
    if (!askView.hidden) writeThrough();
    isOpen = false;
    sheet.hidden = true;
    document.body.classList.remove('essentials-open');
    document.querySelectorAll('.essentials-focus').forEach(node => node.classList.remove('essentials-focus'));
    track('essentials_flow_exited', { state: action });
    return true;
  }

  function close({ action = 'closed' } = {}) {
    if (hide(action)) onExit(action);
  }

  input.addEventListener('input', () => {
    error.hidden = true;
    updateWarning();
    updateNextLabel();
    // Text writes live so each keystroke lands on the invitation.
    if (input.type === 'text') writeThrough();
  });
  input.addEventListener('change', writeThrough);
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); advance(); }
  });
  document.getElementById('skipStep').addEventListener('click', advance);
  nextBtn.addEventListener('click', advance);
  backBtn.addEventListener('click', () => { writeThrough(); showStep(Math.max(0, index - 1)); });
  dots.forEach((dot, dotIndex) => dot.addEventListener('click', () => { writeThrough(); showStep(dotIndex); }));
  document.getElementById('essentialsClose')?.addEventListener('click', () => close({ action: 'closed' }));
  sheet.addEventListener('keydown', event => { if (event.key === 'Escape') close({ action: 'closed' }); });
  sheet.querySelectorAll('[data-essentials-action]').forEach(button => button.addEventListener('click', () => {
    const action = button.dataset.essentialsAction;
    if (hide(action)) onAction(action);
  }));

  return { open, close, isOpen: () => isOpen, refresh: () => { renderPlaceholders(); if (isOpen) renderProgress(); } };
}
