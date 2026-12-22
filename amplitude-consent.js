import { onAmplitudeStateChange, refreshAmplitudePrivacy, setAmplitudeConsent } from './amplitude-analytics.js';

export function setupAmplitudeConsent() {
  const panels = ['amplitude', 'landingAmplitude'].map(prefix => {
    const get = suffix => document.getElementById(prefix + suffix);
    return {root: get('Choice'), prompt: get('Prompt'), summary: get('Summary'), status: get('Status'),
      allow: get('Allow'), decline: get('Decline'), settings: get('Settings'), withdraw: get('Withdraw')};
  }).filter(panel => panel.root);
  if (!panels.length) return;
  let showPrompt = true, state = {available: false, consent: false, blocked: false};
  function placePanels() {
    for (const panel of panels) {
      const collapsed = panel.prompt.hidden;
      const editor = collapsed && document.body.classList.contains('studio-open')
        ? document.querySelector?.('.studio-tab-content-container') : null;
      const parent = editor || document.body;
      if (panel.root.parentElement !== parent) parent.append?.(panel.root);
    }
  }
  function render(next = state) {
    state = next;
    for (const panel of panels) {
      panel.root.hidden = !state.available || state.consentRequired === false; panel.allow.disabled = state.blocked;
      panel.root.classList.toggle('is-collapsed', !showPrompt || state.consent);
      panel.prompt.hidden = !showPrompt || state.consent;
      panel.summary.hidden = showPrompt && !state.consent;
      panel.withdraw.hidden = !state.consent; panel.settings.hidden = state.consent;
      panel.status.textContent = state.blocked ? 'Amplitude analytics stays off because of your browser privacy preference.'
        : state.consent ? 'Amplitude analytics is on for this browser journey, up to 30 minutes.' : 'Amplitude analytics is off.';
    }
    placePanels();
  }
  onAmplitudeStateChange(render);
  for (const panel of panels) {
    panel.allow.addEventListener('click', () => {
      showPrompt = false; setAmplitudeConsent(true);
      (state.consent ? panel.withdraw : panel.settings).focus();
    });
    panel.decline.addEventListener('click', () => { showPrompt = false; setAmplitudeConsent(false); panel.settings.focus(); });
    panel.settings.addEventListener('click', () => { showPrompt = true; refreshAmplitudePrivacy(); (state.blocked ? panel.decline : panel.allow).focus(); });
    panel.withdraw.addEventListener('click', () => { showPrompt = false; setAmplitudeConsent(false); panel.settings.focus(); });
    panel.root.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || panel.prompt.hidden) return;
      event.preventDefault(); event.stopPropagation();
      showPrompt = false; setAmplitudeConsent(false); panel.settings.focus();
    });
  }
  window.addEventListener('focus', refreshAmplitudePrivacy);
  document.addEventListener('visibilitychange', refreshAmplitudePrivacy);
  if (typeof MutationObserver === 'function') {
    new MutationObserver(placePanels).observe(document.body, {attributes: true, attributeFilter: ['class']});
  }
}
