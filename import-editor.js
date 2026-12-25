import { animateReading, illuminateFields } from './reading-motion.js';
import { IMPORT_FIELDS, cleanImportResult, importTasks } from './invitation-import.js';
import { captureProductLog, getAnalyticsContext } from './product-analytics.js';

export function setupInvitationImport({ track, getItinerary, setItinerary, syncPhone, onChange, hasPhoto, openDetail, showPanel }) {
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
  let locationChanged = false;
  const source = () => byId('importImage').files[0] ? (byId('importText').value.trim() ? 'both' : 'image') : 'text';

  async function imagePayload(file) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024)
      throw new Error('Choose a JPG, PNG or WebP card up to 12 MB.');
    // Keep small originals crisp. Bound large phone photos before they cross the network.
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(file).catch(() => null);
      if (bitmap) {
        try {
          const edge = Math.max(bitmap.width, bitmap.height);
          if (edge > 1800 || file.size > 2 * 1024 * 1024) {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            for (const target of [1800, 1500, 1200]) {
              const ratio = Math.min(1, target / edge);
              canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
              canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
              ctx.fillStyle = '#fff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
              const data = canvas.toDataURL('image/jpeg', .9).split(',')[1];
              if (data && data.length <= 2796200) return { mimeType:'image/jpeg', data };
            }
          }
        } finally { bitmap.close(); }
      }
    }
    if (file.size > 2 * 1024 * 1024) throw new Error('Crop the card closer or choose an image under 2 MB.');
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('That image could not be read. Try another file.'));
      reader.readAsDataURL(file);
    });
    return { mimeType: file.type, data: dataUrl.split(',')[1] };
  }

  const next = byId('importNext');
  function updateTasks() {
    if (next.hidden) return;
    const values = Object.fromEntries(Object.entries(IMPORT_FIELDS).map(([key, [, id]]) => [key, byId(id).value.trim()]));
    const tasks = importTasks(values, hasPhoto(), locationChanged);
    byId('importTasks').replaceChildren(...tasks.map(([id, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = () => openDetail(id);
      return button;
    }));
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
    updateTasks();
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
      wrapper.dataset.suggestion = key;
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
    compareCurrent(false);
    review.classList.remove('hidden');
    byId('importReviewTitle').focus({preventScroll:true});
    (transcript.hidden ? review : transcript).scrollIntoView({block:'start',behavior:'instant'});
    illuminateFields(rows.querySelectorAll(':scope > .import-review-row > :is(input,ul)'));
    track('autofill_reviewed', { source: source(), field_count: Object.keys(fields).length });
  }

  const transcript = byId('cardTranscript');
  const cardText = byId('cardText');
  const copy = byId('copyCardText');
  const reading = byId('readingCard');
  reading.querySelector('button').onclick = () => reading.close();
  const receipt = byId('importReceipt');
  byId('reviewImportSteps').onclick = () => {
    showPanel('start');
    byId('invitationImport').open = true;
    next.scrollIntoView({block:'center'});
    next.querySelector('button')?.focus({preventScroll:true});
  };
  byId('undoDetails').onclick = () => {
    byId('importUndoBtn').click();
    receipt.querySelector('span').textContent = 'Autofill undone';
  };
  function clearTranscript() {
    transcript.hidden = true;
    transcript.open = false;
    cardText.value = '';
    copy.textContent = 'Copy text';
  }
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(cardText.value);
      copy.textContent = 'Copied ✓';
    } catch {
      cardText.focus();
      cardText.select();
      copy.textContent = 'Text selected · Copy manually';
    }
  };
  const sources = [byId('importText'), byId('importImage'), byId('importConsent'), byId('includeTranscript')];
  for (const input of sources) input.addEventListener('input', () => {
    clearTranscript();
    byId('transcriptOption').hidden = !byId('importImage').files.length;
    review.classList.add('hidden');
    read.disabled = !available || busy;
    status.textContent = '';
  });
  read.addEventListener('click', async () => {
    if (!available || busy) return;
    if (!byId('importConsent').checked) { status.textContent = 'Allow Gemini to read what you send, or enter your details below.'; byId('importConsent').focus(); return; }
    const text = byId('importText').value.trim();
    const file = byId('importImage').files[0];
    if (!text && !file) { status.textContent = 'Paste your details or choose a wedding card first.'; byId('importText').focus(); return; }
    busy = true;
    clearTranscript();
    byId('readingTitle').textContent = file ? 'Reading your invitation' : 'Reading your message';
    reading.showModal();
    read.setAttribute('aria-busy', 'true');
    read.textContent = file ? 'Reading your card…' : 'Reading your message…';

    const motion = animateReading(reading);
    for (const input of sources) input.disabled = true;
    read.disabled = true;
    review.classList.add('hidden');
    status.textContent = 'Reading your details… Your draft stays as it is until you approve.';
    track('autofill_started', { source: source() });
    try {
      const body = { text, processingAccepted: true };
      const analytics = getAnalyticsContext();
      if (analytics) body.analytics = analytics;
      if (file) {
        body.image = await imagePayload(file);
        motion.show(body.image);
        if (byId('includeTranscript').checked) body.includeTranscript = true;
      }
      const response = await fetch('/api/invitation-import', { method: 'POST', signal: AbortSignal.timeout(30000),
        headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Autofill is unavailable. Your draft has not changed.');
      if (result.cardText || Object.keys(result.fields || {}).length) await motion.reveal();
      if (reading.open) reading.close();
      if (body.includeTranscript && result.cardText) {
        cardText.value = result.cardText;
        transcript.hidden = false;
      }
      suggestions = cleanImportResult(result.fields);
      if (!Object.keys(suggestions).length) { transcript.open = !transcript.hidden; status.textContent = 'No clear details found. Try clearer text or an image, or enter them below.'; return; }
      status.textContent = 'Details found. Review the suggestions below; missing details stay blank.';
      captureProductLog('info', 'invitation_autofill_review_ready', { source: source(), suggested_field_count: Object.keys(suggestions).length });
      renderReview(suggestions);
    } catch (error) {
      status.textContent = error.name === 'TimeoutError' ? 'Reading took too long. Try again or enter your details below. Your draft has not changed.' : error.message;
      captureProductLog('warn', 'invitation_autofill_failed', { source: source(), failure_type: error.name === 'TimeoutError' ? 'timeout' : 'request_failed' });
      track('autofill_failed', { source: source() });
    } finally {
      motion.dispose();
      if (reading.open) reading.close();
      read.removeAttribute('aria-busy');
      read.textContent = 'Find my details';
      busy = false;
      for (const input of sources) input.disabled = false;
      // Editing review fields never requires another extraction.
      read.disabled = !available || !review.classList.contains('hidden');
    }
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
    locationChanged = ['venue', 'address'].some(key => clean[key] && byId(IMPORT_FIELDS[key][1]).value.trim() !== clean[key]);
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
        undo.push({ key, before, country, after: input.value, afterCountry: byId('rsvpCountryCode').value });
      }
    }
    onChange();
    byId('importUndoBtn').classList.remove('hidden');
    review.classList.add('hidden');
    status.textContent = 'Selected details added. Check your form and preview before publishing.';
    track('autofill_applied', { source: source(), field_count: Object.keys(clean).length });
    next.hidden = false;
    updateTasks();
    read.disabled = !available;
    byId('importText').value = '';
    byId('importImage').value = '';
    byId('transcriptOption').hidden = true;
    byId('includeTranscript').checked = false;
    receipt.querySelector('span').textContent = undo.length === 1 ? '1 detail added' : undo.length + ' details added';
    receipt.classList.add('has-import');
    const inputs = Object.keys(clean).filter(key => IMPORT_FIELDS[key])
      .map(key => byId(IMPORT_FIELDS[key][1]))
      .filter(input => input.closest('[data-builder-panel="details"]'));
    if (inputs.length) {
      showPanel('details');
      for (const input of inputs) {
        for (let parent = input.parentElement; parent; parent = parent.parentElement) {
          if (parent.tagName === 'DETAILS') parent.open = true;
        }
      }
      byId('reviewImportSteps').focus({preventScroll:true});
      illuminateFields(inputs);
    }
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
        if (input.value === change.after && (change.key !== 'rsvpPhone' || byId('rsvpCountryCode').value === change.afterCountry)) {
          input.value = change.before;
          if (change.key === 'rsvpPhone') byId('rsvpCountryCode').value = change.country;
        }
      }
    }
    onChange();
    undo = null;
    receipt.classList.remove('has-import');
    next.hidden = true;
    byId('importUndoBtn').classList.add('hidden');
    status.textContent = 'Autofill undone. Any manual edits made afterward have been kept.';
    track('autofill_undone');
  });
  byId('manualEntry').onclick = () => document.querySelector('[data-builder-view="details"]').click();
  return { refreshComparison, setAvailable(enabled) {
    available = Boolean(enabled);
    byId('importUnavailable').hidden = available;
    read.disabled = !available || busy || !review.classList.contains('hidden');
    status.textContent = available ? '' : 'Card autofill is not available yet. Enter your details below.';
  } };
}
