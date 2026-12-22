import { validEventDate } from './invitation-import.js';

export const essentialRules = [
  ['inputGroom', 'names', 'Add your name.', value => Boolean(value.trim())],
  ['inputBride', 'names', 'Add your partner’s name.', value => Boolean(value.trim())],
  ['smartDatePicker', 'date', 'Choose your event date, including the year.', validEventDate],
  ['smartTimePicker', 'time', 'Choose your event start time.', value => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)],
  ['inputVenue', 'venue', 'Add your venue name.', value => Boolean(value.trim())],
  ['inputLocation', 'address', 'Add your venue address.', value => Boolean(value.trim())]
];

// Only these block payment. Time, venue and address are still asked for, but
// customers can publish first and add them later (editing is included).
export const PUBLISH_REQUIRED_KEYS = Object.freeze(['names', 'date']);
export const isPublishRequired = key => PUBLISH_REQUIRED_KEYS.includes(key);

export function getEssentialErrors(values) {
  return essentialRules.filter(([id, , , valid]) => !valid(values[id] || ''));
}

// Errors that stop checkout: missing required details, or optional details
// that were entered but are invalid (for example an impossible time).
export function getPublishErrors(values) {
  return essentialRules.filter(([id, key, , valid]) => {
    const value = String(values[id] || '');
    if (isPublishRequired(key)) return !valid(value);
    return Boolean(value.trim()) && !valid(value);
  });
}

const ESSENTIAL_LABELS = { names: 'your names', date: 'event date', time: 'start time', venue: 'venue', address: 'venue address' };

// Encouraging progress copy: count what is done and name the next thing,
// rather than warning about payment before anything has been entered.
export function essentialsProgressText(errors) {
  const total = essentialRules.length;
  if (!errors.length) return `All ${total} essentials added. Review & publish when you’re happy.`;
  const missingRequired = errors.find(([, key]) => isPublishRequired(key));
  if (!missingRequired) {
    const optional = [...new Set(errors.map(([, key]) => ESSENTIAL_LABELS[key]))].join(', ');
    return `Ready to publish. Add ${optional} now or anytime later.`;
  }
  return `${total - errors.length} of ${total} essentials added · Next: ${ESSENTIAL_LABELS[missingRequired[1]]}`;
}

export function isPastEventDate(value, today = new Date()) {
  if (!validEventDate(value)) return false;
  const localToday = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return value < localToday;
}

export function setupBuilderUI({ activateEditor, getMusicLabel, onViewChange = () => {} }) {
  const root = document.getElementById('studioDashboard');
  const scroller = root.querySelector('.studio-tab-content-container');
  const status = document.getElementById('essentialsStatus');
  const scrollPositions = new Map();
  let currentView = 'details';
  let validationStarted = false;
  const fields = essentialRules.map(([id]) => document.getElementById(id));
  const values = () => Object.fromEntries(fields.map(field => [field.id, field.value]));

  for (const field of fields) {
    const error = document.createElement('span');
    error.id = `${field.id}Error`;
    error.className = 'builder-field-error';
    error.hidden = true;
    field.after(error);
    field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), error.id].filter(Boolean).join(' '));
    const rule = essentialRules.find(([id]) => id === field.id);
    if (rule && isPublishRequired(rule[1])) field.setAttribute('aria-required', 'true');
  }
  const dateField = document.getElementById('smartDatePicker');
  const dateWarning = document.createElement('span');
  dateWarning.id = 'eventDateWarning';
  dateWarning.className = 'builder-date-warning';
  dateWarning.hidden = true;
  dateWarning.textContent = 'This date is in the past. Please check the year.';
  dateField.parentElement.append(dateWarning);
  dateField.setAttribute('aria-describedby', `${dateField.getAttribute('aria-describedby')} ${dateWarning.id}`);

  function renderErrors() {
    const errors = getPublishErrors(values());
    for (const field of fields) {
      const error = errors.find(([id]) => id === field.id);
      const message = document.getElementById(`${field.id}Error`);
      message.textContent = error?.[2] || '';
      message.hidden = !error;
      field.setAttribute('aria-invalid', String(Boolean(error)));
    }
    status.textContent = errors.length ? `Complete ${errors.length} ${errors.length === 1 ? 'detail' : 'details'} below to continue to payment.` : '';
    status.dataset.state = 'error';
    return errors;
  }

  function refresh() {
    dateWarning.hidden = !isPastEventDate(dateField.value);
    document.getElementById('venueSummary').textContent = document.getElementById('inputVenue').value.trim() || 'Add your venue';
    root.querySelectorAll('.theme-swatch-btn').forEach(button => {
      button.setAttribute('aria-pressed', String(button.classList.contains('active')));
    });
    const door = root.querySelector('.door-option-card.active .door-title');
    document.querySelector('#tabDoors > summary span').textContent = door?.textContent || 'Choose an opening';
    document.querySelector('#tabMusic > summary span').textContent = getMusicLabel();
    if (validationStarted) renderErrors();
    else {
      status.textContent = essentialsProgressText(getEssentialErrors(values()));
      status.dataset.state = 'progress';
    }
  }

  function select(view, { focus = false, reset = false } = {}) {
    if (!['details', 'design', 'extras', 'support'].includes(view)) return;
    scrollPositions.set(currentView, scroller.scrollTop);
    currentView = view;
    root.querySelectorAll('[data-builder-panel]').forEach(panel => { panel.hidden = panel.dataset.builderPanel !== view; });
    root.querySelectorAll('[data-builder-view]').forEach(button => {
      if (button.dataset.builderView === view) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    const heading = document.getElementById('editorViewHeading');
    heading.textContent = { details: '', design: 'Make it yours', extras: 'Extras', support: 'Save & help' }[view];
    heading.hidden = view === 'details';
    document.getElementById('builderHelpBtn').setAttribute('aria-expanded', String(view === 'support'));
    scroller.scrollTop = reset ? 0 : scrollPositions.get(view) || 0;
    refresh();
    if (focus && !heading.hidden) heading.focus({ preventScroll: true });
    onViewChange();
  }

  root.querySelectorAll('[data-builder-view]').forEach(button => button.addEventListener('click', () => {
    activateEditor();
    select(button.dataset.builderView);
  }));
  document.getElementById('builderHelpBtn').addEventListener('click', () => {
    activateEditor();
    select('support', { focus: true });
  });
  root.addEventListener('input', refresh);
  root.addEventListener('change', refresh);
  root.addEventListener('click', event => {
    if (event.target.closest('.theme-swatch-btn, .door-option-card')) refresh();
  });
  const card = root.querySelector('.studio-dashboard-card');
  function fitVisibleViewport() {
    const viewport = window.visualViewport;
    // Keyboard resizing should not interfere with pinch zoom.
    if (!viewport || viewport.scale !== 1) return;
    card.style.setProperty('--builder-viewport-height', `${viewport.height}px`);
    card.style.setProperty('--builder-viewport-top', `${viewport.offsetTop}px`);
  }
  window.visualViewport?.addEventListener('resize', fitVisibleViewport);
  window.visualViewport?.addEventListener('scroll', fitVisibleViewport);
  fitVisibleViewport();
  select('details');

  return {
    select,
    refresh,
    validate() {
      validationStarted = true;
      const errors = renderErrors();
      if (errors.length) {
        activateEditor();
        select('details');
        const field = document.getElementById(errors[0][0]);
        for (let parent = field.parentElement; parent; parent = parent.parentElement) {
          if (parent.tagName === 'DETAILS') parent.open = true;
        }
        field.scrollIntoView({ block: 'center' });
        field.focus({ preventScroll: true });
      }
      return errors;
    }
  };
}
