import { IMPORT_FIELDS, cleanImportResult } from './invitation-import.js';
import { captureProductLog, getAnalyticsContext } from './product-analytics.js';

export function setupInvitationImport({ track, getItinerary, setItinerary, syncPhone, onChange }) {
  const byId = id => document.getElementById(id);
  const read = byId('importReadBtn');
  const status = byId('importStatus');
  const review = byId('importReview');
  const rows = byId('importReviewFields');
  read.disabled = true;
  status.textContent = 'Card autofill is not available yet. Enter your details below.';
  let available = false;
  let busy = false;
  let suggestions = {};
  let undo = null;
  const source = () => byId('importImage').files[0] ? (byId('importText').value.trim() ? 'both' : 'image') : 'text';

  async function imagePayload(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) throw new Error('Choose a JPG, PNG or WebP card under 2 MB.');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('That image could not be read. Try another file.'));
      reader.readAsDataURL(file);
    });
    return { mimeType: file.type, data: dataUrl.split(',')[1] };
  }

  const compare = byId('compareImport');
  function compareCurrent(show) {
    compare.setAttribute('aria-pressed', String(show));
    compare.textContent = show ? 'Hide current details' : 'Compare with current details';
    for (const line of rows.querySelectorAll('[data-current]')) {
      line.hidden = !show;
      if (!show) continue;
      const key = line.dataset.current;
      const current = key === 'itinerary'
        ? getItinerary().map(event => [event.time, event.title, event.description].filter(Boolean).join(' · ')).join('\n')
        : byId(IMPORT_FIELDS[key][1]).value.trim();
      line.textContent = 'Current · ' + (current || 'Empty');
    }
  }
  compare.addEventListener('click', () => compareCurrent(compare.getAttribute('aria-pressed') !== 'true'));
  function refreshComparison() {
    if (!review.classList.contains('hidden') && compare.getAttribute('aria-pressed') === 'true') compareCurrent(true);
  }

  function renderReview(fields) {
    rows.replaceChildren();
    const unchanged = document.createElement('details');
    const summary = document.createElement('summary');
    unchanged.append(summary);
    for (const [key, value] of Object.entries(fields)) {
      const wrapper = document.createElement('div');
      wrapper.className = 'import-review-row';
      const label = document.createElement('label');
      const choice = document.createElement('input');
      choice.type = 'checkbox';
      choice.dataset.importKey = key;
      choice.checked = key === 'itinerary' ? !getItinerary().length : !byId(IMPORT_FIELDS[key][1]).value.trim();
      const name = document.createElement('span');
      name.textContent = key === 'itinerary' ? 'Other events (replaces your schedule)' : IMPORT_FIELDS[key][0];
      label.append(choice, name);
      const current = document.createElement('div');
      current.dataset.current = key;
      const suggested = document.createElement('strong');
      suggested.textContent = 'Suggested';
      wrapper.append(label, current, suggested);
      if (key === 'itinerary') {
        const list = document.createElement('ul');
        for (const event of value) {
          const item = document.createElement('li');
          item.textContent = [event.time, event.title, event.description].filter(Boolean).join(' · ');
          list.append(item);
        }
        wrapper.append(list);
      } else {
        const input = document.createElement('input');
        input.type = key === 'eventDate' ? 'date' : key === 'eventTime' ? 'time' : 'text';
        input.maxLength = IMPORT_FIELDS[key][2];
        input.value = value;
        input.dataset.importValue = key;
        input.setAttribute('aria-label', `Suggested ${IMPORT_FIELDS[key][0].toLowerCase()}`);
        input.addEventListener('input', () => { choice.checked = true; });
        wrapper.append(input);
      }
      const matches = key === 'itinerary'
        ? JSON.stringify(value) === JSON.stringify(getItinerary())
        : String(value).trim() === byId(IMPORT_FIELDS[key][1]).value.trim();
      (matches ? unchanged : rows).append(wrapper);
    }
    if (unchanged.childElementCount > 1) {
      summary.textContent = (unchanged.childElementCount - 1) + ' matching suggestions';
      rows.append(unchanged);
    }
    compareCurrent(true);
    review.classList.remove('hidden');
    byId('importReviewTitle').focus();
    track('autofill_reviewed', { source: source(), field_count: Object.keys(fields).length });
  }

  read.addEventListener('click', async () => {
    if (!available || busy) return;
    if (!byId('importConsent').checked) { status.textContent = 'Allow Gemini to read what you send, or enter your details below.'; byId('importConsent').focus(); return; }
    const text = byId('importText').value.trim();
    const file = byId('importImage').files[0];
    if (!text && !file) { status.textContent = 'Paste your details or choose a wedding card first.'; byId('importText').focus(); return; }
    busy = true;
    read.disabled = true;
    review.classList.add('hidden');
    status.textContent = 'Reading your details… Your draft stays as it is until you approve.';
    track('autofill_started', { source: source() });
    try {
      const body = { text, processingAccepted: true };
      const analytics = getAnalyticsContext();
      if (analytics) body.analytics = analytics;
      if (file) body.image = await imagePayload(file);
      const response = await fetch('/api/invitation-import', { method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Autofill is unavailable. Your draft has not changed.');
      suggestions = cleanImportResult(result.fields);
      if (!Object.keys(suggestions).length) { status.textContent = 'No clear details found. Try clearer text or an image, or enter them below.'; return; }
      status.textContent = 'Details found. Review the suggestions below; missing details stay blank.';
      captureProductLog('info', 'invitation_autofill_review_ready', { source: source(), suggested_field_count: Object.keys(suggestions).length });
      renderReview(suggestions);
    } catch (error) {
      status.textContent = error.name === 'TimeoutError' ? 'Reading took too long. Try again or enter your details below. Your draft has not changed.' : error.message;
      captureProductLog('warn', 'invitation_autofill_failed', { source: source(), failure_type: error.name === 'TimeoutError' ? 'timeout' : 'request_failed' });
      track('autofill_failed', { source: source() });
    } finally { busy = false; read.disabled = !available; }
  });

  byId('importApplyBtn').addEventListener('click', () => {
    const selected = {};
    rows.querySelectorAll('[data-import-key]:checked').forEach(choice => {
      const key = choice.dataset.importKey;
      selected[key] = key === 'itinerary' ? suggestions.itinerary : rows.querySelector(`[data-import-value="${key}"]`).value;
    });
    const clean = cleanImportResult(selected);
    if (!Object.keys(clean).length) { status.textContent = 'Select at least one valid detail to add.'; return; }
    if (Object.keys(clean).length !== Object.keys(selected).length) { status.textContent = 'Check your selected dates, times, occasion and links. A selected value is invalid.'; return; }
    undo = [];
    for (const [key, value] of Object.entries(clean)) {
      if (key === 'itinerary') {
        const before = getItinerary();
        const included = byId('toggleSectionItinerary').checked;
        setItinerary(value);
        undo.push({ key, before, included, after: getItinerary() });
      } else {
        const input = byId(IMPORT_FIELDS[key][1]);
        const before = input.value;
        const country = byId('rsvpCountryCode').value;
        input.value = value;
        input.setCustomValidity('');
        if (key === 'rsvpPhone' && value.startsWith('+')) syncPhone(value);
        undo.push({ key, before, country, after: input.value });
      }
    }
    onChange();
    byId('importUndoBtn').classList.remove('hidden');
    review.classList.add('hidden');
    status.textContent = 'Selected details added. Check your form and preview before publishing.';
    track('autofill_applied', { source: source(), field_count: Object.keys(clean).length });
    byId('importText').value = '';
    byId('importImage').value = '';
  });
  byId('importUndoBtn').addEventListener('click', () => {
    for (const change of undo || []) {
      if (change.key === 'itinerary') {
        if (JSON.stringify(getItinerary()) === JSON.stringify(change.after)) {
          setItinerary(change.before);
          byId('toggleSectionItinerary').checked = change.included;
        }
      } else {
        const input = byId(IMPORT_FIELDS[change.key][1]);
        if (input.value === change.after) {
          input.value = change.before;
          if (change.key === 'rsvpPhone') byId('rsvpCountryCode').value = change.country;
        }
      }
    }
    onChange();
    undo = null;
    byId('importUndoBtn').classList.add('hidden');
    status.textContent = 'Autofill undone. Any manual edits made afterward have been kept.';
    track('autofill_undone');
  });
  byId('manualEntry').onclick = () => document.querySelector('[data-builder-view="details"]').click();
  return { refreshComparison, setAvailable(enabled) {
    available = Boolean(enabled);
    byId('importUnavailable').hidden = available;
    read.disabled = !available || busy;
    status.textContent = available ? '' : 'Card autofill is not available yet. Enter your details below.';
  } };
}
