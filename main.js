import { createClientShareImage } from './client-share.js';
import { accentEdit, changeCover } from './studio-motion.js';
import { setupCollectionMotion } from './collection-motion.js';
import { setupVenuePhoto } from './venue-photo.js';
import { setupLookEditor } from './look-editor.js';
import { setupEventIcons, setupStoryEditor, renderGuestNote, syncStoryContent, collectGuestNotes, restoreGuestNotes } from './story-editor.js';
import { setupEventOrder, setupExitGuard, setupRecentDesigns, setupScrubber } from './studio-tools.js';
import { copyInvitationLink, emphasize, scrollBehavior, setupIconPress, updateTotal } from './interaction-feedback.js';
import { letteringStart, followInvitation } from './motion.js';
import { watchScroll } from './compositions.js';
import { matchOpening, printFoil, galleryInterior, editions, arrangeSuite, illustrateTime, replyUrl } from './stationery.js';
import { VELLUM_LAYOUTS, NEW_INVITE_LAYOUT, savedLayout, savedReplyStyle, heartScratch } from './invitation-layout.js';
import { extraOpenings } from './extra-openings.js';
import { setupAmplitudeConsent } from './amplitude-consent.js';
import { configureAmplitudeAnalytics, captureAmplitudeEvent, getAmplitudeState, onAmplitudeStateChange, setAmplitudeContextProvider, getAmplitudeCheckoutSnapshot } from './amplitude-analytics.js';
import { WEDDING_TRACKS, findWeddingTrack } from './music-catalog.js';
import { allDayRange, normalizeInvitationTime } from './invitation-time.js';
import { resolveDesignEntry } from './design-entry.js';
import { setupInvitationImport } from './import-editor.js';
import { setupBuilderUI } from './builder-ui.js';
import { setupEssentialsFlow } from './essentials-flow.js';
import { captureProductEvent, configureProductAnalytics, setAnalyticsDetailsProvider } from './product-analytics.js';
import { PUBLISHING_TERMS_VERSION, extensionPrice, hostingAdvice, invitationQuote } from './invitation-policy.js';
import { mountGoogleSignIn, postGoogleCredential } from './google-signin.js';

// Google sign-in for the account card: shown only when the Worker has a Google client ID.
const accountGoogle = { ready: false, mounting: null };

const OCCASION_LABELS = Object.freeze({
  wedding: 'Wedding', engagement: 'Engagement',
  reception: 'Reception', anniversary: 'Anniversary', other: 'Celebration'
});

function inferOccasion(config = {}) {
  const explicitType = String(config.event?.occasionType || '').toLowerCase();
  if (OCCASION_LABELS[explicitType]) {
    const custom = explicitType === 'other' ? String(config.event?.occasionLabel || '').trim().slice(0, 40) : '';
    return { type: explicitType, label: custom || OCCASION_LABELS[explicitType] };
  }
  const legacyText = `${config.invitationTagline || ''} ${config.greetingSubtitle || ''} ${config.event?.itineraryTitle || ''}`.toLowerCase();
  const legacyTypes = ['engagement', 'reception', 'anniversary'];
  const inferredType = legacyTypes.find((type) => legacyText.includes(type)) || 'wedding';
  return { type: inferredType, label: OCCASION_LABELS[inferredType] };
}
/* ==========================================================================
   PREMIUM CINEMATIC DIGITAL WEDDING INVITATION - LOGIC & ANIMATION ENGINE
   v2.0.0 — YouTube Player Dashboard & Music Controls
   ========================================================================== */

const META_PIXEL_ID = '877558961848422';
let metaMatchedEmailHash = '';
let designAttribution = {};

// Personal invitation details are added inside the PostHog sender only; GA4 receives action parameters.
function trackAnalyticsEvent(eventName, parameters = {}) {
  // Amplitude never receives the PostHog details provider or design attribution object.
  if (!['builder_step_viewed', 'design_gallery_viewed', 'design_changed'].includes(eventName)) {
    captureAmplitudeEvent(eventName === 'music_upload_failed' ? 'music_prepare_failed' : eventName, parameters);
  }
  if (['diy.invitestory.in', 'localhost', '127.0.0.1'].includes(window.location.hostname) && !window.__INVITESTORY_INVITATION__) captureProductEvent(eventName, { ...designAttribution, ...parameters });
  if (window.location.hostname !== 'diy.invitestory.in' || typeof window.gtag !== 'function') return;
  const requestedDemo = new URLSearchParams(window.location.search).get('demo');
  const demoVariant = ['classic', 'romantic', 'formal', 'modern'].includes(requestedDemo) ? requestedDemo : 'modern';
  window.gtag('event', eventName, { demo_variant: demoVariant, journey_version: 'tap_to_edit_v4', ...designAttribution, ...parameters });
}

function recordAmplitudeStep() {
  // Navigation may activate Details before selecting Design/Extras in the same task.
  queueMicrotask(() => {
    if (document.getElementById('studioDashboard')?.classList.contains('hidden')) return;
    const step = document.getElementById('tabPublish')?.classList.contains('active') ? 'publish'
      : document.querySelector('[data-builder-view][aria-current="page"]')?.dataset.builderView
        || (document.getElementById('builderHelpBtn')?.getAttribute('aria-expanded') === 'true' ? 'support' : 'details');
    captureAmplitudeEvent('builder_step_viewed', { step });
  });
}

function trackMetaEvent(eventName, parameters = {}, eventId = '') {
  if (window.location.hostname !== 'diy.invitestory.in' || typeof window.fbq !== 'function') return;
  if (eventId) window.fbq('track', eventName, parameters, { eventID: eventId });
  else window.fbq('track', eventName, parameters);
}

function trackMetaCustomEvent(eventName, parameters = {}) {
  if (window.location.hostname !== 'diy.invitestory.in' || typeof window.fbq !== 'function') return;
  window.fbq('trackCustom', eventName, parameters);
}

async function enableMetaEmailMatching(email) {
  if (window.location.hostname !== 'diy.invitestory.in' || typeof window.fbq !== 'function') return false;
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(normalizedEmail) || !window.crypto?.subtle) return false;
  const bytes = new TextEncoder().encode(normalizedEmail);
  const digest = await window.crypto.subtle.digest('SHA-256', bytes);
  const emailHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  if (emailHash === metaMatchedEmailHash) return true;
  // Meta supports refreshing an initialized Pixel with consented advanced-matching data.
  // Only the SHA-256 email hash is supplied; no raw email or invitation data is sent.
  window.fbq('init', META_PIXEL_ID, { em: emailHash });
  metaMatchedEmailHash = emailHash;
  return true;
}

// --- Custom Audio Engine ---
let audioCtx = null;
let localAudioElement = null;
let isAudioMuted = false;
let currentVolume = 80;
let isAudioPlaying = false;
let selectedAudioFile = null;
let selectedTrackId = null;
let retainedCustomAudio = false;
let localAudioObjectUrl = null;

const MAX_CUSTOM_AUDIO_SECONDS = 30;
const CUSTOM_AUDIO_SAMPLE_RATE = 32000;
const MAX_SOURCE_AUDIO_BYTES = 50 * 1024 * 1024;

function encodeMonoPcmWav(audioBuffer) {
  const samples = audioBuffer.getChannelData(0);
  const headerBytes = 44;
  const output = new ArrayBuffer(headerBytes + samples.length * 2);
  const view = new DataView(output);
  const writeText = (offset, value) => {
    for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
  };

  writeText(0, 'RIFF');
  view.setUint32(4, output.byteLength - 8, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, audioBuffer.sampleRate, true);
  view.setUint32(28, audioBuffer.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = headerBytes;
  for (const sample of samples) {
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }
  return new Blob([output], { type: 'audio/wav' });
}

async function trimAudioForUpload(file) {
  if (file.size > MAX_SOURCE_AUDIO_BYTES) throw new Error('Choose an audio file under 50 MB.');
  const context = getAudioContext();
  if (!context) throw new Error('Audio processing is not supported in this browser.');

  let decoded;
  try {
    decoded = await context.decodeAudioData(await file.arrayBuffer());
  } catch (error) {
    throw new Error('This audio format could not be read. Try MP3, WAV, M4A, AAC, or OGG.');
  }

  const duration = Math.min(decoded.duration, MAX_CUSTOM_AUDIO_SECONDS);
  const frameCount = Math.max(1, Math.ceil(duration * CUSTOM_AUDIO_SAMPLE_RATE));
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineContext) throw new Error('Audio trimming is not supported in this browser.');

  const offline = new OfflineContext(1, frameCount, CUSTOM_AUDIO_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0, 0, duration);
  const rendered = await offline.startRendering();
  const wav = encodeMonoPcmWav(rendered);
  const baseName = file.name.replace(/\.[^.]+$/, '') || 'wedding-music';
  return new File([wav], `${baseName}-first-30-seconds.wav`, { type: 'audio/wav' });
}

function getAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) {
      audioCtx = new AudioContextClass();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
  return audioCtx;
}

function playLocalAudioFile(fileOrUrl, title, { autoplay = true } = {}) {
  try {
    if (!localAudioElement) {
      localAudioElement = new Audio();
      setupScrubber(localAudioElement);
      localAudioElement.loop = true;
      localAudioElement.preload = 'auto';
      localAudioElement.setAttribute('playsinline', '');
      localAudioElement.setAttribute('webkit-playsinline', '');
    }

    if (localAudioObjectUrl) {
      URL.revokeObjectURL(localAudioObjectUrl);
      localAudioObjectUrl = null;
    }

    if (typeof fileOrUrl === 'string') {
      localAudioElement.src = fileOrUrl;
    } else if (fileOrUrl instanceof File || fileOrUrl instanceof Blob) {
      localAudioObjectUrl = URL.createObjectURL(fileOrUrl);
      localAudioElement.src = localAudioObjectUrl;
    }
    localAudioElement.load();

    localAudioElement.volume = isAudioMuted ? 0 : (currentVolume / 100);
    localAudioElement.muted = isAudioMuted;

    const titleEl = document.getElementById('nowPlayingTitle');
    if (titleEl) titleEl.textContent = typeof fileOrUrl === 'string'
      ? (title || 'Wedding soundtrack')
      : (title || 'Custom music');

    if (!autoplay) {
      isAudioPlaying = false;
      updateMusicUIState(0);
      return;
    }

    isAudioPlaying = false;
    updateMusicUIState(0);
    localAudioElement.play().then(() => {
      isAudioPlaying = true;
      console.log('[Audio] Playing local file:', title);
      updateMusicUIState(1);
      if (titleEl) titleEl.textContent = typeof fileOrUrl === 'string'
        ? (title || 'Wedding soundtrack')
        : (title || 'Custom music');
    }).catch(e => {
      isAudioPlaying = false;
      updateMusicUIState(0);
      console.warn('[Audio] Local play error:', e);
    });

    localAudioElement.onended = () => {
      localAudioElement.currentTime = 0;
      localAudioElement.play();
    };
  } catch (e) {
    console.error('[Audio] Local audio error:', e);
  }
}

function stopLocalAudio() {
  if (localAudioElement) {
    localAudioElement.pause();
    localAudioElement.currentTime = 0;
  }
}

function stopAllAudio() {
  isAudioPlaying = false;
  stopLocalAudio();
  updateMusicUIState(0);
}

function updateMusicUIState(state) {
  const isPlaying = state === 1 && isAudioPlaying;
  const eqBars = document.getElementById('equalizerBars');
  const nowPlayingBar = document.getElementById('nowPlayingBar');
  const nowPlayingStatus = document.getElementById('nowPlayingStatus');
  const playIcon = document.getElementById('musicPlayIcon');
  const pauseIcon = document.getElementById('musicPauseIcon');

  if (eqBars) eqBars.classList.toggle('active', isPlaying);
  if (nowPlayingBar) nowPlayingBar.classList.toggle('playing', isPlaying);

  if (nowPlayingStatus) {
    nowPlayingStatus.classList.toggle('playing', isPlaying);
    nowPlayingStatus.textContent = isPlaying ? '▶ Playing' : '⏸ Paused';
  }

  if (playIcon && pauseIcon) {
    playIcon.classList.toggle('hidden', isPlaying);
    pauseIcon.classList.toggle('hidden', !isPlaying);
  }
}

// Guidance only: tab navigation never edits, saves, uploads or publishes invitation data.
function setupStudioWalkthrough({ enabled, activateTab, canStart }) {
  if (!enabled) return null;
  const dashboard = document.getElementById('studioDashboard');
  const panel = document.getElementById('studioWalkthrough');
  const prompt = document.getElementById('walkthroughPrompt');
  const help = document.getElementById('studioWalkthroughBtn');
  if (!dashboard || !panel || !prompt || !help) return null;
  const key = 'invitestory:walkthrough-offer:v1';
  const steps = [
    { tab: 'tabDoors', target: '#doorOptionsGrid', title: 'Choose your opening', text: 'Tap an opening style to try it. This is the reveal your guests will see when they open your invitation.' },
    { tab: 'tabDetails', target: '#inputGroom', title: 'Make it yours', text: 'Add your names, celebration date and venue. Continue down this section for your message, itinerary and RSVP details.' },
    { tab: 'tabMusic', target: '#tabMusic', title: 'Set the mood', text: 'Choose a music track or upload your own. Music is optional; you can leave it off.' },
    { tab: 'tabThemes', target: '#previewEssentialsBtn', title: 'Check the guest experience', text: 'Choose your colours, then use Preview to check the opening, names, date and venue. Return to the studio to make changes.' },
    { tab: 'tabPublish', target: '#publishSlug', title: 'Publish when you are ready', text: 'Choose your invitation address and delivery email, review the details and complete payment. After publication, copy your link to share it. We also email you the link. This tour does not publish or charge you.' }
  ];
  let active = false;
  let offered = false;
  let index = 0;
  let previousTab = null;
  let previousScroll = 0;
  let returnFocus = null;
  const scroller = dashboard.querySelector('.studio-tab-content-container');
  function remember() {
    offered = true;
    try { localStorage.setItem(key, 'seen'); } catch { /* Still usable when storage is blocked. */ }
    prompt.classList.add('hidden');
  }
  function clearHighlight() {
    dashboard.querySelectorAll('.walkthrough-highlight').forEach(el => el.classList.remove('walkthrough-highlight'));
  }
  function render() {
    const step = steps[index];
    clearHighlight();
    dashboard.querySelector(`[data-tab="${step.tab}"]`)?.classList.add('walkthrough-highlight');
    document.querySelector(step.target)?.classList.add('walkthrough-highlight');
    document.getElementById('walkthroughCount').textContent = `Quick guide · ${index + 1} of ${steps.length}`;
    document.getElementById('walkthroughTitle').textContent = step.title;
    document.getElementById('walkthroughText').textContent = step.text;
    document.getElementById('walkthroughBack').disabled = index === 0;
    document.getElementById('walkthroughNext').textContent = index === steps.length - 1 ? 'Finish guide' : 'Next tip →';
    if (scroller) scroller.scrollTop = 0;
  }
  function stop({ restore = false, focus = false } = {}) {
    const wasActive = active;
    active = false;
    panel.classList.add('hidden');
    prompt.classList.add('hidden');
    clearHighlight();
    if (wasActive && restore && previousTab) {
      activateTab(previousTab);
      if (scroller) scroller.scrollTop = previousScroll;
    }
    if (wasActive && focus) (returnFocus?.isConnected ? returnFocus : help).focus({ preventScroll: true });
  }
  function start() {
    if (!canStart() || active) return;
    remember();
    previousTab = dashboard.querySelector('.studio-tab-pane.active')?.id;
    previousScroll = scroller?.scrollTop || 0;
    returnFocus = prompt.contains(document.activeElement) ? help : document.activeElement;
    active = true;
    index = 0;
    panel.classList.remove('hidden');
    activateTab(steps[index].tab);
    render();
    document.getElementById('walkthroughTitle').focus({ preventScroll: true });
  }
  help.addEventListener('click', start);
  document.querySelectorAll('[data-open-walkthrough]').forEach((button) => {
    button.addEventListener('click', () => help.click());
  });
  document.getElementById('walkthroughStart').addEventListener('click', start);
  document.getElementById('walkthroughDismiss').addEventListener('click', () => { remember(); help.focus(); });
  document.getElementById('walkthroughSkip').addEventListener('click', () => stop({ restore: true, focus: true }));
  document.getElementById('walkthroughBack').addEventListener('click', () => {
    if (index > 0) { index--; activateTab(steps[index].tab); render(); }
  });
  document.getElementById('walkthroughNext').addEventListener('click', () => {
    if (index === steps.length - 1) return stop({ restore: true, focus: true });
    index++; activateTab(steps[index].tab); render();
  });
  dashboard.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active) { event.preventDefault(); stop({ restore: true, focus: true }); }
  });
  return {
    stop,
    onOpen() {
      if (!canStart() || active || offered) return;
      try { if (localStorage.getItem(key)) return; } catch {}
      prompt.classList.remove('hidden');
    },
    onTab(tab) {
      if (!active) return;
      const next = steps.findIndex(step => step.tab === tab);
      if (next >= 0) { index = next; render(); }
    }
  };
}

document.addEventListener('DOMContentLoaded', async () => {
  setupIconPress(document);
  const venuePhoto = setupVenuePhoto(() => {
    updateLiveDetails();
    try { localStorage.setItem('inviteStoryProgress', JSON.stringify(getClientConfigObject())); } catch {}
    scheduleCloudSave();
  });
  setupAmplitudeConsent();
  const isStudioHost = document.body.hasAttribute('data-studio-host');
  const bootstrappedInvitation = window.__INVITESTORY_INVITATION__ || null;
  document.body.classList.toggle('builder-landing', isStudioHost && !bootstrappedInvitation);
  if (isStudioHost && !bootstrappedInvitation) {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#ffffff');
  }
  const intro = document.querySelector('.creation-intro');
  const measureIntro = () => document.documentElement.style.setProperty('--landing-intro-height', `${intro?.getBoundingClientRect().height || 0}px`);
  if (intro && typeof ResizeObserver !== 'undefined') new ResizeObserver(measureIntro).observe(intro);
  measureIntro();
  const termsStorageKey = 'invitestory:studio-terms:v1';
  const welcomeTermsModal = document.getElementById('welcomeTermsModal');
  const welcomeTermsCard = welcomeTermsModal?.querySelector('.welcome-terms-card');
  const welcomeTermsCheck = document.getElementById('welcomeTermsCheck');
  const acceptWelcomeTermsBtn = document.getElementById('acceptWelcomeTermsBtn');
  const reviewTermsBtn = document.getElementById('reviewTermsBtn');
  trackAnalyticsEvent('builder_loaded');
  if (isStudioHost && !bootstrappedInvitation) trackAnalyticsEvent('landing_viewed');

  document.getElementById('supportWhatsappBtn')?.addEventListener('click', () => {
    trackAnalyticsEvent('support_click', { placement: 'studio_header' });
    trackMetaEvent('Contact', { content_category: 'diy' });
  });

  function setWelcomeTermsOpen(open) {
    if (!welcomeTermsModal || !isStudioHost) return;
    welcomeTermsModal.classList.toggle('hidden', !open);
    document.body.classList.toggle('terms-modal-open', open);
    if (open) {
      welcomeTermsCheck.checked = false;
      acceptWelcomeTermsBtn.disabled = true;
      requestAnimationFrame(() => {
        welcomeTermsCard.scrollTop = 0;
        document.getElementById('closeTermsBtn').focus({ preventScroll: true });
      });
    } else {
      reviewTermsBtn?.focus({ preventScroll: true });
    }
  }

  welcomeTermsCheck?.addEventListener('change', () => {
    acceptWelcomeTermsBtn.disabled = !welcomeTermsCheck.checked;
  });
  acceptWelcomeTermsBtn?.addEventListener('click', () => {
    if (!welcomeTermsCheck?.checked) return;
    try { window.localStorage.setItem(termsStorageKey, new Date().toISOString()); } catch {}
    trackAnalyticsEvent('welcome_terms_accepted');
    setWelcomeTermsOpen(false);
  });
  reviewTermsBtn?.addEventListener('click', () => {
    trackAnalyticsEvent('publishing_terms_reviewed');
    setWelcomeTermsOpen(true);
  });
  function keepModalFocus(event) {
    if (event.key !== 'Tab') return;
    const focusable = [...event.currentTarget.querySelectorAll('a[href], button:enabled, input:enabled, iframe')].filter(el => el.getClientRects().length);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  welcomeTermsModal?.addEventListener('keydown', keepModalFocus);
  document.getElementById('closeTermsBtn')?.addEventListener('click', () => setWelcomeTermsOpen(false));
  welcomeTermsModal?.addEventListener('keydown', (event) => { if (event.key === 'Escape') setWelcomeTermsOpen(false); });

  // Element References
  const posterImg = document.getElementById('doorPoster');
  const video = document.getElementById('doorVideo');
  const videoSource = document.getElementById('videoSource');
  const staticCanvas = document.getElementById('staticFrameCanvas');
  const canvasCtx = staticCanvas.getContext('2d');

  // --- Door library & site configuration (admin-managed, with packaged fallback) ---
  const FALLBACK_DOORS = [
    { id: '1', title: 'Emerald Arch', description: 'Botanical bougainvillea arch & classic sage tone', category: 'door', posterUrl: './assets/doors/1.png', thumbUrl: './assets/doors/1-thumb.webp', videoUrl: './assets/doors/1.mp4' },
    { id: '2', title: 'Royal Mediterranean', description: 'Majestic royal blue door with floral surround', category: 'door', posterUrl: './assets/doors/2.png', thumbUrl: './assets/doors/2-thumb.webp', videoUrl: './assets/doors/2.mp4' },
    { id: '3', title: 'Moroccan Emerald', description: 'Intricate arabesque arch with brass lantern', category: 'door', posterUrl: './assets/doors/3.png', thumbUrl: './assets/doors/3-thumb.webp', videoUrl: './assets/doors/3.mp4' },
    { id: '4', title: 'Gold Arabesque', description: 'Ornate geometric gold lattice & white arch', category: 'door', posterUrl: './assets/doors/4.png', thumbUrl: './assets/doors/4-thumb.webp', videoUrl: './assets/doors/4.mp4' },
    { id: '6', title: 'Blush Tree of Life', description: 'Sculptural carved tree motif & soft plaster', category: 'door', posterUrl: './assets/doors/6.png', thumbUrl: './assets/doors/6-thumb.webp', videoUrl: './assets/doors/6.mp4' },
    ...extraOpenings.map(door => ({
      ...door, posterUrl: `./assets/doors/${door.id}.png`,
      thumbUrl: `./assets/doors/${door.id}-thumb.webp`, videoUrl: `./assets/doors/${door.id}.mp4`
    }))
  ];
  let doorLibrary = FALLBACK_DOORS;
  let lookEditor;
  let siteSections = null; // null = every section visible (default)

  async function loadSiteConfig() {
    try {
      const response = await fetch('/api/public/config', { headers: { Accept: 'application/json' } });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return;
      const data = await response.json();
      if (Array.isArray(data.doors) && data.doors.length) {
        doorLibrary = data.doors.filter((door) => door && door.id && door.posterUrl && door.videoUrl);
        if (!doorLibrary.length) doorLibrary = FALLBACK_DOORS;
      }
      if (data.sections && typeof data.sections === 'object') siteSections = data.sections;
    } catch (error) {
      console.debug('[Site] Public config unavailable, using packaged doors.', error);
    }
  }

  function collectCurrentSections() {
    return {
      invocation: document.getElementById('toggleSectionInvocation') ? document.getElementById('toggleSectionInvocation').checked : true,
      greeting: true,
      names: true,
      tagline: true,
      date: true,
      countdown: document.getElementById('toggleSectionCountdown')?.checked ?? true,
      venue: true,
      itinerary: document.getElementById('toggleSectionItinerary') ? document.getElementById('toggleSectionItinerary').checked : true,
      actions: document.getElementById('toggleSectionActions') ? document.getElementById('toggleSectionActions').checked : true,
      quote: document.getElementById('toggleSectionQuote') ? document.getElementById('toggleSectionQuote').checked : true,
      dressCode: document.getElementById('toggleSectionDressCode') ? document.getElementById('toggleSectionDressCode').checked : true,
      opening: true,
      footer: true
    };
  }

  function applySectionVisibility(overrideSections) {
    const activeSections = overrideSections
      || (document.getElementById('toggleSectionInvocation') ? collectCurrentSections() : null)
      || bootstrappedInvitation?.config?.sections
      || siteSections;

    document.querySelectorAll('[data-section]').forEach((element) => {
      const key = element.dataset.section;
      const visible = !activeSections || activeSections[key] !== false;
      element.classList.toggle('section-hidden', !visible);
    });

    document.querySelectorAll('[data-section-target]').forEach((toggleInput) => {
      if (toggleInput.id === 'toggleSectionInvocation') {
        const invocationGroup = document.getElementById('inputOpeningLine')?.closest('.form-group');
        const presetCard = document.getElementById('culturalPresetGrid')?.closest('.preset-packs-card');
        if (invocationGroup) invocationGroup.classList.toggle('section-disabled', !toggleInput.checked);
        if (presetCard) presetCard.classList.toggle('section-disabled', !toggleInput.checked);
      } else if (toggleInput.dataset.sectionTarget !== 'countdown') {
        const targetContainer = toggleInput.closest('.atelier-subcard')
          || toggleInput.closest('.editor-section:not(.atelier-tray)');
        if (targetContainer) {
          targetContainer.classList.toggle('section-disabled', !toggleInput.checked);
        }
      }
    });
  }

  function getDoorById(doorId) {
    return doorLibrary.find((door) => door.id === String(doorId)) || null;
  }

  function doorPosterUrl(doorId) {
    return getDoorById(doorId)?.posterUrl || `./assets/doors/${doorId}.png`;
  }

  // Small preview for rails and galleries; the full poster stays on the main stage.
  function doorThumbSrc(door) {
    return door.thumbUrl || door.posterUrl;
  }

  function doorVideoUrl(doorId) {
    return getDoorById(doorId)?.videoUrl || `./assets/doors/${doorId}.mp4`;
  }

  function markActiveDoorCard() {
    lookEditor?.sync(currentDoorId);
    syncDesignSwitcher();
  }

  // Landing design switcher: every design visible above the preview, one tap to swap.
  const REVEAL_CATEGORY_ORDER = ['door', 'envelope', 'window', 'curtain', 'special'];
  const REVEAL_CATEGORY_LABELS = { door: 'Door', envelope: 'Envelope', window: 'Window', curtain: 'Curtain', special: 'Special' };
  function switcherDoors() {
    const featuredCovers = ['7', '6', '3'];
    const rank = door => {
      const cover = featuredCovers.indexOf(String(door.id));
      if (cover !== -1) return cover - featuredCovers.length;
      const index = REVEAL_CATEGORY_ORDER.indexOf(door.category || 'door');
      return index === -1 ? REVEAL_CATEGORY_ORDER.length : index;
    };
    return doorLibrary.map((door, index) => ({ door, index }))
      .sort((a, b) => rank(a.door) - rank(b.door) || a.index - b.index)
      .map(({ door }) => door);
  }
  function syncDesignSwitcher({ scroll = true } = {}) {
    const rail = document.getElementById('designSwitcherRail');
    const hint = document.getElementById('landingIntroHint');
    if (!rail || document.getElementById('designSwitcher')?.hidden) return;
    const doors = switcherDoors();
    const position = doors.findIndex(door => String(door.id) === currentDoorId);
    rail.querySelectorAll('button[data-design]').forEach((button) => {
      const selected = button.dataset.design === currentDoorId;
      button.setAttribute('aria-pressed', String(selected));
      if (selected && scroll) {
        const left = button.offsetLeft - (rail.clientWidth - button.offsetWidth) / 2;
        rail.scrollTo({ left: Math.max(0, left), behavior: scrollBehavior() });
      }
    });
    if (hint && position !== -1) {
      const door = doors[position];
      hint.replaceChildren(document.createElement('strong'), `  ·  ${position + 1} of ${doors.length}`);
      hint.firstChild.textContent = door.title || `Design ${door.id}`;
    }
  }

  await loadSiteConfig();
  if (['localhost','127.0.0.1'].includes(location.hostname)) {
    document.querySelector('.quick-privacy').textContent = 'Local preview · PostHog is off.';
  }
  applySectionVisibility();

  const ids = doorLibrary.map(door => String(door.id));
  let draftDoorId = '';
  if (isStudioHost && !bootstrappedInvitation) {
    try { draftDoorId = JSON.parse(localStorage.getItem('inviteStoryProgress') || 'null')?.doorStyleId || ''; } catch {}
  }
  const campaignEntry = resolveDesignEntry({ ids, search: isStudioHost ? location.search : '' });
  const designStorageKey = `invitestory:design-choice:${campaignEntry.campaignKey}`;
  let rememberedId = '';
  try { rememberedId = sessionStorage.getItem(designStorageKey) || ''; } catch {}
  const designEntry = resolveDesignEntry({ ids, search: isStudioHost ? location.search : '',
    publishedId: bootstrappedInvitation?.config?.doorStyleId, draftId: draftDoorId, rememberedId,
    // Use Amalfi for a fresh studio visit only. Campaigns and saved work take precedence.
    randomIndex: isStudioHost && ids.includes('7') ? ids.indexOf('7') : crypto.getRandomValues(new Uint32Array(1))[0] });
  const initialDoorId = designEntry.selectedId;
  if (isStudioHost && !bootstrappedInvitation) {
    try { sessionStorage.setItem(designStorageKey, initialDoorId); } catch {}
    designAttribution = { advertised_design: designEntry.advertisedId || 'none',
      advertised_collection: designEntry.collection.join(',') || 'none', selected_design: initialDoorId, design_entry_source: designEntry.source };
    trackAnalyticsEvent('design_landing_viewed');
  }

  // Pre-initialize video element for HTML5 WebKit & Electron compliance
  if (video) {
    video.muted = true;
    const initialVideoPath = doorVideoUrl(initialDoorId);
    const initialPosterPath = doorPosterUrl(initialDoorId);
    if (posterImg) posterImg.src = initialPosterPath;
    if (videoSource) videoSource.src = initialVideoPath;
    video.src = initialVideoPath;
    video.poster = initialPosterPath;
    video.load();
    const preloadPoster = document.getElementById('preloadPoster');
    const preloadVideo = document.getElementById('preloadVideo');
    if (preloadPoster) preloadPoster.href = initialPosterPath;
    if (preloadVideo) preloadVideo.href = initialVideoPath;
  }
  
  const tapOverlay = document.getElementById('tapOverlay');
  const invitationOverlay = document.getElementById('invitationOverlay');
  
  // Controls & Modals
  const doorSelectBtn = document.getElementById('doorSelectBtn');
  const editDetailsBtn = document.getElementById('editDetailsBtn');
  const audioToggleBtn = document.getElementById('audioToggleBtn');
  const audioIconOn = document.getElementById('audioIconOn');
  const audioIconOff = document.getElementById('audioIconOff');
  const replayBtn = document.getElementById('replayBtn');
  
  // Modals
  const doorModal = document.getElementById('doorModal');
  const closeDoorModal = document.getElementById('closeDoorModal');
  const editorModal = document.getElementById('editorModal');
  const closeEditorModal = document.getElementById('closeEditorModal');
  const mapModal = document.getElementById('mapModal');
  const openMapBtn = document.getElementById('openMapBtn');
  const closeMapModal = document.getElementById('closeMapModal');
  const addToCalendarBtn = document.getElementById('addToCalendarBtn');
  document.getElementById('rsvpWhatsappBtn')?.addEventListener('click', event => {
    if (isFreshDemo) {
      event.preventDefault();
      document.getElementById('demoReplyHint').hidden = false;
      return;
    }
    trackAnalyticsEvent('rsvp_clicked');
  });
  
  // Forms & Inputs
  const editorForm = document.getElementById('editorForm');
  editorForm?.addEventListener('input', () => {
    trackAnalyticsEvent('invitation_details_started');
    trackMetaEvent('CustomizeProduct', { content_ids: ['diy_invitation_499'], content_category: 'diy' });
  }, { once: true });

  // Application State
  let currentDoorId = initialDoorId;
  const recentDesigns = isStudioHost && !bootstrappedInvitation
    ? setupRecentDesigns(designStorageKey + ':recent', getDoorById, doorThumbSrc, id => {
        if (id === currentDoorId) return;
        switchDoorStyle(id, 'editor');
        updateBuildGuide();
        scheduleCloudSave();
      }) : null;
  recentDesigns?.(currentDoorId);
  const insideToggle = document.getElementById('insideToggle');
  const stationery = document.getElementById('invitationContainer');
  const replyStylePicker = document.getElementById('inputReplyStyle');
  const attendance = stationery.querySelector('.attendance');
  function setReplyStyle(value) {
    const style = savedReplyStyle(value);
    attendance.dataset.replyStyle = style;
    if (replyStylePicker) replyStylePicker.value = style;
  }
  replyStylePicker?.addEventListener('change', () => {
    setReplyStyle(replyStylePicker.value);
    updateExportConfigJson();
    scrollToInvitationSection('actions', true, attendance.closest('.reply-note'));
  });
  watchScroll(stationery);
  followInvitation(stationery);
  function syncStationery() {
    const door = getDoorById(currentDoorId);
    // A video replaced in the admin library no longer matches our bundled still.
    matchOpening(door?.hasCustomVideo ? null : currentDoorId);
    arrangeSuite(stationery);
  }
  syncStationery();
  // Theme is read by the live-config exporter during the first form render.
  // Keep it with the other application state so it exists before that render.
  let currentTheme = 'champagne';
  let heroMotion;
  let isPlaying = false;
  let hasOpened = false;

  // --- Auto-detect Client Production Mode from URL or Body Class ---
  const urlParams = new URLSearchParams(window.location.search);
  let publishedInvitation = bootstrappedInvitation;
  if (publishedInvitation?.config) {
    document.body.classList.add('client-mode', 'deliverable-mode');
  } else {
    try {
      const publicResponse = await fetch('/api/public/current', { headers: { Accept: 'application/json' } });
      if (publicResponse.ok && publicResponse.headers.get('content-type')?.includes('application/json')) {
        publishedInvitation = await publicResponse.json();
        document.body.classList.add('client-mode', 'deliverable-mode');
      }
    } catch (error) {
      console.debug('[Publishing] No hosted invitation found for this hostname.');
    }
  }
  if (urlParams.get('mode') === 'client' || urlParams.get('client') === 'true') {
    document.body.classList.add('client-mode');
  }



  // --- 3D Depth Floating Sky Lanterns Engine ---
  function initFloatingLanterns() {
    const container = document.getElementById('lanternsContainer');
    if (!container) return;

    container.innerHTML = '';
    const lanternCount = 22;
    const depthTiers = ['depth-far', 'depth-far', 'depth-mid', 'depth-mid', 'depth-near'];

    for (let i = 0; i < lanternCount; i++) {
      const lantern = document.createElement('div');
      const depthClass = depthTiers[Math.floor(Math.random() * depthTiers.length)];
      lantern.className = `lantern-item ${depthClass}`;

      const leftPos = (Math.random() * 92 + 4).toFixed(1);
      const duration = (Math.random() * 14 + 14).toFixed(1);
      const delay = (Math.random() * 20).toFixed(1);
      const swayX = (Math.random() * 24 + 10).toFixed(0);
      const rotDeg = (Math.random() * 6 - 3).toFixed(1);

      lantern.style.left = `${leftPos}%`;
      lantern.style.animationDuration = `${duration}s`;
      lantern.style.animationDelay = `${delay}s`;
      lantern.style.setProperty('--sway-x', `${swayX}px`);
      lantern.style.setProperty('--rot-deg', `${rotDeg}deg`);

      lantern.innerHTML = `
        <div class="lantern-paper">
          <div class="lantern-core-flame"></div>
        </div>
        <div class="lantern-tassel"></div>
      `;

      container.appendChild(lantern);
    }
  }

  // Initialize floating sky lanterns
  initFloatingLanterns();

  // --- Capture Final Video Frame onto Canvas for 100% Static Hold ---
  function freezeFinalFrame() {
    if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      staticCanvas.width = video.videoWidth;
      staticCanvas.height = video.videoHeight;
      canvasCtx.drawImage(video, 0, 0, staticCanvas.width, staticCanvas.height);
      
      staticCanvas.classList.add('active');
      video.pause();
    }
  }

  // --- Helper: Reveal Invitation Content ---
  function revealInvitationContent(playThrough = false) {
    if (hasOpened) return;
    const dissolve = isPlaying && stationery.matches('[data-layout="cinematic"][data-matched]')
      && video.readyState >= 2 && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    stationery.classList.toggle('film-dissolve', dissolve);
    if (skipOpening) skipOpening.hidden = true;
    if (!playThrough) freezeFinalFrame();
    if (staticCanvas.classList.contains('active')) posterImg.classList.add('fade-out');
    hasOpened = true;
    isPlaying = false;
    if (document.body.matches('.builder-landing.has-design-switcher:not(.client-mode,.studio-open,.personal-preview,.essentials-open)')) {
      document.getElementById('nextDesignBtn').before(insideToggle);
    }
    insideToggle.textContent = 'View cover';
    insideToggle.setAttribute('aria-pressed', 'true');

    // Reveal invitation text overlay smoothly over static final door frame
    invitationOverlay.classList.remove('hidden');
    void invitationOverlay.offsetWidth;
    invitationOverlay.classList.add('revealed');

    // Reveal sticky bottom action bar once visitor is viewing the invitation
    const landingFloatingCta = document.getElementById('landingFloatingCta');
    if (landingFloatingCta) landingFloatingCta.classList.add('visible');

    // Initialize HTML5 Scratch Canvas once overlay is visible
    setTimeout(() => {
      initScratchCanvas();
    }, 150);
  }

  // Editing should not replay the six-second opening: jump to the opened card
  // so every answer can land on the invitation the customer is building.
  function showInvitationForEditing() {
    document.body.classList.add('personal-preview', 'editor-details-preview');
    updateLiveDetails();
    if (hasOpened) return;
    if (inviteLayout === 'cinematic' && stationery.hasAttribute('data-matched')) {
      previewInside();
      return;
    }
    if (isPlaying) { revealInvitationContent(); return; }
    isPlaying = true;
    if (tapOverlay) tapOverlay.classList.add('fade-out');
    let finished = false;
    const finish = () => {
      if (finished || hasOpened) return;
      finished = true;
      if (video) video.classList.add('playing');
      if (posterImg) posterImg.classList.add('fade-out');
      revealInvitationContent();
    };
    const seekToEnd = () => {
      video.addEventListener('seeked', finish, { once: true });
      try { video.currentTime = Math.max(0, video.duration - (usesCinematicFrame() ? 0.04 : 0.25)); } catch { finish(); }
    };
    if (!video) { finish(); return; }
    video.muted = true;
    if (video.duration > 0) seekToEnd();
    else {
      video.addEventListener('loadedmetadata', seekToEnd, { once: true });
      if (!video.src) { video.src = doorVideoUrl(currentDoorId); video.load(); }
    }
    // Never leave the customer waiting on a slow video.
    setTimeout(finish, 1500);
  }

  // --- HTML5 Scratch Card Engine ---
  const scratchCanvas = document.getElementById('scratchCanvas');
  const scratchHint = document.getElementById('scratchHint');
  const quickRevealBtn = document.getElementById('quickRevealBtn');
  let scratchCtx = null;
  let isScratching = false;
  let hasScratchedCleared = false;
  let dragCount = 0;
  let scratchBaseline = 0;
  const HEART_PATH = 'M50 88 C20 66 0 47 0 27 C0 11 12 1 27 1 C38 1 46 7 50 16 C54 7 62 1 73 1 C88 1 100 11 100 27 C100 47 80 66 50 88 Z';

  // Invitation styles. Invitations saved before styles existed have no
  // `layout` and must keep rendering as 'classic' (the original dark look).
  // royal/garden/floral are offered in the editor; ivory/blush stay renderable for invitations saved with them.
  let inviteLayout = 'classic';
  function usesCinematicFrame() { return ['cinematic', 'cinematic-heart', ...VELLUM_LAYOUTS].includes(inviteLayout); }
  function usesHeartScratch() { return heartScratch(inviteLayout); }
  function setInviteLayout(layout) {
    inviteLayout = savedLayout(layout);
    const container = document.getElementById('invitationContainer');
    if (container) {
      container.dataset.layout = inviteLayout;
      arrangeSuite(container);
      if (container.querySelector('.attendance input[value="no"]:checked')) updateReply();
    }
    document.querySelectorAll('.invite-style-btn').forEach((button) => {
      const selected = button.dataset.layout === inviteLayout;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    if (scratchCtx && !hasScratchedCleared && invitationOverlay?.classList.contains('revealed')) {
      requestAnimationFrame(() => initScratchCanvas());
    }
  }
  // New invitations in the builder start with the new default style.
  if (isStudioHost && !publishedInvitation) setInviteLayout(NEW_INVITE_LAYOUT);
  document.querySelectorAll('.invite-style-btn').forEach((button) => {
    button.addEventListener('click', () => {
      if (button.dataset.layout === inviteLayout) return;
      setInviteLayout(button.dataset.layout);
      updateExportConfigJson();
      scheduleCloudSave();
    });
  });

  let foilVersion = 0;
  function initScratchCanvas() {
    const version = ++foilVersion;
    if (!scratchCanvas) return;
    scratchCtx = scratchCanvas.getContext('2d');
    
    const container = document.getElementById('scratchContainer');
    if (!container) return;
    
    const vellum = VELLUM_LAYOUTS.includes(inviteLayout);
    const goldHeart = vellum || inviteLayout === 'cinematic-heart';
    const width = container.offsetWidth || 320;
    const height = container.offsetHeight || 120;
    const matched = inviteLayout === 'cinematic' && stationery.hasAttribute('data-matched');
    const scale = matched ? 2 : (goldHeart ? Math.min(window.devicePixelRatio || 1, 2) : 1);
    scratchCanvas.width = Math.round(width * scale);
    scratchCanvas.height = Math.round(height * scale);
    scratchCtx.globalCompositeOperation = 'source-over';
    scratchCtx.clearRect(0, 0, scratchCanvas.width, scratchCanvas.height);
    if (matched) {
      printFoil(scratchCtx, stationery, width, height);
      // Canvas text does not refresh when a locally bundled webfont finishes loading.
      // Never paint over a guest's scratch marks or an already revealed date.
      const face = { script: '400 34px Script', roman: '400 24px Roman', serif: 'italic 500 32px Letter' }[stationery.dataset.lettering];
      if (document.fonts && !document.fonts.check(face)) {
        document.fonts.load(face).then(() => {
          if (version === foilVersion && !hasScratchedCleared && !dragCount && !isScratching
              && hasOpened && inviteLayout === 'cinematic' && stationery.hasAttribute('data-matched')) {
            printFoil(scratchCtx, stationery, width, height);
          }
        }).catch(() => { /* Retain the initial fallback lettering. */ });
      }
      scratchBaseline = 0;
      return;
    }
    const heart = usesHeartScratch();
    scratchCtx.save();
    if (heart) {
      // Same 100×90 heart as the CSS mask on the card, so foil and card line up.
      scratchCtx.scale(scratchCanvas.width / 100, scratchCanvas.height / 90);
      scratchCtx.clip(new Path2D(HEART_PATH));
      scratchCtx.setTransform(scale, 0, 0, scale, 0, 0);
    }
    
    if (goldHeart) {
      if (vellum) drawVellumFoil(scratchCtx, width, height, inviteLayout === 'botanical-vellum');
      else drawGoldHeartFoil(scratchCtx, width, height);
      scratchCtx.restore();
      scratchCtx.setTransform(scale, 0, 0, scale, 0, 0);
      scratchBaseline = transparentRatio();
      return;
    }

    // Render Metallic Gold Foil Gradient
    const grad = scratchCtx.createLinearGradient(0, 0, scratchCanvas.width, scratchCanvas.height);
    if (inviteLayout === 'cinematic') {
      grad.addColorStop(0, '#d8c5a4');
      grad.addColorStop(0.43, '#f5e7cd');
      grad.addColorStop(1, '#b9a17d');
    } else {
      grad.addColorStop(0, '#E5C158');
      grad.addColorStop(0.35, '#FFF4D0');
      grad.addColorStop(0.7, '#D4A338');
      grad.addColorStop(1, '#A67C1E');
    }
    
    scratchCtx.fillStyle = grad;
    scratchCtx.fillRect(0, 0, scratchCanvas.width, scratchCanvas.height);
    
    // Add shimmering gold foil texture speckles
    scratchCtx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    for (let i = 0; i < 160; i++) {
      const x = Math.random() * scratchCanvas.width;
      const y = Math.random() * scratchCanvas.height;
      const r = inviteLayout === 'cinematic' ? Math.random() * 0.6 + 0.2 : Math.random() * 2 + 0.5;
      scratchCtx.beginPath();
      scratchCtx.arc(x, y, r, 0, Math.PI * 2);
      scratchCtx.fill();
    }
    
    // Add prompt text on foil
    scratchCtx.font = '600 12px Cormorant Garamond, serif';
    scratchCtx.fillStyle = 'rgba(10, 10, 15, 0.75)';
    scratchCtx.textAlign = 'center';
    if (heart) {
      scratchCtx.font = '600 13px Cormorant Garamond, serif';
      scratchCtx.fillText('♡ SCRATCH TO REVEAL ♡', scratchCanvas.width / 2, scratchCanvas.height * 0.42);
      scratchCtx.font = 'italic 500 12px Cormorant Garamond, serif';
      scratchCtx.fillText('our special day', scratchCanvas.width / 2, scratchCanvas.height * 0.42 + 18);
    } else if (inviteLayout === 'cinematic') {
      scratchCtx.strokeStyle = '#604d35';
      scratchCtx.lineWidth = 0.6;
      scratchCtx.strokeRect(8, 8, scratchCanvas.width - 16, scratchCanvas.height - 16);
      scratchCtx.font = 'italic 500 26px Georgia, serif';
      scratchCtx.fillStyle = '#312416';
      scratchCtx.fillText('Save the date', scratchCanvas.width / 2, scratchCanvas.height / 2);
      scratchCtx.font = '600 10px system-ui, sans-serif';
      scratchCtx.fillText('SCRATCH TO REVEAL', scratchCanvas.width / 2, scratchCanvas.height / 2 + 22);
    } else {
      scratchCtx.fillText('✦ SCRATCH TO UNLOCK DATE ✦', scratchCanvas.width / 2, scratchCanvas.height / 2 + 4);
    }
    scratchCtx.restore();
    scratchBaseline = heart ? transparentRatio() : 0;
  }

  function drawGoldHeartFoil(ctx, width, height) {
    const gold = ctx.createLinearGradient(width * 0.1, 0, width * 0.91, height);
    for (const [stop, color] of [
      [0, '#9a6226'], [0.17, '#dca855'], [0.34, '#ffe2a3'], [0.5, '#dbab57'],
      [0.65, '#f6d78c'], [0.81, '#c59145'], [1, '#815020']
    ]) gold.addColorStop(stop, color);
    ctx.fillStyle = gold;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(width * .5, height * .43, 0, width * .5, height * .43, width * .49);
    glow.addColorStop(0, '#fff4ceaf');
    glow.addColorStop(.68, '#ffdf962f');
    glow.addColorStop(1, '#a66a2533');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // Fine brushed foil and three inset ridges, all following the scratch mask.
    ctx.fillStyle = '#fff8de13';
    for (let y = 2; y < height; y += 3) ctx.fillRect(0, y, width, .45);
    const shape = new Path2D(HEART_PATH);
    const borderRidges = [[.975, '#724516b3'], [.938, '#fff3baee'], [.89, '#925a235e']];
    for (const [inset, stroke] of borderRidges) {
      ctx.save();
      ctx.translate(width * (1 - inset) / 2, height * (1 - inset) / 2);
      ctx.scale(width / 100 * inset, height / 90 * inset);
      ctx.lineWidth = .61;
      ctx.strokeStyle = stroke;
      ctx.stroke(shape);
      ctx.restore();
    }

    ctx.fillStyle = '#5a3315';
    ctx.textAlign = 'center';
    ctx.font = '600 13px Georgia, serif';
    ctx.fillText('✦', width / 2, height * .305);
    ctx.font = `italic 500 ${Math.max(17, width * .098)}px Georgia, serif`;
    ctx.fillText('Save the date', width / 2, height * .475, width * .67);
    ctx.font = '600 9px system-ui, sans-serif';
    ctx.fillText('S C R A T C H   T O   R E V E A L', width / 2, height * .605, width * .61);
  }

  function drawVellumFoil(ctx, width, height, botanical) {
    const foil = ctx.createLinearGradient(0, height * .2, width, height * .77);
    for (const [stop, color] of [[0, '#966427'], [.24, '#d9bb78'], [.48, '#ead8a6'], [.67, '#c9a15c'], [.86, '#ecd6a0'], [1, '#9a692b']]) {
      foil.addColorStop(stop, color);
    }
    ctx.fillStyle = foil;
    ctx.fillRect(0, 0, width, height);
    const patina = ctx.createRadialGradient(width * .43, height * .3, 0, width * .43, height * .3, width * .58);
    patina.addColorStop(0, '#fff3cd55');
    patina.addColorStop(1, '#64451f37');
    ctx.fillStyle = patina;
    ctx.fillRect(0, 0, width, height);
    const heart = new Path2D(HEART_PATH);
    ctx.save();
    ctx.translate(width * .042, height * .042);
    ctx.scale(width * .916 / 100, height * .916 / 90);
    ctx.lineWidth = .7;
    ctx.strokeStyle = '#ffebc4c4';
    ctx.stroke(heart);
    ctx.translate(0, .7);
    ctx.strokeStyle = '#69451e85';
    ctx.stroke(heart);
    ctx.restore();

    // An engraved mark instead of extra text on the foil.
    ctx.save();
    ctx.translate(width * .5, height * .49);
    const size = width / 145;
    ctx.scale(size, size);
    const engraving = new Path2D(botanical
      ? 'M-1 26C-1 13 7 0 2-16M1 15Q-12 17-16 6Q-5 6 1 15M3 7Q16 9 19-3Q9-4 3 7M4 0Q-7 0-11-10Q-1-11 4 0M4-7Q13-9 14-18Q7-19 4-7M2-16Q-4-24 1-29Q9-24 2-16'
      : 'M0-25Q2-5 20 0Q2 5 0 25Q-2 5-20 0Q-2-5 0-25ZM15-19Q16-12 23-11Q16-10 15-3Q14-10 7-11Q14-12 15-19Z');
    ctx.strokeStyle = '#775127';
    ctx.lineWidth = 1;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke(engraving);
    ctx.translate(.35, -.65);
    ctx.strokeStyle = '#fff0c58a';
    ctx.stroke(engraving);
    ctx.restore();
  }

  function transparentRatio() {
    const pixels = scratchCtx.getImageData(0, 0, scratchCanvas.width, scratchCanvas.height).data;
    let transparentCount = 0;
    for (let i = 3; i < pixels.length; i += 16) if (pixels[i] === 0) transparentCount++;
    return transparentCount / (pixels.length / 16);
  }

  function scratchAt(x, y) {
    if (!scratchCtx || hasScratchedCleared) return;
    
    scratchCtx.globalCompositeOperation = 'destination-out';
    scratchCtx.beginPath();
    scratchCtx.arc(x, y, 22, 0, Math.PI * 2);
    scratchCtx.fill();
    
    dragCount++;
    if (dragCount % 10 === 0) {
      checkScratchPercentage();
    }
  }

  function getScratchCoords(e) {
    const rect = scratchCanvas.getBoundingClientRect();
    let clientX = e.clientX;
    let clientY = e.clientY;
    
    if (e.touches && e.touches[0]) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    }
    
    return {
      x: (clientX - rect.left) / (scratchCanvas.currentCSSZoom || 1),
      y: (clientY - rect.top) / (scratchCanvas.currentCSSZoom || 1)
    };
  }

  function checkScratchPercentage() {
    if (hasScratchedCleared || !scratchCtx) return;
    
    // Only count the foil area: the heart's empty corners start transparent.
    const ratio = (transparentRatio() - scratchBaseline) / Math.max(0.01, 1 - scratchBaseline);
    
    if (ratio > 0.35) {
      revealDateFully();
    }
  }

  function revealDateFully() {
    if (hasScratchedCleared) return;
    hasScratchedCleared = true;
    trackAnalyticsEvent('date_revealed');
    
    if (scratchCanvas) scratchCanvas.classList.add('fade-out');
    if (scratchHint) scratchHint.style.opacity = '0';
    if (quickRevealBtn) quickRevealBtn.style.display = 'none';
    
    if (!usesCinematicFrame()) triggerConfetti();
  }

  if (scratchCanvas) {
    ['mousedown', 'touchstart'].forEach(evt => {
      scratchCanvas.addEventListener(evt, (e) => {
        isScratching = true;
        const coords = getScratchCoords(e);
        scratchAt(coords.x, coords.y);
      }, { passive: true });
    });

    ['mousemove', 'touchmove'].forEach(evt => {
      scratchCanvas.addEventListener(evt, (e) => {
        if (!isScratching) return;
        const coords = getScratchCoords(e);
        scratchAt(coords.x, coords.y);
      }, { passive: true });
    });

    ['mouseup', 'mouseleave', 'touchend'].forEach(evt => {
      scratchCanvas.addEventListener(evt, () => {
        isScratching = false;
      });
    });
  }

  if (quickRevealBtn) {
    quickRevealBtn.addEventListener('click', revealDateFully);
  }

  // --- Gold Confetti Particle Celebration Engine ---
  const confettiCanvas = document.getElementById('confettiCanvas');
  let confettiCtx = null;
  let confettiParticles = [];
  let confettiAnimationId = null;

  function triggerConfetti() {
    if (!confettiCanvas) return;
    confettiCtx = confettiCanvas.getContext('2d');
    
    const container = document.getElementById('invitationOverlay');
    confettiCanvas.width = container ? container.offsetWidth : window.innerWidth;
    confettiCanvas.height = container ? container.offsetHeight : window.innerHeight;
    
    const colors = ['#FFF4D0', '#E5C158', '#D4A338', '#FFFFFF', '#F5D77F'];
    confettiParticles = [];
    
    for (let i = 0; i < 70; i++) {
      confettiParticles.push({
        x: confettiCanvas.width / 2 + (Math.random() * 60 - 30),
        y: confettiCanvas.height * 0.35,
        vx: (Math.random() - 0.5) * 12,
        vy: (Math.random() * -10) - 4,
        size: Math.random() * 6 + 3,
        color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * 360,
        rotationSpeed: (Math.random() - 0.5) * 8,
        opacity: 1
      });
    }
    
    if (confettiAnimationId) cancelAnimationFrame(confettiAnimationId);
    animateConfetti();
  }

  function animateConfetti() {
    if (!confettiCtx) return;
    confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    
    let activeParticles = 0;
    
    confettiParticles.forEach(p => {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.25;
      p.rotation += p.rotationSpeed;
      p.opacity -= 0.008;
      
      if (p.opacity > 0) {
        activeParticles++;
        confettiCtx.save();
        confettiCtx.translate(p.x, p.y);
        confettiCtx.rotate((p.rotation * Math.PI) / 180);
        confettiCtx.globalAlpha = Math.max(0, p.opacity);
        confettiCtx.fillStyle = p.color;
        confettiCtx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        confettiCtx.restore();
      }
    });
    
    if (activeParticles > 0) {
      confettiAnimationId = requestAnimationFrame(animateConfetti);
    } else {
      confettiCtx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
    }
  }

  // --- Live Countdown Timer Engine ---
  const countdownSection = document.querySelector('.countdown-section');
  const cdDays = document.getElementById('cdDays');
  const cdHours = document.getElementById('cdHours');
  const cdMins = document.getElementById('cdMins');
  const cdSecs = document.getElementById('cdSecs');
  
  function getTargetWeddingDate() {
    const pickerDate = document.getElementById('smartDatePicker')?.value;
    const pickerTime = document.getElementById('smartTimePicker')?.value;
    if (!pickerTime && !document.getElementById('inputTime')?.value.trim()) return NaN;
    if (/^\d{4}-\d{2}-\d{2}$/.test(pickerDate || '') && /^\d{2}:\d{2}$/.test(pickerTime)) {
      const [year, month, day] = pickerDate.split('-').map(Number);
      const [hour, minute] = pickerTime.split(':').map(Number);
      return new Date(year, month - 1, day, hour, minute).getTime();
    }

    const monthNames = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
    const monthText = document.getElementById('inputMonth')?.value || document.getElementById('displayMonth')?.textContent || 'OCTOBER';
    const month = monthNames.indexOf(monthText.trim().toUpperCase());
    const day = Number.parseInt(document.getElementById('inputDateNum')?.value || document.getElementById('displayDateNum')?.textContent || '1', 10);
    const year = Number.parseInt(document.getElementById('inputYear')?.value || document.getElementById('displayYear')?.textContent || String(new Date().getFullYear()), 10);
    const timeText = document.getElementById('inputTime')?.value || document.getElementById('displayTime')?.textContent || '';
    const timeMatch = timeText.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i);
    let hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 17;
    const minute = timeMatch?.[2] ? Number.parseInt(timeMatch[2], 10) : 0;
    const isEvening = timeMatch?.[3]?.toUpperCase() === 'PM' || /\b(?:AFTERNOON|EVENING|NIGHT)\b/i.test(timeText);
    const isMorning = timeMatch?.[3]?.toUpperCase() === 'AM' || /\bMORNING\b/i.test(timeText);
    if (isEvening && hour < 12) hour += 12;
    if (isMorning && hour === 12) hour = 0;
    return new Date(year, month >= 0 ? month : 0, day, hour, minute).getTime();
  }

  function updateCountdown() {
    if (!cdDays || !cdHours || !cdMins || !cdSecs) return;
    
    const now = new Date().getTime();
    const distance = getTargetWeddingDate() - now;
    countdownSection?.toggleAttribute('data-countdown-ended', !Number.isFinite(distance) || distance <= 0);
    
    if (!Number.isFinite(distance) || distance < 0) {
      cdDays.innerText = '00';
      cdHours.innerText = '00';
      cdMins.innerText = '00';
      cdSecs.innerText = '00';
      return;
    }
    
    const days = Math.floor(distance / (1000 * 60 * 60 * 24));
    const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
    const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((distance % (1000 * 60)) / 1000);
    
    cdDays.innerText = days < 10 ? '0' + days : days;
    cdHours.innerText = hours < 10 ? '0' + hours : hours;
    cdMins.innerText = minutes < 10 ? '0' + minutes : minutes;
    cdSecs.innerText = seconds < 10 ? '0' + seconds : seconds;
  }

  updateCountdown();
  setInterval(updateCountdown, 1000);

  // --- 3D Card Parallax & Tilt Engine ---
  const tiltCards = document.querySelectorAll('.tilt-card');
  
  tiltCards.forEach(card => {
    card.addEventListener('mousemove', (e) => {
      const rect = card.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      
      const centerX = rect.width / 2;
      const centerY = rect.height / 2;
      
      const rotateX = ((y - centerY) / centerY) * -6;
      const rotateY = ((x - centerX) / centerX) * 6;
      
      card.style.transform = `perspective(1000px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale3d(1.015, 1.015, 1.015)`;
    });
    
    card.addEventListener('mouseleave', () => {
      card.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg) scale3d(1, 1, 1)';
    });
  });

  // --- Door Opening Handler ---
  function startInvitationAudio() {
    if (!localAudioElement?.src) return;
    localAudioElement.play().then(() => {
      isAudioPlaying = true;
      updateMusicUIState(1);
    }).catch((error) => {
      isAudioPlaying = false;
      updateMusicUIState(0);
      console.debug('[Audio] Playback requires guest interaction.', error);
    });
  }

  const skipOpening = document.getElementById('skipOpening');
  let skipTimer;
  function finishSkip() {
    clearTimeout(skipTimer);
    video.removeEventListener('seeked', finishSkip);
    if (!hasOpened && isPlaying) revealInvitationContent();
  }
  skipOpening?.addEventListener('click', () => {
    if (!isPlaying || hasOpened) return;
    skipOpening.hidden = true;
    if (!Number.isFinite(video.duration)) return finishSkip();
    video.addEventListener('seeked', finishSkip, { once: true });
    skipTimer = setTimeout(finishSkip, 900);
    video.currentTime = Math.max(0, video.duration - 0.06);
  });
  // Capture the tilted cover and the upright player as the same moving card.
  // Only the landing gallery participates. Media playback stays in the tap handler.
  let heroTransition;
  let playback;
  function transitionHero(update) {
    if (!heroMotion || !document.body.matches('.builder-landing:not(.client-mode,.studio-open,.personal-preview,.essentials-open)')) {
      update();
      return;
    }
    function fitCard() {
      update();
      // Include any required viewport adjustment in the same visual change.
      const rect = stationery.getBoundingClientRect();
      const gap = 16;
      const delta = rect.top < gap ? rect.top - gap : Math.max(0, rect.bottom + gap - innerHeight);
      if (delta) window.scrollBy({ top:delta, behavior:'instant' });
    }
    if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      fitCard();
      return;
    }
    if (!document.startViewTransition) {
      // Individual transforms leave the gallery's existing tilt and placement intact.
      const before = stationery.getBoundingClientRect();
      const width = stationery.offsetWidth;
      fitCard();
      const after = stationery.getBoundingClientRect();
      if (!width || !stationery.offsetWidth || !stationery.animate) return;
      const scale = width / stationery.offsetWidth;
      const transform = getComputedStyle(stationery).transform;
      const matrix = transform === 'none' ? new DOMMatrix() : new DOMMatrix(transform);
      const x = before.x - after.x + (before.width - after.width) / 2 + (1 - scale) * matrix.e;
      const y = before.y - after.y + (before.height - after.height) / 2 + (1 - scale) * matrix.f;
      stationery.animate([
        { translate:x + 'px ' + y + 'px', scale },
        { translate:'0px 0px', scale:1 }
      ], { duration:380, easing:'cubic-bezier(.22,.78,.22,1)' });
      return;
    }
    heroTransition?.skipTransition();
    document.documentElement.classList.add('hero-transition');
    const transition = document.startViewTransition(fitCard);
    heroTransition = transition;
    transition.ready.catch(() => {}); // A resize or second tap can skip the animation.
    transition.finished.finally(() => {
      if (heroTransition !== transition) return;
      heroTransition = null;
      document.documentElement.classList.remove('hero-transition');
    });
  }

  function openDoorInvitation() {
    if (isPlaying || hasOpened) return;
    isPlaying = true;
    playback?.abort();
    playback = new AbortController();
    const { signal } = playback;
    video.classList.add('playing');
    // The hidden letter normally requests fonts only after the film. Start
    // those requests now so the first swipe is less likely to reflow the page.
    if (document.fonts && stationery.matches('[data-layout="cinematic"][data-matched]')) {
      const faces = ['500 16px Letter', 'italic 500 16px Letter', '16px Script', '16px Roman', '16px Detail'];
      if (stationery.dataset.lettering === 'serif') faces.push('16px Display');
      void Promise.allSettled(faces.map(face => document.fonts.load(face)));
    }
    transitionHero(() => {
      if (signal.aborted) return;
      heroMotion?.reset();
      document.body.classList.add('invitation-experienced');
      tapOverlay.classList.add('fade-out');
      staticCanvas.classList.remove('active');
      if (skipOpening && !hasOpened) {
        skipOpening.style.setProperty('--skip-progress', '0');
        skipOpening.hidden = false;
      }
    });
    if (isStudioHost && !publishedInvitation) {
      trackAnalyticsEvent(personalized ? 'personalized_preview_opened' : 'demo_opened');
      if (personalized) document.querySelector('.cta-title').textContent = 'Continue editing →';
    }
    trackAnalyticsEvent('invitation_opened', { door_type: /^\d+$/.test(currentDoorId) ? `built_in_${currentDoorId}` : 'custom' });
    startInvitationAudio();

    // Keep the opaque cover above the decoder until a frame is available.
    if (video) {
      const fadePosterOnFrame = () => {
        if (!signal.aborted && isPlaying) posterImg.classList.add('fade-out');
      };
      video.addEventListener('playing', () => {
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(fadePosterOnFrame);
        else fadePosterOnFrame();
      }, { once:true, signal });
      const onTimeUpdate = () => {
        if (video.currentTime > .05 && video.readyState >= 2 && !video.seeking) {
          fadePosterOnFrame();
          video.removeEventListener('timeupdate', onTimeUpdate);
        }
      };
      video.addEventListener('timeupdate', onTimeUpdate, { signal });
      video.muted = true;
      const targetVideoPath = doorVideoUrl(currentDoorId);

      if (!video.src || !video.src.endsWith(targetVideoPath.replace(/^\.\//, '/'))) {
        if (videoSource) videoSource.src = targetVideoPath;
        video.src = targetVideoPath;
        video.preload = 'auto';
        video.load();
      }

      if (video.readyState >= 1) {
        try { video.currentTime = 0; } catch(e){}
      }

      const playPromise = video.play();
      if (playPromise !== undefined) {
        playPromise.then(() => {
          console.log(`[Video] Playing door ${currentDoorId} video successfully.`);
        }).catch(err => {
          if (signal.aborted || !isPlaying || hasOpened) return;
          console.warn('[Video] Initial play promise rejected, setting up canplay retry:', err);
          
          const onCanPlay = () => {
            if (signal.aborted || !isPlaying || hasOpened) return;
            video.removeEventListener('canplay', onCanPlay);
            video.removeEventListener('loadeddata', onCanPlay);
            if (video.readyState >= 1) {
              try { video.currentTime = 0; } catch(e){}
            }
            video.play().then(() => {
              console.log(`[Video] Playing door ${currentDoorId} video after canplay retry.`);
            }).catch(err2 => {
              if (signal.aborted || !isPlaying || hasOpened) return;
              console.warn('[Video] Retry failed, triggering reveal fallback:', err2);
              revealInvitationContent();
            });
          };

          video.addEventListener('canplay', onCanPlay, { once: true, signal });
          video.addEventListener('loadeddata', onCanPlay, { once: true, signal });

          // Safety timeout if media fails to load entirely
          setTimeout(() => {
            if (!signal.aborted && isPlaying && !hasOpened && video.paused) {
              console.warn('[Video] Safety timeout reached, revealing invitation content.');
              revealInvitationContent();
            }
          }, 2500);
        });
      }
    }
  }

  // Forward desktop wheel scrolling to content-scrollable container once revealed
  const contentScrollable = document.getElementById('contentScrollable');
  window.addEventListener('wheel', (e) => {
    if (hasOpened && contentScrollable && !contentScrollable.contains(e.target) && !document.body.classList.contains("studio-open") && !document.querySelector("dialog[open]")) {
      contentScrollable.scrollTop += e.deltaY;
    }
  }, { passive: true });

  // --- Video Event Listeners ---
  video.addEventListener('timeupdate', () => {
    // Extended video playback duration (+2 seconds longer before revealing card)
    const dur = video.duration || 7.0;
    const revealThreshold = Math.min(8.0, dur - 0.2); // Plays almost full video duration (+2s longer)

    // Reveal floating sky lanterns
    if (video.currentTime >= Math.max(1.0, revealThreshold - 2.5)) {
      const lanternsContainer = document.getElementById('lanternsContainer');
      if (lanternsContainer) lanternsContainer.classList.add('revealed');
    }

    // Drive the delicate gold progress hairline beneath the skip cue.
    if (skipOpening && !skipOpening.hidden && Number.isFinite(video.duration) && video.duration > 0) {
      const progress = Math.max(0, Math.min(1, video.currentTime / video.duration));
      skipOpening.style.setProperty('--skip-progress', progress.toFixed(3));
    }

    // Blend over the moving final frames. The ended handler holds the last
    // frame in place for the remainder of the dissolve, including short films.
    if (isPlaying && !hasOpened && !video.seeking && !skipOpening.hidden &&
        stationery.matches('[data-layout="cinematic"][data-matched]') &&
        Number.isFinite(video.duration) && video.currentTime >= letteringStart(currentDoorId, video.duration) &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      revealInvitationContent(true);
      return;
    }
    // Trigger fade-in reveal starting after extended video time
    if (!hasOpened && (video.ended || (!usesCinematicFrame() && video.currentTime >= revealThreshold))) {
      revealInvitationContent();
    }
  });

  video.addEventListener('ended', () => {
    if (!hasOpened && isPlaying) revealInvitationContent();
    else if (hasOpened && stationery.classList.contains('film-dissolve')) freezeFinalFrame();
  });

  // --- Reset & Replay ---
  function resetDoorState() {
    playback?.abort();
    stationery.classList.remove('film-dissolve');
    clearTimeout(skipTimer);
    video.removeEventListener('seeked', finishSkip);
    if (skipOpening) skipOpening.hidden = true;
    isPlaying = false;
    hasOpened = false;
    if (insideToggle.parentElement.matches('.invitation-wrapper')) document.getElementById('pauseGallery').before(insideToggle);
    insideToggle.textContent = 'View inside';
    insideToggle.setAttribute('aria-pressed', 'false');
    hasScratchedCleared = false;
    dragCount = 0;
    scratchCanvas.classList.remove('fade-out');
    if (scratchHint) scratchHint.style.opacity = '';
    quickRevealBtn.style.display = '';
    stopAllAudio();
    
    if (video) {
      video.pause();
      video.currentTime = 0;
      video.classList.remove('playing');
    }
    
    staticCanvas.classList.remove('active');
    contentScrollable.scrollTop = 0;
    invitationOverlay.classList.remove('revealed');
    
    const lanternsContainer = document.getElementById('lanternsContainer');
    if (lanternsContainer) lanternsContainer.classList.remove('revealed');

    const landingFloatingCta = document.getElementById('landingFloatingCta');
    if (landingFloatingCta) landingFloatingCta.classList.remove('visible');

    // A quick preview can start before the previous transition finishes.
    invitationOverlay.classList.add('hidden');
    posterImg.classList.remove('fade-out');
    tapOverlay.classList.remove('fade-out');
    heroMotion?.schedule();
  }

  // --- Door Selector Logic ---
  function switchDoorStyle(doorId, source = 'restore') {
    doorId = String(doorId);
    if (currentDoorId === doorId) return;
    if (!getDoorById(doorId)) {
      console.warn(`[Door] Unknown door style ${doorId}, keeping ${currentDoorId}.`);
      return;
    }

    const blendCover = source === 'editor' && !hasOpened;
    heroMotion?.reset();
    const previousDoorId = currentDoorId;
    currentDoorId = doorId;
    syncStationery();
    if (isStudioHost && !publishedInvitation) {
      if (source !== 'autoplay') recentDesigns?.(doorId, source !== 'restore', source === 'editor' ? previousDoorId : null);
      designAttribution.selected_design = doorId;
      if (source !== 'restore' && source !== 'autoplay') {
        try { sessionStorage.setItem(designStorageKey, doorId); } catch {}
        if (personalized && !correctingInvitation) {
          try { localStorage.setItem('inviteStoryProgress', JSON.stringify(getClientConfigObject())); } catch {}
        }
        captureAmplitudeEvent('design_changed', { selection_source: source, selected_design: ['1', '2', '3', '4', '6'].includes(doorId) ? doorId : 'custom' });
        trackAnalyticsEvent('design_changed', { selection_source: source });
      }
    }
    // Passive previews use the already cached thumbnail. Load the matching
    // film on tap, without recording an automatic pass as a user selection.
    if (source === 'autoplay') {
      posterImg.src = doorThumbSrc(getDoorById(doorId));
      video.preload = 'none';
      video.poster = posterImg.src;
      videoSource.src = video.src = doorVideoUrl(doorId);
      markActiveDoorCard();
      renderHeroFan();
      return;
    }
    resetDoorState();

    // Update Poster & Video source
    const posterPath = doorPosterUrl(doorId);
    const videoPath = doorVideoUrl(doorId);

    if (posterImg) changeCover(posterImg, posterPath, blendCover);
    if (videoSource) videoSource.src = videoPath;
    if (video) {
      video.poster = posterPath;
      video.src = videoPath;
      video.preload = 'auto';
      video.muted = true;
      video.load();
    }

    console.log(`[Door] Switched to door style ${doorId}: ${videoPath}`);
    trackAnalyticsEvent('door_selected', { door_type: /^\d+$/.test(doorId) ? `built_in_${doorId}` : 'custom' });
    trackMetaCustomEvent('DoorSelected', { content_category: 'diy', door_type: /^\d+$/.test(doorId) ? `built_in_${doorId}` : 'custom' });

    // Update active highlight in studio grid
    markActiveDoorCard();
    renderHeroFan();

    updateExportConfigJson();
  }

  // --- 3D Perspective Door Card Fan flanking the live center card on the landing hero ---
  function renderHeroFan() {
    if (!isStudioHost || bootstrappedInvitation) return;
    const wrapper = document.querySelector('.invitation-wrapper');
    const center = document.getElementById('invitationContainer');
    if (!wrapper || !center || !Array.isArray(doorLibrary) || doorLibrary.length < 3) return;
    wrapper.querySelectorAll('.hero-fan-card').forEach((node) => node.remove());
    const orderedDoors = switcherDoors();
    const activeIndex = Math.max(0, orderedDoors.findIndex((d) => String(d.id) === String(currentDoorId)));
    const total = doorLibrary.length;
    const radius = Math.min(4, Math.floor(total / 2));
    const offsets = Array.from({ length: radius * 2 + 1 }, (_, i) => i - radius);
    const used = new Set([String(currentDoorId)]);
    for (const offset of offsets) {
      const door = orderedDoors[((activeIndex + offset) % total + total) % total];
      if (!door || used.has(String(door.id))) continue;
      used.add(String(door.id));
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'hero-fan-card';
      card.dataset.fanPos = String(offset);
      card.style.setProperty('--slot', offset);
      if (offset < 0 || offset > 2) card.tabIndex = -1;
      card.setAttribute('aria-label', `Preview ${door.title || 'design'}`);
      const img = document.createElement('img');
      img.src = door.thumbUrl || door.posterUrl;
      img.alt = door.title || 'Invitation design';
      img.decoding = 'async';
      img.loading = 'eager';
      card.append(img);
      card.addEventListener('click', () => {
        if (offset === 1 && heroMotion) heroMotion.next();
        else chooseLandingDesign(String(door.id), 'hero_fan');
      });
      if (offset < 0) wrapper.insertBefore(card, center);
      else wrapper.append(card);
    }
    heroMotion?.schedule();
  }

  // Use one canonical click gesture. Android emits touchstart before click; trying
  // audio on both can consume the first attempt and prevent a valid click retry.
  if (tapOverlay) {
    tapOverlay.addEventListener('click', openDoorInvitation);
  }
  if (posterImg) {
    posterImg.addEventListener('click', openDoorInvitation);
  }
  const mediaStageEl = document.getElementById('mediaStage');
  if (mediaStageEl) {
    mediaStageEl.addEventListener('click', openDoorInvitation);
  }

  if (replayBtn) replayBtn.addEventListener('click', () => {
    trackAnalyticsEvent('invitation_replayed');
    transitionHero(resetDoorState);
  });

  // --- Visual Studio Dashboard Controls ---
  let studioWalkthrough = null;
  const studioDashboard = document.getElementById('studioDashboard');
  const openStudioBtn = document.getElementById('openStudioBtn');
  const closeStudioBtn = document.getElementById('closeStudioBtn');
  const toggleClientModeBtn = document.getElementById('toggleClientModeBtn');
  const exitClientModeBtn = document.getElementById('exitClientModeBtn');
  const exportClientModeBtn = document.getElementById('exportClientModeBtn');

  function openStudioDashboard() {
    if (!studioDashboard) return;
    document.body.classList.add('invitation-experienced');
    studioDashboard.classList.remove('hidden');
    recordAmplitudeStep();
    document.body.classList.add('studio-open');
    if (openStudioBtn) openStudioBtn.classList.add('active');
    studioWalkthrough?.onOpen();
  }

  function closeStudioDashboard() {
    studioWalkthrough?.stop();
    if (!studioDashboard) return;
    studioDashboard.classList.add('hidden');
    document.body.classList.remove('studio-open');
    if (openStudioBtn) openStudioBtn.classList.remove('active');
  }

  let personalized = false;
  function refreshLandingCopy() {
    if (!isStudioHost || bootstrappedInvitation) return;
    const heading = document.querySelector('.creation-intro h1');
    heading.querySelector('span').textContent = personalized ? 'Your story,' : 'Before they arrive,';
    heading.querySelector('em').textContent = personalized ? 'ready to open.' : 'make them feel it.';
    document.getElementById('samplePreviewLabel').hidden = personalized;
    document.querySelector('#openStudioBtn span:last-child').textContent = personalized ? (document.getElementById('smartDatePicker').value ? 'Edit invitation' : 'Add event details') : 'Make mine →';
    document.querySelector('.cta-title').textContent = personalized ? 'Continue personalising →' : 'Create your invitation →';
    document.getElementById('valueCreateBtn').textContent = personalized ? 'Continue personalising →' : 'Create your invitation →';
    document.getElementById('browseDesignsBtn').textContent = document.body.classList.contains('has-design-switcher') ? 'View all designs' : (personalized ? 'Change design →' : 'Browse designs →');
  }
  let isFreshDemo = false;
  const quickDialog = document.getElementById('quickStartDialog');
  const quickForm = document.getElementById('quickStartForm');
  let quickReturnFocus = null;
  function showQuickStart(source = 'header') {
    if (!isStudioHost || publishedInvitation) return;
    quickReturnFocus = document.activeElement;
    trackAnalyticsEvent('create_clicked', { source });
    document.getElementById('quickYourName').value = personalized ? document.getElementById('inputGroom').value : '';
    document.getElementById('quickPartnerName').value = personalized ? document.getElementById('inputBride').value : '';
    quickDialog.showModal();
    trackAnalyticsEvent('builder_started');
    document.getElementById('quickYourName').focus();
  }
  function showPersonalPreview() {
    closeStudioDashboard();
    updateLiveDetails();
    resetDoorState();
    document.body.classList.add('personal-preview');
    refreshLandingCopy();
    document.querySelector('.cta-badge').textContent = 'Free to create & preview';
    document.querySelector('.invitation-wrapper').scrollIntoView({ behavior: 'smooth', block: 'start' });
    requestAnimationFrame(() => trackAnalyticsEvent('personalized_preview_viewed'));
  }
  // Assigned once the editor is ready; clicks before then use the full editor.
  let essentialsFlow = null;
  function openFullEditor({ track = true } = {}) {
    document.body.classList.remove('personal-preview', 'editor-details-preview');
    essentialsFlow?.refresh();
    openStudioDashboard();
    activateStudioTab('tabDetails');
    if (track) trackAnalyticsEvent('continue_personalizing');
  }
  const desktopEditor = window.matchMedia('(min-width: 960px)');
  function openDesktopDetails() {
    showInvitationForEditing();
    openFullEditor({ track: false });
    builderUI.select('details', { reset: true });
    document.getElementById('trayVenue').open = true;
    const missing = document.getElementById('nextMissing');
    const focusTarget = missing.hidden ? null : document.getElementById(missing.dataset.field);
    (focusTarget || document.querySelector('[data-builder-view="details"]')).focus({ preventScroll: true });
  }

  function continuePersonalizing() {
    if (!essentialsFlow || correctingInvitation || publishedInvitation) { openFullEditor(); return; }
    trackAnalyticsEvent('continue_personalizing');
    if (desktopEditor.matches) openDesktopDetails();
    else essentialsFlow.open({ source: 'cta' });
  }
  quickDialog?.addEventListener('close', () => quickReturnFocus?.focus({ preventScroll: true }));
  document.getElementById('closeQuickStart')?.addEventListener('click', () => quickDialog.close());
  let quickSelectedPack = { classic: 'classic', romantic: 'romantic', formal: 'formal', modern: 'modern' }[new URLSearchParams(window.location.search).get('demo')] || 'modern';
  function syncQuickTraditionPills() {
    document.querySelectorAll('.quick-tradition-pill').forEach((pill) => {
      pill.setAttribute('aria-pressed', String(pill.dataset.quickPack === quickSelectedPack));
    });
  }
  syncQuickTraditionPills();
  document.querySelectorAll('.quick-tradition-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      quickSelectedPack = pill.dataset.quickPack || 'modern';
      syncQuickTraditionPills();
    });
  });
  document.getElementById('quickAutofillBtn')?.addEventListener('click', () => {
    quickDialog.close();
    openImportEditor();
  });
  quickForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    const yourName = document.getElementById('quickYourName');
    const partnerName = document.getElementById('quickPartnerName');
    for (const field of [yourName, partnerName]) {
      field.setCustomValidity(field.value.trim() ? '' : 'Please enter a name.');
      if (!field.reportValidity()) return;
    }
    if (isFreshDemo && !correctingInvitation) startFreshInvitation();
    personalized = true;
    applyWordingPreset(quickSelectedPack);
    document.getElementById('inputGroom').value = yourName.value.trim();
    document.getElementById('inputBride').value = partnerName.value.trim();
    refreshLandingCopy();
    trackAnalyticsEvent('names_completed');
    updateLiveDetails();
    updateSlugSuggestionText();
    try {
      localStorage.setItem('inviteStoryProgress', JSON.stringify(getClientConfigObject()));
    } catch { /* Preview still works with storage disabled. */ }
    scheduleCloudSave();
    quickDialog.close();
    showPersonalPreview();
  });
  quickForm?.addEventListener('input', event => event.target.setCustomValidity?.(''));
  openStudioBtn?.addEventListener('click', () => {
    if (!studioDashboard.classList.contains('hidden')) closeStudioDashboard();
    else if (personalized) continuePersonalizing();
    else showQuickStart('header');
  });
  closeStudioBtn?.addEventListener('click', closeStudioDashboard);
  document.getElementById('floatingCreateBtn')?.addEventListener('click', () => {
    if (personalized) continuePersonalizing();
    else showQuickStart('floating');
  });
  const valueCreateBtn = document.getElementById('valueCreateBtn');
  valueCreateBtn?.addEventListener('click', () => personalized ? continuePersonalizing() : showQuickStart('value'));
  const includedValueSection = document.querySelector('.included-value');
  if (includedValueSection && isStudioHost && !bootstrappedInvitation) {
    // Place preview actions immediately after the artwork so they cannot cover it.
    includedValueSection.before(document.getElementById('landingFloatingCta'));
    setupCollectionMotion(includedValueSection);
  }
  document.getElementById('editQuickNames')?.addEventListener('click', () => showQuickStart('edit_names'));
  document.getElementById('journeyPreview')?.addEventListener('click', showPersonalPreview);
  document.getElementById('previewEssentialsBtn')?.addEventListener('click', previewEditorDetails);
  const editingHelp = document.getElementById('editingHelpDialog');
  let editingHelpReturnFocus = null;
  for (const id of ['landingEditPurchased', 'includedEditPurchased', 'successEditingHelp']) document.getElementById(id)?.addEventListener('click', () => {
    editingHelpReturnFocus = document.activeElement;
    editingHelp.showModal();
    trackAnalyticsEvent('editing_help_viewed', { source: id === 'successEditingHelp' ? 'purchase_success' : 'landing' });
  });
  document.getElementById('closeEditingHelp')?.addEventListener('click', () => editingHelp.close());
  editingHelp?.addEventListener('close', () => editingHelpReturnFocus?.focus({ preventScroll: true }));
  function showClientAccess(email = '') {
    const access = document.getElementById('customerAccess');
    const card = document.getElementById('accountCard');
    const origin = card.parentElement;
    const field = document.getElementById('accountEmail');
    const heading = document.getElementById('accessTitle');
    const hint = access.querySelector('p');
    const originalHint = hint.textContent;
    if (email) {
      access.dataset.checkout = 'true';
      heading.textContent = 'Verify your email';
      hint.textContent = 'Sign in to receive your invitation link and receipt. You’ll review the payment next.';
      field.value = email;
    }
    setAccountMessage('');
    document.getElementById('accountOtp').value = '';
    document.getElementById('otpVerifyForm').classList.add('hidden');
    access.append(card);
    access.addEventListener('close', () => {
      origin.append(card);
      delete access.dataset.checkout;
      heading.textContent = 'Sign in';
      hint.textContent = originalHint;
    }, { once: true });
    access.showModal();
    ensureAccountGoogleButton();
    field.focus();
  }

  document.getElementById('paperLogin').addEventListener('click', () => document.getElementById('startPaidEditing').click());
  document.getElementById('startPaidEditing')?.addEventListener('click', () => {
    editingHelp.close();
    if (!signedInClient) {
      showClientAccess();
      trackAnalyticsEvent('paid_editing_started');
      return;
    }
    openStudioDashboard();
    document.getElementById('editExistingInvitationBtn')?.click();
    trackAnalyticsEvent('paid_editing_started');
  });
  document.querySelectorAll('[data-support-channel]').forEach((link) => link.addEventListener('click', () => {
    trackAnalyticsEvent('support_click', { placement: 'home_value', channel: link.dataset.supportChannel });
  }));

  const faqDialog = document.getElementById('faqDialog');
  const faqDialogContent = document.getElementById('faqDialogContent');
  const homeFaqList = document.querySelector('.home-faq-list');
  let faqReturnFocus = null;
  function openFaqDialog() {
    if (!faqDialog || !faqDialogContent || !homeFaqList) return;
    faqReturnFocus = document.activeElement;
    faqDialogContent.replaceChildren(homeFaqList.cloneNode(true));
    if (!faqDialog.open) faqDialog.showModal();
    trackAnalyticsEvent('faq_opened', { placement: 'studio' });
  }
  document.getElementById('studioFaqBtn')?.addEventListener('click', openFaqDialog);
  document.getElementById('closeFaqDialog')?.addEventListener('click', () => faqDialog?.close());
  faqDialog?.addEventListener('close', () => faqReturnFocus?.focus({ preventScroll: true }));

  const designGallery = document.getElementById('designGallery');
  const DESIGN_CATEGORIES = [
    { key: 'door', title: 'Doors & arches', description: 'A cinematic entrance that opens into your story.' },
    { key: 'envelope', title: 'Envelopes & wax seals', description: 'Classic invitation reveals with a tactile finish.' },
    { key: 'window', title: 'Windows & jharokhas', description: 'A graceful view into your celebration.' },
    { key: 'curtain', title: 'Curtains & drapes', description: 'A theatrical reveal for a grand first impression.' },
    { key: 'special', title: 'Special reveals', description: 'Distinctive openings that do things differently.' }
  ];
  let galleryReturnFocus = null;
  let amplitudeLandingViewed = false;
  let amplitudeDesignLandingViewed = false;
  let amplitudeGalleryViewed = false;
  let currentGalleryType = 'all';
  setAmplitudeContextProvider(() => {
    const source = (new URLSearchParams(location.search).get('utm_source') || '').toLowerCase();
    return {
      acquisition_channel: ['facebook', 'fb', 'instagram', 'ig', 'meta'].includes(source) ? 'meta'
        : ['google', 'adwords'].includes(source) ? 'google' : source === 'whatsapp' ? 'whatsapp' : source ? 'other' : 'direct',
      selected_design: ['1', '2', '3', '4', '6'].includes(currentDoorId) ? currentDoorId : 'custom',
      payment_provider: publishSettings.provider, currency: publishSettings.currency,
      validity_months: selectedValidityMonths(), discount_applied: Boolean(appliedCouponCode),
      occasion_type: inferOccasion(getClientConfigObject()).type
    };
  });
  function recordCurrentAmplitudeExposure() {
    const state = getAmplitudeState();
    if (!state.available || !state.consent || state.blocked || document.visibilityState === 'hidden') return;
    if (designGallery?.open) {
      if (!amplitudeGalleryViewed) {
        captureAmplitudeEvent('design_gallery_viewed', { gallery_type: currentGalleryType });
        amplitudeGalleryViewed = true;
      }
      return;
    }
    if (!studioDashboard?.classList.contains('hidden') || document.querySelector('dialog[open]')
      || document.body.classList.contains('client-mode') || document.body.classList.contains('personal-preview')) return;
    if (!amplitudeLandingViewed) {
      captureAmplitudeEvent('landing_viewed');
      amplitudeLandingViewed = true;
    }
    if (!amplitudeDesignLandingViewed && (designEntry.advertisedId || designEntry.collection.length)) {
      captureAmplitudeEvent('design_landing_viewed');
      amplitudeDesignLandingViewed = true;
    }
  }
  document.addEventListener('visibilitychange', recordCurrentAmplitudeExposure);
  // Record the view visible now when collection becomes eligible, never old actions.
  onAmplitudeStateChange(state => {
    if (!state.available || !state.consent || state.blocked) return;
    recordCurrentAmplitudeExposure(); recordAmplitudeStep();
  });
  function openDesignGallery(collectionOnly = false) {
    if (!isStudioHost || publishedInvitation || document.body.classList.contains('client-mode')) return;
    galleryReturnFocus = document.activeElement;
    const galleryIds = collectionOnly && designEntry.collection.length ? designEntry.collection : ids;
    const catalog = document.getElementById('campaignDesignGrid');
    const galleryDoors = galleryIds.map(getDoorById).filter(Boolean);
    catalog.replaceChildren();
    for (const category of DESIGN_CATEGORIES) {
      const categoryDoors = galleryDoors.filter((door) => (door.category || 'door') === category.key);
      if (!categoryDoors.length) continue;

      const section = document.createElement('section');
      section.className = 'design-category-section';
      const headingId = `design-category-${category.key}`;
      const header = document.createElement('div');
      header.className = 'design-category-header';
      const headingGroup = document.createElement('div');
      const heading = document.createElement('h3');
      heading.id = headingId;
      heading.textContent = category.title;
      const description = document.createElement('p');
      description.textContent = category.description;
      headingGroup.append(heading, description);
      const count = document.createElement('span');
      count.className = 'design-category-count';
      count.textContent = `${categoryDoors.length} ${categoryDoors.length === 1 ? 'style' : 'styles'}`;
      header.append(headingGroup, count);

      const rail = document.createElement('div');
      rail.className = 'design-category-rail';
      rail.setAttribute('aria-labelledby', headingId);
      for (const door of categoryDoors) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'design-gallery-card';
        button.dataset.design = door.id;
        button.setAttribute('aria-pressed', String(currentDoorId === door.id));
        button.setAttribute('aria-label', `${door.title || `Design ${door.id}`}${currentDoorId === door.id ? ', currently selected' : ''}`);
        const image = document.createElement('img');
        image.src = doorThumbSrc(door);
        image.alt = '';
        image.loading = 'lazy';
        const title = document.createElement('span');
        title.textContent = door.title || `Design ${door.id}`;
        const showInside = hasOpened && inviteLayout === 'cinematic' && !door.hasCustomVideo && Object.hasOwn(editions, door.id);
        const preview = showInside ? galleryInterior(door, document.getElementById('vellumMonogram').textContent) : image;
        button.append(preview, title);
        rail.append(button);
      }
      section.append(header, rail);
      catalog.append(section);
    }
    document.getElementById('showEveryDesignBtn').hidden = !collectionOnly;
    currentGalleryType = collectionOnly ? 'ad_collection' : 'all';
    amplitudeGalleryViewed = false;
    if (!designGallery.open) designGallery.showModal();
    trackAnalyticsEvent('design_gallery_viewed', { gallery_type: collectionOnly ? 'ad_collection' : 'all' });
    recordCurrentAmplitudeExposure();
  }
  const comparison = document.getElementById('compareFormats');
  comparison.addEventListener('click', () => {
    const expanded = comparison.getAttribute('aria-expanded') === 'true';
    comparison.setAttribute('aria-expanded', String(!expanded));
    comparison.textContent = expanded ? 'Compare print, video and digital' : 'Hide comparison';
  });
  document.querySelectorAll('.home-faq-list details').forEach(item => item.name = 'homeQuestions');
  const menu = document.getElementById('paperMenu');
  function setMenu(open) {
    menu.setAttribute('aria-expanded', String(open));
    menu.setAttribute('aria-label', open ? 'Close menu' : 'Menu');
  }
  const closeMenu = () => setMenu(false);
  menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('click', event => {
    if (!menu.contains(event.target)) closeMenu();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
      closeMenu();
      menu.focus();
    }
  });
  document.getElementById('collectionLink')?.addEventListener('click', () => openDesignGallery(false));
  document.getElementById('browseDesignsBtn')?.addEventListener('click', () => openDesignGallery(Boolean(designEntry.collection.length)));
  document.getElementById('showEveryDesignBtn')?.addEventListener('click', () => openDesignGallery(false));
  document.getElementById('closeDesignGallery')?.addEventListener('click', () => designGallery.close());
  designGallery?.addEventListener('close', () => galleryReturnFocus?.focus({ preventScroll: true }));
  document.getElementById('campaignDesignGrid')?.addEventListener('click', event => {
    const button = event.target.closest('button[data-design]');
    if (!button) return;
    chooseLandingDesign(button.dataset.design, 'gallery');
    designGallery.close();
    if (personalized) scheduleCloudSave();
    document.querySelector('.invitation-wrapper').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  const designSwitcher = document.getElementById('designSwitcher');
  const designSwitcherRail = document.getElementById('designSwitcherRail');
  const switcherEnabled = Boolean(designSwitcher && isStudioHost && !publishedInvitation
    && !document.body.classList.contains('client-mode') && doorLibrary.length > 1);
  document.body.classList.toggle('has-design-switcher', switcherEnabled);
  function chooseLandingDesign(doorId, source) {
    if (doorId === currentDoorId) return;
    if (source === 'autoplay') { switchDoorStyle(doorId, source); return; }
    const comparing = hasOpened && stationery.hasAttribute('data-matched');
    switchDoorStyle(doorId, source);
    if (comparing && stationery.hasAttribute('data-matched') && inviteLayout === 'cinematic') previewInside();
    if (personalized) scheduleCloudSave();
  }
  function stepDesign(offset, source) {
    const doors = switcherDoors();
    const position = Math.max(0, doors.findIndex(door => String(door.id) === currentDoorId));
    const next = doors[(position + offset + doors.length) % doors.length];
    if (next) chooseLandingDesign(String(next.id), source);
  }
  function previewInside() {
    heroMotion?.reset();
    video.pause();
    document.body.classList.add('invitation-experienced');
    tapOverlay.classList.add('fade-out');
    revealInvitationContent();
  }
  if (switcherEnabled) {
    insideToggle.hidden = false;
    insideToggle.addEventListener('click', () => {
      transitionHero(hasOpened || isPlaying ? resetDoorState : previewInside);
    });
    const doors = switcherDoors();
    const filters = document.getElementById('openingFilters');
    const category = document.getElementById('openingCategory');
    category.onchange = () => filters.children[category.selectedIndex].click();
    const categories = DESIGN_CATEGORIES.filter(({ key }) =>
      doors.some(door => (door.category || 'door') === key));
    const featured = categories.map(({ key }) => doors.find(door => (door.category || 'door') === key));
    for (const { key, title } of [{ key: 'featured', title: 'Featured' }, ...categories]) {
      const filter = document.createElement('button');
      filter.type = 'button';
      filter.textContent = title;
      category.add(new Option(title, key));
      filter.setAttribute('aria-pressed', String(key === 'featured'));
      filter.addEventListener('click', () => {
        if (filter.getAttribute('aria-pressed') === 'true') return;
        category.value = key;
        for (const chip of filters.children) chip.setAttribute('aria-pressed', String(chip === filter));
        let count = 0;
        for (const card of designSwitcherRail.children) {
          card.hidden = key === 'featured' ? !card.hasAttribute('data-featured') : card.dataset.category !== key;
          if (!card.hidden) count++;
        }
        document.getElementById('filterResult').textContent = `${title} · ${count} ${count === 1 ? 'design' : 'designs'}`;
        emphasize(designSwitcherRail);
      });
      filters.append(filter);
    }
    for (const door of doors) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'design-switcher-card';
      button.dataset.design = String(door.id);
      const label = REVEAL_CATEGORY_LABELS[door.category || 'door'] || 'Design';
      button.setAttribute('aria-label', `${door.title || `Design ${door.id}`} (${label})`);
      const image = document.createElement('img');
      image.src = doorThumbSrc(door);
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      button.title = door.title;
      button.dataset.category = door.category || 'door';
      button.toggleAttribute('data-featured', featured.includes(door));
      button.hidden = !featured.includes(door);
      const name = document.createElement('strong');
      name.textContent = button.title;
      const type = document.createElement('small');
      type.textContent = label;
      button.append(image, name, type);
      designSwitcherRail.append(button);
    }
    const seeAll = document.getElementById('browseDesignsBtn');
    seeAll.classList.add('design-switcher-all');
    seeAll.textContent = 'View all designs';
    designSwitcher.append(seeAll);
    designSwitcher.hidden = false;
    for (const id of ['prevDesignBtn', 'nextDesignBtn']) document.getElementById(id).hidden = false;
    designSwitcherRail.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-design]');
      if (!button) return;
      chooseLandingDesign(button.dataset.design, 'landing_rail');
      document.querySelector('.invitation-wrapper').scrollIntoView({
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        block: 'center'
      });
    });
    const fan = document.querySelector('.invitation-wrapper');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const pause = document.getElementById('pauseGallery');
    const canBrowse = () => !isPlaying && !hasOpened &&
      document.body.matches('.builder-landing:not(.studio-open):not(.client-mode):not(.personal-preview):not(.essentials-open)');
    let paused = Boolean(draftDoorId || designEntry.advertisedId || designEntry.collection.length);
    let visible = false;
    let hovering = false;
    let drag = null;
    let phase = 0;
    let frame = 0;
    let resumeAt = performance.now() + 3400;
    let settling;
    let suppressClick = false;

    // Give each accent a single quiet interval between automatic card changes.
    const accents = ['prompt', 'seal', 'sprig', 'shadow', 'still', 'still'];
    let accentIndex = 0;
    function showAccent() {
      if (paused || reduced.matches || !canBrowse() || document.hidden || personalized) return;
      document.body.dataset.heroAccent = accents[accentIndex];
      accentIndex = (accentIndex + 1) % accents.length;
    }

    // A single offset moves the stack, including the incoming and departing cards.
    function paintFan(value) {
      phase = value;
      fan.style.setProperty('--phase', value);
    }

    function resetFan() {
      delete document.body.dataset.heroAccent;
      cancelAnimationFrame(frame);
      frame = phase = 0;
      settling = drag = null;
      fan.style.removeProperty('--phase');
      fan.classList.remove('fan-moving');
    }

    function autoReady() {
      return doors.length >= 3 && visible && !document.hidden && canBrowse() && !personalized && !paused && !hovering &&
        !reduced.matches && !drag && !fan.matches(':focus-within') && !document.querySelector('dialog[open]');
    }

    function scheduleFan() {
      if (!frame && visible && !document.hidden && (settling || autoReady())) frame = requestAnimationFrame(advanceFan);
    }

    function advanceFan(now) {
      frame = 0;
      if (!canBrowse()) { resetFan(); return; }

      if (settling) {
        const { start, from, target, source } = settling;
        const duration = source === 'autoplay' ? 880 : source === 'landing_swipe' ? 380 : 560;
        const t = Math.min(1, Math.max(0, now - start) / duration);
        const progress = source === 'landing_swipe' ? 1 - (1 - t) ** 3 : t * t * (3 - 2 * t);
        paintFan(from + (target - from) * progress);
        if (t === 1) {
          resetFan();
          if (target) {
            stepDesign(target, source);
            if (source === 'autoplay') showAccent();
            emphasize(document.getElementById('landingIntroHint'), [
              { opacity: .45, translate: (target * 6) + 'px 0' },
              { opacity: 1, translate: '0 0' }
            ]);
          }
        }
      } else if (autoReady() && now >= resumeAt) {
        // Hold each cover still long enough to read before sliding the next one in.
        settleFan(1, 'autoplay');
      } else if (!autoReady() && phase) {
        settleFan(0);
      }
      scheduleFan();
    }

    function settleFan(target, source) {
      if (reduced.matches || doors.length < 3 || !canBrowse() || !visible) {
        resetFan();
        if (target) stepDesign(target, source);
        return;
      }
      resumeAt = performance.now() + 4500;
      delete document.body.dataset.heroAccent;
      fan.classList.add('fan-moving');
      settling = { from: phase, target, source, start: performance.now() };
      scheduleFan();
    }

    function updatePause() {
      if (paused) delete document.body.dataset.heroAccent;
      pause.hidden = reduced.matches || doors.length < 3;
      pause.textContent = paused ? 'Play gallery' : 'Pause gallery';
      if (reduced.matches) resetFan();
      else scheduleFan();
    }
    pause.addEventListener('click', () => {
      paused = !paused;
      resumeAt = 0;
      updatePause();
    });
    reduced.addEventListener('change', updatePause);
    updatePause();

    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) resetFan();
      else scheduleFan();
    }).observe(fan);

    document.addEventListener('visibilitychange', () => document.hidden ? resetFan() : scheduleFan());
    document.addEventListener('close', scheduleFan, true);
    fan.addEventListener('pointerenter', event => { hovering = event.pointerType === 'mouse'; });
    fan.addEventListener('pointerleave', () => { hovering = false; scheduleFan(); });
    fan.addEventListener('focusout', () => requestAnimationFrame(scheduleFan));
    for (const [id, direction] of [['prevDesignBtn', -1], ['nextDesignBtn', 1]]) {
      document.getElementById(id).addEventListener('click', event => {
        event.stopPropagation();
        settleFan(direction, 'landing_arrow');
      });
    }

    // Leave vertical gestures to the page and track horizontal gestures across
    // the whole fan, not just the center poster.
    fan.addEventListener('pointerdown', event => {
      delete document.body.dataset.heroAccent;
      suppressClick = false;
      if (!event.isPrimary || event.button !== 0 || !canBrowse() || event.target.closest('.design-step-btn')) return;
      cancelAnimationFrame(frame);
      frame = 0;
      settling = null;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: phase };
    });
    fan.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      if (!suppressClick) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(event.clientY - drag.y)) return;
        suppressClick = true;
        fan.setPointerCapture(event.pointerId);
        fan.classList.add('fan-moving');
      }
      if (!reduced.matches && doors.length >= 3) paintFan(Math.max(-1, Math.min(1, drag.from - dx / stationery.offsetWidth)));
    });
    function endDrag(event) {
      if (!drag || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      drag = null;
      if (!suppressClick && !phase) { scheduleFan(); return; }
      const commit = suppressClick && event.type === 'pointerup' && Math.abs(dx) > 36;
      settleFan(commit ? -Math.sign(dx) : 0, 'landing_swipe');
    }
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    fan.addEventListener('click', event => {
      if (suppressClick && event.detail) { event.stopPropagation(); event.preventDefault(); }
      else if (!event.target.closest('.design-step-btn, #mediaStage, #tapOverlay')) resetFan();
    }, true);
    fan.addEventListener('dragstart', event => { if (canBrowse()) event.preventDefault(); });
    heroMotion = { reset: resetFan, introduce: showAccent, next: () => settleFan(1, 'hero_fan'), schedule() {
      resumeAt = performance.now() + 3400;
      scheduleFan();
    } };
    syncDesignSwitcher({ scroll: false });
    requestAnimationFrame(() => syncDesignSwitcher());
  }

  // Toggle Client Mode Button Handler
  let previewScrollTop = 0;
  let previewReturnFocus = null;
  function toggleClientMode() {
    if (!document.body.classList.contains('client-mode')) {
      previewScrollTop = document.querySelector('.studio-tab-content-container')?.scrollTop || 0;
      previewReturnFocus = document.activeElement;
      updateLiveDetails();
      resetDoorState();
    }
    document.body.classList.toggle('client-mode');
    const isClientMode = document.body.classList.contains('client-mode');
    trackAnalyticsEvent('guest_preview_toggled', { state: isClientMode ? 'opened' : 'closed' });
    if (isClientMode) {
      closeStudioDashboard();
      if (exitClientModeBtn) exitClientModeBtn.classList.remove('hidden');
      if (toggleClientModeBtn) toggleClientModeBtn.classList.add('hidden');
      if (openStudioBtn) openStudioBtn.classList.add('hidden');
    } else {
      openStudioDashboard();
      if (exitClientModeBtn) exitClientModeBtn.classList.add('hidden');
      if (toggleClientModeBtn) toggleClientModeBtn.classList.remove('hidden');
      if (openStudioBtn) openStudioBtn.classList.remove('hidden');
      restorePreviewPosition();
    }
  }

  function restorePreviewPosition() {
    stopAllAudio();
    requestAnimationFrame(() => {
      const scroller = document.querySelector('.studio-tab-content-container');
      if (scroller) scroller.scrollTop = previewScrollTop;
      previewReturnFocus?.focus({ preventScroll: true });
    });
  }
  document.getElementById('studioPreviewBtn')?.addEventListener('click', toggleClientMode);
  document.getElementById('paidPreviewBtn')?.addEventListener('click', toggleClientMode);
  document.getElementById('reviewPreviewBtn')?.addEventListener('click', toggleClientMode);
  if (exitClientModeBtn) exitClientModeBtn.textContent = '← Back to editing';

  if (exitClientModeBtn) {
    exitClientModeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      document.body.classList.remove('client-mode');
      openStudioDashboard();
      exitClientModeBtn.classList.add('hidden');
      if (toggleClientModeBtn) toggleClientModeBtn.classList.remove('hidden');
      if (openStudioBtn) openStudioBtn.classList.remove('hidden');
      restorePreviewPosition();
      trackAnalyticsEvent('guest_preview_toggled', { state: 'closed' });
    });
  }

  if (toggleClientModeBtn) toggleClientModeBtn.addEventListener('click', toggleClientMode);
  if (exportClientModeBtn) exportClientModeBtn.addEventListener('click', toggleClientMode);

  // --- Draggable Studio Dashboard Panel Engine ---
  const studioCard = document.querySelector('.studio-dashboard-card');
  const studioHeader = document.getElementById('studioHeader');
  let isDragging = false;
  let offsetX = 0;
  let offsetY = 0;

  if (studioHeader && studioCard) {
    studioHeader.addEventListener('mousedown', (e) => {
      if (desktopEditor.matches || window.matchMedia('(max-width: 700px)').matches) return;
      if (e.target.closest('button, a, input')) return;

      isDragging = true;
      const rect = studioCard.getBoundingClientRect();
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;

      studioHeader.style.cursor = 'grabbing';
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      
      let left = e.clientX - offsetX;
      let top = e.clientY - offsetY;

      const maxLeft = window.innerWidth - studioCard.offsetWidth - 10;
      const maxTop = window.innerHeight - studioCard.offsetHeight - 10;

      left = Math.max(10, Math.min(left, maxLeft));
      top = Math.max(10, Math.min(top, maxTop));

      studioCard.style.left = `${left}px`;
      studioCard.style.top = `${top}px`;
    });

    document.addEventListener('mouseup', () => {
      if (isDragging) {
        isDragging = false;
        studioHeader.style.cursor = 'grab';
      }
    });
  }

  // --- Studio Navigation Tabs Switcher & Guided Step Navigation ---
  const tabBtns = document.querySelectorAll('.studio-tab-btn');
  const tabPanes = document.querySelectorAll('.studio-tab-pane');
  const builderUI = setupBuilderUI({
    onViewChange: recordAmplitudeStep,
    activateEditor: () => activateStudioTab('tabDetails', { preserveScroll: true }),
    getMusicLabel: () => selectedAudioFile || retainedCustomAudio ? 'Custom audio' : findWeddingTrack(selectedTrackId)?.title || 'No music'
  });
  document.getElementById('reviewEditDetails')?.addEventListener('click', () => {
    activateStudioTab('tabDetails');
    builderUI.select('details', { reset: true });
    document.getElementById('inputGroom').focus({ preventScroll: true });
  });

  essentialsFlow = setupEssentialsFlow({
    track: trackAnalyticsEvent,
    revealInvitation: () => {
      closeStudioDashboard();
      document.body.classList.remove('client-mode');
      showInvitationForEditing();
      document.querySelector('.invitation-wrapper')?.scrollIntoView({ block: 'start' });
    },
    onExit: () => essentialsFlow.refresh(),
    onAction: (action) => {
      if (action === 'preview') {
        document.body.classList.remove('editor-details-preview');
        essentialsFlow.refresh();
        resetDoorState();
        trackAnalyticsEvent('preview_opened');
        return;
      }
      openFullEditor({ track: false });
      if (action === 'design') builderUI.select('design', { reset: true });
      if (action === 'publish') activateStudioTab('tabPublish');
    }
  });

  // Transfer the current answer before switching from the mobile sheet.
  desktopEditor.addEventListener('change', () => {
    if (!desktopEditor.matches || !essentialsFlow?.isOpen()) return;
    essentialsFlow.close();
    openDesktopDetails();
  });

  // Follow the field being edited without scrolling the form or the page.
  const previewSections = {
    inputGroom: 'names', inputBride: 'names',
    smartDatePicker: 'date', smartTimePicker: 'date',
    inputVenue: 'venue', inputLocation: 'venue', inputMapUrl: 'venue',
    inputQuote: 'quote', inputQuoteAttribution: 'quote', inputDressCode: 'dressCode',
    inputDietaryNotes: 'guestNotes', showGuestNote: 'guestNotes', inputTagline: 'tagline', inputGreeting: 'greeting',
    inputOpeningLine: 'invocation', inputConnector: 'names', inputItineraryTitle: 'itinerary',
    inputRevealLabel: 'date', inputCalendarLabel: 'date', inputLocationLabel: 'venue',
    inputReplyStyle: 'actions', inputRsvpLabel: 'actions', inputReplayLabel: 'footer'
  };
  function followDesktopField(event) {
    if (!desktopEditor.matches || !document.body.classList.contains('studio-open')) return;
    const key = previewSections[event.target.id] || event.target.dataset.sectionTarget
      || (event.target.closest('#itineraryEditorList') && 'itinerary');
    if (!key && !event.target.closest('.note-row')) return;
    if (!hasOpened && event.target.closest('.story-panel')) previewInside();
    const note = event.target.closest('.note-row');
    if (note) {
      const rows = [...document.querySelectorAll('#guestNotesEditor .note-row')].filter(row => row.querySelector('textarea').value.trim() || row.querySelector('.note-title').value.trim());
      scrollToInvitationSection('guestNotes', false, document.getElementById('displayGuestNotes').children[rows.indexOf(note)]);
      return;
    }
    const row = event.target.closest('.itinerary-editor-item');
    const eventIndex = row && [...itineraryEditors()].filter(item =>
      [...item.querySelectorAll('[data-field]')].some(field => field.value.trim())).indexOf(row);
    scrollToInvitationSection(key, false, row && timelineWrapper.children[eventIndex]);
  }
  function scrollToInvitationSection(key, jump = false, target = null) {
    const section = target || contentScrollable.querySelector(`[data-section="${key}"]`);
    if (!section?.offsetHeight) return;
    const rect = section.getBoundingClientRect();
    const viewport = contentScrollable.getBoundingClientRect();
    if (!jump && rect.top >= viewport.top && rect.bottom <= viewport.bottom) return;
    contentScrollable.scrollBy({
      top: (rect.top - viewport.top - Math.max(0, (viewport.height - rect.height) / 2)) / (contentScrollable.currentCSSZoom || 1),
      behavior: jump || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }
  studioDashboard?.addEventListener('focusin', followDesktopField);
  // An empty venue becomes visible only after the first edit.
  studioDashboard?.addEventListener('input', event => {
    if (desktopEditor.matches && event.isTrusted) accentEdit(event.target.id, hasOpened);
    if (previewSections[event.target.id] === 'venue' || event.target.closest('.story-panel')) followDesktopField(event);
  });

  // Keep card placeholders in step with edits made in the full form or by import.
  for (const type of ['input', 'change']) document.getElementById('editorForm')?.addEventListener(type, () => essentialsFlow.refresh());

  function activateStudioTab(targetTabId, { preserveScroll = false } = {}) {
    if (!targetTabId) return;
    if (targetTabId === 'tabPublish' && !correctingInvitation && !pendingPayPal && !razorpayVerification && !validateEssentials()) return;
    const optionalPane = document.getElementById(targetTabId);
    if (optionalPane?.matches('.personalise-option')) {
      activateStudioTab('tabDetails');
      builderUI.select('design');
      if (optionalPane.tagName === 'DETAILS') optionalPane.open = true;
      optionalPane.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    tabBtns.forEach((button) => {
      const active = button.dataset.tab === targetTabId;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    tabPanes.forEach(p => p.classList.toggle('active', p.id === targetTabId));
    document.getElementById('builderActions')?.classList.toggle('hidden', targetTabId !== 'tabDetails');
    document.getElementById('checkoutActions')?.classList.toggle('hidden', targetTabId !== 'tabPublish' || Boolean(correctingInvitation) || Boolean(pendingPayPal) || !document.getElementById('publishSuccess').classList.contains('hidden'));
    document.querySelector('.builder-nav')?.classList.toggle('hidden', targetTabId === 'tabPublish');

    const targetPane = document.getElementById(targetTabId);
    if (targetPane) {
      const container = document.querySelector('.studio-tab-content-container');
      if (container && !preserveScroll) container.scrollTop = 0;
    }
    if (targetTabId === 'tabPublish') {
      if (!document.getElementById('publishSlug').value && document.getElementById('publishSlug').dataset.edited !== 'true') {
        const slug = document.getElementById('publishSlug');
        slug.value = updateSlugSuggestionText();
        slug.dispatchEvent(new Event('input', { bubbles: true }));
      }
      document.getElementById('reviewCover').src = document.getElementById('doorPoster').src;
      document.getElementById('reviewNames').textContent = `${document.getElementById('inputGroom').value} & ${document.getElementById('inputBride').value}`;
      const date = document.getElementById('smartDatePicker').value;
      const time = document.getElementById('smartTimePicker').value;
      const event = new Date(`${date}T${time || '00:00'}`);
      const dateText = Number.isFinite(event.getTime()) ? event.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      document.getElementById('reviewEvent').textContent = !dateText ? 'Check your event date'
        : time ? `${dateText} · ${event.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit', hour12: true })}` : dateText;
      refreshHostingAdvice();
      document.getElementById('reviewVenue').textContent = document.getElementById('inputVenue').value;
      document.getElementById('reviewAddress').textContent = document.getElementById('inputLocation').value;
      document.getElementById('builderReviewTitle').focus({ preventScroll: true });
    }

    const tabStepMap = {
      tabDetails: 'details',
      tabDoors: 'doors',
      tabMusic: 'music',
      tabThemes: 'colors',
      tabPublish: 'publish'
    };
    studioWalkthrough?.onTab(targetTabId);
    const activeGuideKey = tabStepMap[targetTabId];
    const stepNumber = activeGuideKey === 'publish' ? 4 : 3;
    const guideProgressBar = document.getElementById('guideProgressBar');
    const guideProgressLabel = document.getElementById('guideProgressLabel');
    if (guideProgressBar) guideProgressBar.style.width = `${stepNumber * 25}%`;
    if (guideProgressLabel) guideProgressLabel.textContent = `Step ${stepNumber} of 4`;
    trackAnalyticsEvent('builder_step_viewed', { step: activeGuideKey || 'unknown' });
    recordAmplitudeStep();
    document.querySelectorAll('#guideSteps li').forEach(li => {
      li.classList.toggle('current', li.dataset.guide === activeGuideKey);
    });
  }

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => activateStudioTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-next-tab]').forEach((btn) => {
    btn.addEventListener('click', () => activateStudioTab(btn.dataset.nextTab));
  });

  document.querySelectorAll('[data-prev-tab]').forEach((btn) => {
    btn.addEventListener('click', () => activateStudioTab(btn.dataset.prevTab));
  });

  if (isStudioHost && !publishedInvitation) {
    lookEditor = setupLookEditor({
      designs: doorLibrary, categories: DESIGN_CATEGORIES, tracks: WEDDING_TRACKS,
      current: currentDoorId, thumbnail: doorThumbSrc, stopAudio: stopAllAudio,
      choose(id) {
        if (id === currentDoorId) return;
        switchDoorStyle(id, 'editor');
        updateBuildGuide();
        scheduleCloudSave();
      }
    });
  }


  // --- Two-Way Live-Binding Realtime Text Updates ---
  function normaliseGoogleMapsUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();
      const isGoogleMapsHost = host === 'maps.app.goo.gl'
        || host === 'goo.gl'
        || host === 'google.com'
        || host.endsWith('.google.com')
        || /^(?:www|maps)\.google\.[a-z.]{2,12}$/.test(host);
      return url.protocol === 'https:' && isGoogleMapsHost ? url.href : '';
    } catch {
      return '';
    }
  }

  function buildGuestMapUrl(mapUrl, venue, address) {
    const safeMapUrl = normaliseGoogleMapsUrl(mapUrl);
    if (safeMapUrl) {
      const host = new URL(safeMapUrl).hostname.toLowerCase();
      // Short share redirects are rejected by Google Maps in some embedded
      // mobile browsers. Canonical search URLs work consistently in the app.
      if (host !== 'maps.app.goo.gl' && host !== 'goo.gl') return safeMapUrl;
    }
    const query = [venue, address].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  const SUPPORTED_COUNTRY_CODES = ['91', '971', '966', '974', '968', '965', '973', '1', '44', '61', '60', '65', '92', '880', '27', '64'];

  function getNormalizedRsvpPhone() {
    const countryCodeSelect = document.getElementById('rsvpCountryCode');
    const phoneInput = document.getElementById('inputRsvpPhone');
    const selectedCode = countryCodeSelect?.value || '91';
    const raw = (phoneInput?.value || '').trim();
    let digits = raw.replace(/\D/g, '');

    if (!digits) return '';

    if (selectedCode === 'custom') {
      return digits;
    }

    // Strip leading zeroes (e.g. 09876543210 -> 9876543210)
    if (digits.startsWith('0')) {
      digits = digits.replace(/^0+/, '');
    }

    // If user already typed the country code into the input, don't duplicate it
    if (digits.startsWith(selectedCode) && digits.length > selectedCode.length + 5) {
      return digits;
    }

    return `${selectedCode}${digits}`;
  }

  function syncRsvpPhoneUI(rawPhone) {
    if (!rawPhone || typeof rawPhone !== 'string') return;
    const countryCodeSelect = document.getElementById('rsvpCountryCode');
    const phoneInput = document.getElementById('inputRsvpPhone');
    if (!phoneInput) return;

    let clean = rawPhone.replace(/\D/g, '');
    if (!clean) {
      phoneInput.value = '';
      return;
    }

    const sortedCodes = [...SUPPORTED_COUNTRY_CODES].sort((a, b) => b.length - a.length);
    const matchedCode = sortedCodes.find((code) => clean.startsWith(code) && clean.length > code.length + 5);

    if (matchedCode && countryCodeSelect) {
      countryCodeSelect.value = matchedCode;
      phoneInput.value = clean.slice(matchedCode.length);
    } else {
      if (countryCodeSelect) countryCodeSelect.value = 'custom';
      phoneInput.value = clean;
    }
  }

  stationery.querySelector('.attendance').addEventListener('change', updateReply);
  function updateLiveDetails() {
    const valueOf = (id) => document.getElementById(id)?.value || '';
    const groomVal = valueOf('inputGroom');
    const coverNames = document.getElementById('doorCoupleNames');
    if (coverNames) {
      const connectorVal = valueOf('inputConnector') || '&';
      coverNames.textContent = `${groomVal} ${connectorVal} ${valueOf('inputBride')}`;
      coverNames.classList.toggle('long-couple-names', coverNames.textContent.length > 45);
      coverNames.classList.toggle('very-long-couple-names', coverNames.textContent.length > 85);
    }
    const brideVal = valueOf('inputBride');
    const venueVal = valueOf('inputVenue');
    const locationVal = valueOf('inputLocation');
    const mapUrlVal = valueOf('inputMapUrl');


    const updateCoupleName = (element, value) => {
      if (!element) return;
      const length = Array.from(value.trim()).length;
      element.innerText = value;
      element.title = value;
      element.classList.toggle('name-long', length > 22 && length <= 34);
      element.classList.toggle('name-very-long', length > 34);
    };
    updateCoupleName(document.getElementById('displayGroom'), groomVal);
    const monogram = document.getElementById('vellumMonogram');
    if (monogram) {
      const initials = [groomVal, brideVal].map(name => name.trim().match(/\p{L}\p{M}*/u)?.[0]?.toLocaleUpperCase() || '').filter(Boolean);
      monogram.textContent = initials.join('');
      document.getElementById('paperInitials').textContent = monogram.textContent;
      const signature = document.getElementById('suiteSignature');
      signature.textContent = [groomVal.trim(), brideVal.trim()].filter(Boolean).join(' & ');
      signature.classList.toggle('long-signature', signature.textContent.length > 28);
      monogram.parentElement.classList.toggle('vellum-empty', !initials.length);
    }
    updateCoupleName(document.getElementById('displayBride'), brideVal);
    const longestName = Math.max(1, Array.from(groomVal.trim()).length, Array.from(brideVal.trim()).length);
    stationery.style.setProperty('--name-length', longestName);
    const liveTextBindings = {
      inputTapTitle: 'displayTapTitle', inputTapSubtitle: 'displayTapSubtitle',
      inputOpeningLine: 'displayOpeningLine',
      inputGreeting: 'displayGreeting', inputConnector: 'displayConnector', inputTagline: 'displayTagline',
      inputDateNum: 'displayDateNum', inputMonth: 'displayMonth', inputYear: 'displayYear',
      inputDay: 'displayDay', inputTime: 'displayTime', inputVenue: 'displayVenue', inputLocation: 'displayLocation',
      inputRevealLabel: 'displayRevealLabel',
      inputItineraryTitle: 'displayItineraryTitle',
      inputQuote: 'displayQuote', inputQuoteAttribution: 'displayQuoteAttribution',
      inputCalendarLabel: 'displayCalendarLabel', inputLocationLabel: 'displayLocationLabel',
      inputRsvpLabel: 'displayRsvpLabel', inputReplayLabel: 'displayReplayLabel'
    };
    Object.entries(liveTextBindings).forEach(([inputId, displayId]) => {
      const display = document.getElementById(displayId);
      if (display) display.textContent = valueOf(inputId);
    });
    renderGuestNote(document);
    renderItineraryTimeline();
    syncStoryContent(document);

    // Update Map Modal text
    if (document.getElementById('mapVenueTitle')) document.getElementById('mapVenueTitle').innerText = venueVal;
    if (document.getElementById('mapVenueAddress')) document.getElementById('mapVenueAddress').innerText = locationVal;
    if (document.getElementById('mapVenueLabel')) document.getElementById('mapVenueLabel').innerText = venueVal;
    const mapExternalLink = document.getElementById('mapExternalLink');
    const safeMapUrl = normaliseGoogleMapsUrl(mapUrlVal);
    if (mapExternalLink) mapExternalLink.href = buildGuestMapUrl(mapUrlVal, venueVal, locationVal);
    const mapUrlInput = document.getElementById('inputMapUrl');
    const mapUrlHint = document.getElementById('mapUrlHint');
    const invalidMapUrl = Boolean(mapUrlVal.trim() && !safeMapUrl);
    if (mapUrlInput) mapUrlInput.setCustomValidity(invalidMapUrl ? 'Paste a valid HTTPS Google Maps link.' : '');
    if (mapUrlHint) {
      mapUrlHint.textContent = invalidMapUrl
        ? 'Use a Google Maps link beginning with https://, such as maps.app.goo.gl.'
        : 'Paste the venue\'s Google Maps share link. Without one, guests get an address search.';
      mapUrlHint.dataset.state = invalidMapUrl ? 'error' : '';
    }

    // Venue and time are optional before publishing; hide what guests would otherwise see blank.
    const hasVenue = Boolean(venueVal.trim() || locationVal.trim());
    document.querySelector('.venue-block[data-section="venue"]')?.classList.toggle('is-empty', !hasVenue && !venuePhoto.value);
    if (openMapBtn) openMapBtn.hidden = !hasVenue && !safeMapUrl;
    document.getElementById('displayTime')?.classList.toggle('is-empty', !valueOf('inputTime').trim());

    updateReply();
    updateExportConfigJson();
  }

  function updateReply() {
    const groomVal = document.getElementById('inputGroom').value;
    const brideVal = document.getElementById('inputBride').value;
    const rsvpBtn = document.getElementById('rsvpWhatsappBtn');
    const cleanPhone = getNormalizedRsvpPhone();
    const rsvpHint = document.getElementById('rsvpPhoneHint');
    if (rsvpBtn) {
      document.getElementById('demoReplyHint').hidden = true;
      if (isFreshDemo) {
        rsvpBtn.hidden = false;
        rsvpBtn.href = '#demoReplyHint';
      } else if (cleanPhone) {
        const occasion = getCurrentOccasion();
        const declined = Boolean(stationery.querySelector('.reply-note #rsvpWhatsappBtn') &&
          stationery.querySelector('.attendance input[value="no"]:checked'));
        rsvpBtn.hidden = false;
        rsvpBtn.href = replyUrl(cleanPhone, occasion.label.toLowerCase(), [groomVal, brideVal].filter(Boolean).join(" & "), declined);
        if (rsvpHint) rsvpHint.textContent = `Guests tap RSVP on your invite to send a confirmation to: +${cleanPhone}`;
      } else {
        rsvpBtn.hidden = true;
        rsvpBtn.href = '#';
        if (rsvpHint) rsvpHint.textContent = 'Guests tap RSVP on your invite to send a confirmation directly to this WhatsApp.';
      }
    }
  }

  function getCurrentOccasion() {
    const type = document.getElementById('inputOccasionType')?.value || 'wedding';
    const custom = document.getElementById('inputOccasionLabel')?.value.trim() || '';
    return { type, label: type === 'other' ? (custom || 'Celebration') : (OCCASION_LABELS[type] || 'Celebration') };
  }

  function syncOccasionEditor() {
    const isCustom = document.getElementById('inputOccasionType')?.value === 'other';
    document.getElementById('customOccasionGroup')?.classList.toggle('hidden', !isCustom);
  }

  document.getElementById('inputOccasionType')?.addEventListener('change', () => {
    syncOccasionEditor();
    updateLiveDetails();
  });

  // Bind live input listeners
  const inputIds = [
    'inputTapTitle', 'inputTapSubtitle', 'inputGroom', 'inputBride', 'inputConnector',
    'inputOpeningLine', 'inputGreeting', 'inputTagline',
    'inputDateNum', 'inputMonth', 'inputYear', 'inputDay', 'inputTime',
    'inputVenue', 'inputLocation', 'inputMapUrl', 'inputRevealLabel',
    'inputItineraryTitle',
    'inputQuote', 'inputQuoteAttribution', 'inputDressCode', 'showGuestNote', 'inputRsvpPhone',
    'inputCalendarLabel', 'inputLocationLabel', 'inputRsvpLabel', 'inputReplayLabel'
  ];

  inputIds.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', updateLiveDetails);
    }
  });

  document.getElementById('rsvpCountryCode')?.addEventListener('change', () => {
    updateLiveDetails();
    scheduleCloudSave();
  });

  const rsvpTestError = document.getElementById('rsvpTestError');
  document.getElementById('inputRsvpPhone')?.addEventListener('input', () => { rsvpTestError.hidden = true; });
  document.getElementById('testWhatsappBtn')?.addEventListener('click', () => {
    const cleanPhone = getNormalizedRsvpPhone();
    if (!cleanPhone || cleanPhone.length < 7) {
      rsvpTestError.hidden = false;
      document.getElementById('inputRsvpPhone')?.focus();
      return;
    }

    const groomVal = document.getElementById('inputGroom')?.value.trim() || 'Groom';
    const brideVal = document.getElementById('inputBride')?.value.trim() || 'Bride';
    const occasion = getCurrentOccasion();
    const testMsg = encodeURIComponent(`Hi! RSVP Test: I received your invitation and will be attending the ${occasion.label.toLowerCase()} celebration of ${groomVal} & ${brideVal}!`);
    const testUrl = `https://wa.me/${cleanPhone}?text=${testMsg}`;

    trackAnalyticsEvent('test_whatsapp_rsvp_clicked', { phone_digits: cleanPhone.length });
    window.open(testUrl, '_blank', 'noopener,noreferrer');
  });

  function updateLiveDateTimeBadge() {
    const badge = document.getElementById('liveDateTimeBadge');
    if (!badge) return;
    const smartDatePicker = document.getElementById('smartDatePicker');
    const smartTimePicker = document.getElementById('smartTimePicker');
    if (!smartDatePicker || !smartDatePicker.value) { badge.textContent = 'Choose your date & time'; return; }

    const parts = smartDatePicker.value.split('-');
    if (parts.length !== 3) return;
    const yearNum = Number.parseInt(parts[0], 10);
    const monthNum = Number.parseInt(parts[1], 10) - 1;
    const dayNum = Number.parseInt(parts[2], 10);
    const dateObj = new Date(yearNum, monthNum, dayNum);

    const shortDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    
    let timeStr = 'Time to be confirmed';
    if (smartTimePicker && smartTimePicker.value) {
      const [hStr, mStr] = smartTimePicker.value.split(':');
      const h = Number.parseInt(hStr, 10);
      const m = Number.parseInt(mStr, 10);
      const ampm = h >= 12 ? 'PM' : 'AM';
      const displayHour = h % 12 || 12;
      const displayMin = m < 10 ? '0' + m : m;
      timeStr = `${displayHour}:${displayMin} ${ampm}`;
    }

    badge.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" style="display:inline-block; vertical-align:-1px; margin-right:4px;" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><use href="#ink-calendar"/></svg><span>${shortDays[dateObj.getDay()] || 'Sat'}, ${shortMonths[monthNum] || 'Oct'} ${dayNum}, ${yearNum} · ${timeStr}</span>`;
  }

  // --- Smart Date & Time Sync Helper ---
  function syncFromSmartDatePicker() {
    const smartDatePicker = document.getElementById('smartDatePicker');
    const smartTimePicker = document.getElementById('smartTimePicker');
    if (!smartDatePicker || !smartDatePicker.value) return;

    const parts = smartDatePicker.value.split('-');
    if (parts.length !== 3) return;
    const yearNum = Number.parseInt(parts[0], 10);
    const monthNum = Number.parseInt(parts[1], 10) - 1;
    const dayNum = Number.parseInt(parts[2], 10);
    const dateObj = new Date(yearNum, monthNum, dayNum);

    const dayNames = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
    const monthNames = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

    const inputDateNum = document.getElementById('inputDateNum');
    const inputMonth = document.getElementById('inputMonth');
    const inputYear = document.getElementById('inputYear');
    const inputDay = document.getElementById('inputDay');
    const inputTime = document.getElementById('inputTime');

    if (inputDateNum) inputDateNum.value = String(dayNum);
    if (inputMonth) inputMonth.value = monthNames[monthNum] || 'OCTOBER';
    if (inputYear) inputYear.value = String(yearNum);
    if (inputDay) inputDay.value = dayNames[dateObj.getDay()] || 'SATURDAY';

    if (smartTimePicker && smartTimePicker.value && inputTime) {
      const [hStr, mStr] = smartTimePicker.value.split(':');
      const h = Number.parseInt(hStr, 10);
      const m = Number.parseInt(mStr, 10);
      const ampm = h < 12 ? 'IN THE MORNING' : h < 17 ? 'IN THE AFTERNOON' : 'IN THE EVENING';
      const displayHour = h % 12 || 12;
      const displayMin = m ? `:${m < 10 ? '0' + m : m}` : '';
      inputTime.value = `AT ${displayHour}${displayMin} ${ampm}`;
    } else if (inputTime) inputTime.value = '';

    updateLiveDateTimeBadge();
    updateLiveDetails();
    if (typeof updateCountdown === 'function') updateCountdown();
    if (typeof updateBuildGuide === 'function') updateBuildGuide();
    if (typeof scheduleCloudSave === 'function') scheduleCloudSave();
  }

  function syncSmartPickersFromStoredFields() {
    const smartDatePicker = document.getElementById('smartDatePicker');
    const smartTimePicker = document.getElementById('smartTimePicker');
    const monthNames = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
    const year = Number.parseInt(document.getElementById('inputYear')?.value || '', 10);
    const month = monthNames.indexOf((document.getElementById('inputMonth')?.value || '').trim().toUpperCase());
    const day = Number.parseInt(document.getElementById('inputDateNum')?.value || '', 10);

    if (smartDatePicker && Number.isInteger(year) && month >= 0 && day >= 1 && day <= 31) {
      smartDatePicker.value = `${String(year).padStart(4, '0')}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    } else if (smartDatePicker) smartDatePicker.value = '';

    const timeText = document.getElementById('inputTime')?.value || '';
    const timeMatch = timeText.match(/(\d{1,2})(?::(\d{2}))?/);
    if (smartTimePicker && timeMatch) {
      let hour = Number.parseInt(timeMatch[1], 10);
      const minute = Number.parseInt(timeMatch[2] || '0', 10);
      const isEvening = /\b(?:PM|AFTERNOON|EVENING|NIGHT)\b/i.test(timeText);
      const isMorning = /\b(?:AM|MORNING)\b/i.test(timeText);
      if (isEvening && hour < 12) hour += 12;
      if (isMorning && hour === 12) hour = 0;
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        smartTimePicker.value = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
      }
    } else if (smartTimePicker) smartTimePicker.value = '';
    updateLiveDateTimeBadge();
  }

  document.getElementById('smartDatePicker')?.addEventListener('change', syncFromSmartDatePicker);
  document.getElementById('smartTimePicker')?.addEventListener('change', syncFromSmartDatePicker);

  // --- Connector & Invocation Preset Chip Handlers ---
  document.querySelectorAll('#connectorChips .preset-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#connectorChips .preset-chip').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const inputConnector = document.getElementById('inputConnector');
      if (inputConnector) {
        inputConnector.value = btn.dataset.val;
        inputConnector.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  });

  document.querySelectorAll('#invocationChips .preset-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#invocationChips .preset-chip').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const inputOpeningLine = document.getElementById('inputOpeningLine');
      if (inputOpeningLine) {
        inputOpeningLine.value = btn.dataset.val;
        inputOpeningLine.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
  });

  // --- Section Visibility Toggles (Customise optional invitation sections) ---
  document.querySelectorAll('[data-section-target]').forEach((toggleInput) => {
    toggleInput.addEventListener('change', () => {
      applySectionVisibility();
      updateExportConfigJson();
    });
  });

  // --- Unlimited Event Itinerary Engine ---
  const MAX_ITINERARY_EVENTS = 25; // matches the worker-side cap
  const itineraryList = document.getElementById('itineraryEditorList');
  const itineraryTemplate = document.getElementById('itineraryEditorTemplate');
  const timelineWrapper = document.getElementById('timelineWrapper');
  const timelineItemTemplate = document.getElementById('timelineItemTemplate');
  let itineraryEditorCounter = 0;

  function expandEvent(selected) {
    for (const row of itineraryEditors()) {
      row.querySelector('.itinerary-editor-label').setAttribute('aria-expanded', String(row === selected));
    }
  }

  function updateEventLabel(item, index) {
    const time = item.querySelector('[data-field=time]').value.trim();
    const title = item.querySelector('[data-field=title]').value.trim();
    item.querySelector('.itinerary-editor-label').textContent = [time, title || 'Event ' + (index + 1)].filter(Boolean).join(' · ');
  }

  function createItineraryEditor(event = {}) {
    if (!itineraryList || !itineraryTemplate) return null;
    const item = itineraryTemplate.content.firstElementChild.cloneNode(true);
    itineraryEditorCounter += 1;
    item.querySelectorAll('[data-field]').forEach((input) => {
      const field = input.dataset.field;
      input.id = `inputItinerary_${itineraryEditorCounter}_${field}`;
      const label = input.closest('.form-group')?.querySelector('label');
      if (label) label.htmlFor = input.id;
      input.value = event[field] || '';
    });
    setupEventIcons(item, event.icon);
    itineraryList.appendChild(item);
    const toggle = item.querySelector('.itinerary-editor-label');
    if (itineraryEditors().length === 1) expandEvent(item);
    toggle.addEventListener('click', () => expandEvent(toggle.getAttribute('aria-expanded') === 'true' ? null : item));
    item.addEventListener('input', () => updateEventLabel(item, [...itineraryEditors()].indexOf(item)));
    return item;
  }

  function collectItineraryEvents() {
    if (!itineraryList) return [];
    return [...itineraryEditors()]
      .map((item) => ({
        ...(item.dataset.icon && {icon:item.dataset.icon}),
        time: item.querySelector('[data-field="time"]')?.value.trim() || '',
        title: item.querySelector('[data-field="title"]')?.value.trim() || '',
        description: item.querySelector('[data-field="description"]')?.value.trim() || ''
      }))
      .filter((event) => event.time || event.title || event.description);
  }

  function renderItineraryTimeline() {
    if (!timelineWrapper || !timelineItemTemplate) return;
    const events = collectItineraryEvents();
    timelineWrapper.innerHTML = '';
    events.forEach((event) => {
      const node = timelineItemTemplate.content.firstElementChild.cloneNode(true);
      illustrateTime(node, event);
      node.querySelector('[data-field="title"]').textContent = event.title;
      node.querySelector('[data-field="description"]').textContent = event.description;
      timelineWrapper.appendChild(node);
    });
  }

  // Undo notices take the removed row's place but never count as events.
  function itineraryEditors() {
    return itineraryList.querySelectorAll('.itinerary-editor-item');
  }

  function refreshItineraryControls() {
    if (!itineraryList) return;
    const items = itineraryEditors();
    const count = items.length;
    for (const undo of itineraryList.querySelectorAll('.undo-event')) {
      undo.disabled = count >= MAX_ITINERARY_EVENTS;
    }
    document.getElementById('addItineraryEventBtn')?.classList.toggle('hidden', count >= MAX_ITINERARY_EVENTS);
    document.querySelectorAll('#itineraryQuickChips button').forEach(button => {
      button.disabled = count >= MAX_ITINERARY_EVENTS;
    });
    const hint = document.getElementById('itineraryLimitHint');
    if (hint) {
      hint.textContent = count >= MAX_ITINERARY_EVENTS
        ? `Up to ${MAX_ITINERARY_EVENTS} events can be included.`
        : 'Add as many events as you need.';
    }
    items.forEach((item, index) => {
      updateEventLabel(item, index);
      item.querySelector('.event-order').hidden = count < 2;
      for (const button of item.querySelectorAll('[data-move]')) {
        const up = button.dataset.move === '-1';
        button.disabled = up ? index === 0 : index === count - 1;
        button.setAttribute('aria-label', 'Move event ' + (index + 1) + (up ? ' up' : ' down'));
      }
      // Keep at least one editor on screen; a single empty editor renders no events.
      const removeBtn = item.querySelector('.remove-itinerary-btn');
      if (removeBtn) removeBtn.classList.toggle('hidden', count === 1);
    });
  }

  function rebuildItineraryEditors(events) {
    if (!itineraryList) return;
    itineraryList.innerHTML = '';
    const list = Array.isArray(events) && events.length ? events.slice(0, MAX_ITINERARY_EVENTS) : [{}];
    list.forEach((event) => createItineraryEditor(event));
    refreshItineraryControls();
  }

  // --- 1-Click Wording presets ---
  const WORDING_PRESETS = {
    classic: {
      occasionType: 'wedding',
      couple: { groom: 'Rohan', bride: 'Ananya' },
      openingLine: 'Together with our families',
      connector: '&',
      greeting: 'THE MARRIAGE OF',
      tagline: 'Join us as we exchange vows, followed by dinner with family and friends.',
      quote: '“The best days are the ones we share.”',
      quoteAttribution: '— A Celebration of Love',
      dressCode: 'Festive Attire',
      itinerary: [
        { time: '10:00 AM', title: 'Welcome Breakfast', description: 'Breakfast with family and friends' },
        { time: '4:30 PM', title: 'Couple’s Entrance', description: "Welcome the couple with music and applause" },
        { time: '6:30 PM', title: 'Exchange of Vows', description: 'Personal vows and an exchange of rings' },
        { time: '8:30 PM', title: 'Royal Banquet & Dinner', description: 'Dinner, toasts and family photographs' }
      ]
    },
    romantic: {
      occasionType: 'wedding',
      couple: { groom: 'Zayd', bride: 'Layla' },
      openingLine: 'With love',
      connector: '&',
      greeting: 'OUR NEXT CHAPTER',
      tagline: 'Come celebrate the day we say “I do” with lunch and a sunset party.',
      quote: '“Of all the places we’ve been, my favourite is beside you.”',
      quoteAttribution: '— A Celebration of Love',
      dressCode: 'Garden Party',
      itinerary: [
        { time: '11:30 AM', title: 'Wedding Ceremony', description: 'The couple exchange vows and rings' },
        { time: '1:30 PM', title: 'Wedding Lunch', description: 'Traditional celebratory feast with family & loved ones' },
        { time: '7:30 PM', title: 'Sunset Reception', description: "Evening celebration & banquet hosted by the groom's family" }
      ]
    },
    formal: {
      occasionType: 'wedding',
      couple: { groom: 'Julian', bride: 'Evangeline' },
      openingLine: 'With great pleasure',
      connector: '&',
      greeting: 'TOGETHER WITH THEIR FAMILIES',
      tagline: 'Request the pleasure of your company at their wedding and evening reception.',
      quote: '“Today we make a promise to choose each other every day.”',
      quoteAttribution: '— A Celebration of Love',
      dressCode: 'Black Tie / Formal Attire',
      itinerary: [
        { time: '3:30 PM', title: 'Wedding Ceremony', description: 'Exchange of rings and vows' },
        { time: '5:30 PM', title: 'Cocktail Hour', description: 'Drinks, hors d’oeuvres, toasts & congratulations' },
        { time: '7:00 PM', title: 'Dinner & First Dance', description: 'Celebratory dinner, toasts, speeches & dancing' }
      ]
    },
    modern: {
      occasionType: 'wedding',
      couple: { groom: 'Alex', bride: 'Jordan' },
      openingLine: 'Together with our families',
      connector: '&',
      greeting: 'THE WEDDING OF',
      tagline: 'Please join us for an evening of vows, dinner and dancing.',
      quote: '“Two lives, two hearts, joined together in friendship, united forever in love.”',
      quoteAttribution: '— A Celebration of Love',
      dressCode: 'Cocktail Attire',
      itinerary: [
        { time: '5:00 PM', title: 'Celebration Ceremony', description: 'Exchange of vows, rings, and heartfelt promises' },
        { time: '6:30 PM', title: 'Cocktails & Golden Hour', description: 'Drinks, appetizers, live music & photo moments' },
        { time: '8:00 PM', title: 'Dinner, Toasts & Party', description: 'Gourmet dinner, celebratory toasts, dancing and fun' }
      ]
    }
  };

  const undoPreset = document.getElementById('undoPreset');
  const presetNotice = document.getElementById('presetNotice');
  const presetFields = ['Groom', 'Bride', 'OccasionType', 'OpeningLine', 'Connector', 'Greeting',
    'Tagline', 'Quote', 'QuoteAttribution', 'DressCode'].map(key => document.getElementById('input' + key));
  const scheduleSnapshot = () => JSON.stringify(collectItineraryEvents());
  let presetUndo;
  function clearPresetUndo() {
    presetUndo = null;
    undoPreset.hidden = true;
    presetNotice.textContent = '';
  }
  undoPreset.addEventListener('click', () => {
    if (!presetUndo) return;
    const { fields, events, after, pack } = presetUndo;
    for (const [input, before, applied] of fields) {
      if (input.value === applied) input.value = before;
    }
    const restoreEvents = scheduleSnapshot() === after;
    if (restoreEvents) {
      itineraryList.replaceChildren(...events);
      refreshItineraryControls();
    }
    syncOccasionEditor();
    for (const [grid, field] of [['invocationChips','inputOpeningLine'], ['connectorChips','inputConnector']]) {
      document.querySelectorAll('#' + grid + ' .preset-chip').forEach(button =>
        button.classList.toggle('active', button.dataset.val === document.getElementById(field).value));
    }
    document.querySelectorAll('#culturalPresetGrid .preset-pack-btn').forEach(button => {
      button.classList.toggle('active', button === pack);
      button.setAttribute('aria-pressed', String(button === pack));
    });
    clearPresetUndo();
    presetNotice.textContent = restoreEvents ? 'Preset undone.' : 'Wording restored. Your edited schedule was kept.';
    pack?.focus({ preventScroll: true });
    updateLiveDetails();
    scheduleCloudSave();
  });

  function applyWordingPreset(packKey) {
    clearPresetUndo();
    const pack = WORDING_PRESETS[packKey];
    if (!pack) return;

    document.querySelectorAll('#culturalPresetGrid .preset-pack-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.pack === packKey);
      btn.setAttribute('aria-pressed', String(btn.dataset.pack === packKey));
    });

    if (pack.couple && !personalized) {
      const groomInput = document.getElementById('inputGroom');
      const brideInput = document.getElementById('inputBride');
      const knownPresetGrooms = ['Zayd', 'Rohan', 'Julian', 'Alex', ''];
      const knownPresetBrides = ['Layla', 'Ananya', 'Evangeline', 'Jordan', ''];
      if (groomInput && knownPresetGrooms.includes(groomInput.value.trim())) {
        groomInput.value = pack.couple.groom;
      }
      if (brideInput && knownPresetBrides.includes(brideInput.value.trim())) {
        brideInput.value = pack.couple.bride;
      }
    }

    const occasionSelect = document.getElementById('inputOccasionType');
    if (occasionSelect) {
      occasionSelect.value = pack.occasionType;
      syncOccasionEditor();
    }

    const inputOpeningLine = document.getElementById('inputOpeningLine');
    if (inputOpeningLine) inputOpeningLine.value = pack.openingLine;
    document.querySelectorAll('#invocationChips .preset-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === pack.openingLine);
    });

    const inputConnector = document.getElementById('inputConnector');
    if (inputConnector) inputConnector.value = pack.connector;
    document.querySelectorAll('#connectorChips .preset-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.val === pack.connector);
    });

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };
    setVal('inputGreeting', pack.greeting);
    setVal('inputTagline', pack.tagline);
    setVal('inputQuote', pack.quote);
    setVal('inputQuoteAttribution', pack.quoteAttribution);
    setVal('inputDressCode', pack.dressCode);

    if (Array.isArray(pack.itinerary) && pack.itinerary.length) {
      rebuildItineraryEditors(pack.itinerary);
    }

    updateLiveDetails();
    scheduleCloudSave();
    trackAnalyticsEvent('cultural_preset_applied', { pack: packKey });
  }

  document.querySelectorAll('#culturalPresetGrid .preset-pack-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pack = document.querySelector('#culturalPresetGrid .active');
      const fields = presetFields.filter(Boolean).map(input => [input, input.value]);
      const events = [...itineraryList.children];
      applyWordingPreset(btn.dataset.pack);
      presetUndo = { pack, events, fields: fields.map(([input, before]) => [input, before, input.value]), after: scheduleSnapshot() };
      undoPreset.hidden = false;
      emphasize(undoPreset);
    });
  });

  // --- 1-Tap Quick Itinerary Presets ---
  const ITINERARY_PRESETS = {
    breakfast: {
      time: '10:00 AM',
      title: 'Welcome Breakfast',
      description: 'Breakfast with family and friends'
    },
    dancing: {
      time: '7:00 PM',
      title: 'Dance Night',
      description: 'An evening of musical performances, dance & joyous celebration'
    },
    entrance: {
      time: '4:30 PM',
      title: 'Couple’s Entrance',
      description: "Welcome the couple with music and applause"
    },
    ceremony: {
      time: '6:00 PM',
      title: 'Wedding Ceremony',
      description: 'Personal vows and an exchange of rings'
    },
    reception: {
      time: '8:00 PM',
      title: 'Grand Reception & Dinner',
      description: 'Celebratory banquet, dinner, toasts & family photos'
    },
    cocktails: {
      time: '7:30 PM',
      title: 'Cocktails & Celebration',
      description: 'Drinks, appetizers & mingling with friends and family'
    },
    ringCeremony: {
      time: '5:00 PM',
      title: 'Ring Ceremony',
      description: 'Exchange of rings and celebration of our engagement'
    },
    welcome: { time: '4:30 PM', title: 'Welcome drinks', description: 'Meet us for a drink before the celebration.' },
    dinner: { time: '7:30 PM', title: 'Dinner', description: 'Join us for a meal around the table.' },
    speeches: { time: '8:00 PM', title: 'Toasts', description: 'A few words from our favorite people.' },
    cake: { time: '8:30 PM', title: 'Cake cutting', description: 'Save room for a slice!' },
    party: { time: '10:00 PM', title: 'After-party', description: 'See you on the dance floor.' },
    brunch: { time: '11:00 AM', title: 'Farewell brunch', description: 'One last coffee together before we say goodbye.' },
    photos: {
      time: '11:30 AM',
      title: 'Family Photos',
      description: 'Group portraits with family and friends'
    }
  };

  const itineraryQuickChips = document.getElementById('itineraryQuickChips');
  if (itineraryQuickChips) {
    itineraryQuickChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.itinerary-preset-chip');
      if (!chip) return;
      const presetKey = chip.dataset.preset;
      const preset = ITINERARY_PRESETS[presetKey];
      if (!preset || !itineraryList) return;

      if (itineraryEditors().length >= MAX_ITINERARY_EVENTS) {
        refreshItineraryControls();
        return;
      }

      // Check if the only existing item is completely empty; if so, populate it
      let targetItem = null;
      if (itineraryEditors().length === 1) {
        const singleItem = itineraryEditors()[0];
        const hasContent = [...singleItem.querySelectorAll('[data-field]')].some((input) => input.value.trim().length > 0);
        if (!hasContent) {
          targetItem = singleItem;
          const timeInput = targetItem.querySelector('[data-field="time"]');
          const titleInput = targetItem.querySelector('[data-field="title"]');
          const descInput = targetItem.querySelector('[data-field="description"]');
          if (timeInput) timeInput.value = preset.time;
          if (titleInput) titleInput.value = preset.title;
          if (descInput) descInput.value = preset.description;
          titleInput.dispatchEvent(new Event('input', {bubbles:true}));
        }
      }

      if (!targetItem) {
        targetItem = createItineraryEditor(preset);
      }

      refreshItineraryControls();
      updateLiveDetails();
      scheduleCloudSave();
      trackAnalyticsEvent('itinerary_preset_added', { preset: presetKey });

      document.getElementById('eventOptions').open = false;
      expandEvent(targetItem);
      // Smoothly scroll the newly added/populated event item into view
      targetItem?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

      // Tactile visual feedback on chip
      chip.style.transform = 'scale(0.92)';
      setTimeout(() => { chip.style.transform = ''; }, 180);
    });
  }

  document.getElementById('addItineraryEventBtn')?.addEventListener('click', () => {
    if (!itineraryList || itineraryEditors().length >= MAX_ITINERARY_EVENTS) return;
    const editor = createItineraryEditor();
    document.getElementById('eventOptions').open = false;
    expandEvent(editor);
    refreshItineraryControls();
    editor?.querySelector('input')?.focus();
    updateLiveDetails();
    scheduleCloudSave();
    trackAnalyticsEvent('itinerary_event_added');
  });

  itineraryList?.addEventListener('click', (event) => {
    const button = event.target.closest('.remove-itinerary-btn');
    if (!button) return;
    const item = button.closest('.itinerary-editor-item');
    if (!item) return;
    if (itineraryEditors().length <= 1) return;
    const notice = document.createElement('div');
    notice.className = 'removed-event';
    const message = document.createElement('span');
    const title = item.querySelector('[data-field="title"]').value.trim();
    message.textContent = title ? `Removed “${title}”` : 'Event removed';
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'undo-event';
    undo.textContent = 'Undo';
    undo.setAttribute('aria-label', `Undo removal of ${title || 'event'}`);
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.innerHTML = '<svg class="ink-control" aria-hidden="true" viewBox="0 0 24 24"><use href="#ink-close"/></svg>';
    dismiss.setAttribute('aria-label', 'Dismiss removal notice');
    notice.append(message, undo, dismiss);
    item.replaceWith(notice);
    undo.focus({ preventScroll: true });
    undo.addEventListener('click', () => {
      if (itineraryEditors().length >= MAX_ITINERARY_EVENTS) return;
      notice.replaceWith(item);
      expandEvent(item);
      refreshItineraryControls();
      updateLiveDetails();
      scheduleCloudSave();
      item.querySelector('[data-field="title"]').focus();
      emphasize(item);
    });
    dismiss.addEventListener('click', () => {
      const next = notice.nextElementSibling || notice.previousElementSibling;
      notice.remove();
      next?.querySelector('input,button:not(:disabled)')?.focus({ preventScroll: true });
    });
    refreshItineraryControls();
    updateLiveDetails();
    scheduleCloudSave();
    trackAnalyticsEvent('itinerary_event_removed');
  });

  setupEventOrder(itineraryList, () => {
    refreshItineraryControls();
    updateLiveDetails();
    scheduleCloudSave();
  });

  // Dynamic editors need delegated input handling (they are created after page load)
  itineraryList?.addEventListener('input', () => {
    updateLiveDetails();
    updateBuildGuide();
    scheduleCloudSave();
  });

  document.getElementById('guestNotesEditor').addEventListener('input', () => {
    updateLiveDetails();
    scheduleCloudSave();
  });
  if (isStudioHost && !bootstrappedInvitation) setupStoryEditor(editorForm, key => {
    toggleClientMode();
    if (key === 'opening') return;
    previewInside();
    // The guest preview can change size after the editor closes.
    const resize = new ResizeObserver(() => {
      if (document.body.classList.contains('client-mode')) scrollToInvitationSection(key, true);
      else resize.disconnect();
    });
    resize.observe(contentScrollable);
    setTimeout(() => resize.disconnect(), 500);
  });

  // Seed the first event editor with the original sample content
  createItineraryEditor({ time: '5:00 PM', title: 'Entrance & Welcome', description: 'Entrance procession & grand welcome' });
  refreshItineraryControls();
  updateLiveDetails();

  if (editorForm) {
    editorForm.addEventListener('submit', (e) => {
      e.preventDefault();
      updateLiveDetails();
    });
  }

  // --- Theme Swatch Switcher Logic ---
  const themePalettes = {
    champagne: {
      light: '#FFF4D0',
      gold: '#E5C158',
      dark: '#B88E28',
      grad: 'linear-gradient(135deg, #FFF6D5 0%, #F5D77F 35%, #D4A338 75%, #A67C1E 100%)'
    },
    rosegold: {
      light: '#FFE4E1',
      gold: '#E0A96D',
      dark: '#B76E79',
      grad: 'linear-gradient(135deg, #FFF0F2 0%, #F7CBCA 35%, #E0A96D 75%, #B76E79 100%)'
    },
    emerald: {
      light: '#E0F8E7',
      gold: '#50C878',
      dark: '#004B23',
      grad: 'linear-gradient(135deg, #E8FCF0 0%, #76E398 35%, #38B000 75%, #004B23 100%)'
    },
    sapphire: {
      light: '#E0F2FE',
      gold: '#4EA8DE',
      dark: '#0B1B3D',
      grad: 'linear-gradient(135deg, #F0F9FF 0%, #7209B7 35%, #4EA8DE 75%, #0B1B3D 100%)'
    },
    ruby: {
      light: '#FFE4E6',
      gold: '#E63946',
      dark: '#581845',
      grad: 'linear-gradient(135deg, #FFF1F2 0%, #F77F00 35%, #E63946 75%, #581845 100%)'
    }
  };

  document.querySelectorAll('.theme-swatch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const themeKey = btn.dataset.theme;
      if (!themePalettes[themeKey]) return;

      currentTheme = themeKey;
      stationery.dataset.accent = themeKey;
      const palette = themePalettes[themeKey];

      document.documentElement.style.setProperty('--color-gold-light', palette.light);
      document.documentElement.style.setProperty('--color-gold', palette.gold);
      document.documentElement.style.setProperty('--color-gold-dark', palette.dark);
      document.documentElement.style.setProperty('--color-gold-gradient', palette.grad);

      document.querySelectorAll('.theme-swatch-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');

      trackAnalyticsEvent('theme_selected', { theme: themeKey });
      trackMetaCustomEvent('ThemeSelected', { content_category: 'diy', theme: themeKey });
      updateExportConfigJson();
    });
  });

  // --- Export JSON Config Logic ---
  function getClientConfigObject() {
    return {
      doorStyleId: currentDoorId,
      theme: currentTheme,
      layout: inviteLayout,
      opening: {
        tapTitle: document.getElementById('inputTapTitle')?.value || '',
        tapSubtitle: document.getElementById('inputTapSubtitle')?.value || ''
      },
      couple: {
        groom: document.getElementById('inputGroom')?.value || '',
        bride: document.getElementById('inputBride')?.value || '',
        connector: document.getElementById('inputConnector')?.value || '',
      },
      headerInvocation: document.getElementById('inputOpeningLine')?.value || '',
      greetingSubtitle: document.getElementById('inputGreeting')?.value || '',
      invitationTagline: document.getElementById('inputTagline')?.value || '',
      event: {
        occasionType: getCurrentOccasion().type,
        occasionLabel: getCurrentOccasion().label,
        dateNum: document.getElementById('inputDateNum')?.value || '',
        month: document.getElementById('inputMonth')?.value || '',
        year: document.getElementById('inputYear')?.value || '',
        dayOfWeek: document.getElementById('inputDay')?.value || '',
        time: document.getElementById('inputTime')?.value || '',
        ...(venuePhoto.value && { venuePhoto: venuePhoto.value }),
        venueName: document.getElementById('inputVenue')?.value || '',
        locationAddress: document.getElementById('inputLocation')?.value || '',
        mapUrl: normaliseGoogleMapsUrl(document.getElementById('inputMapUrl')?.value),
        valetGate: document.getElementById('inputValetGate')?.value || '',
        revealButtonLabel: document.getElementById('inputRevealLabel')?.value || '',
        itineraryTitle: document.getElementById('inputItineraryTitle')?.value || '',
        itinerary: collectItineraryEvents(),
        dressCode: document.getElementById('inputDressCode')?.value || '',
        dietaryNotes: document.getElementById('inputDietaryNotes')?.value || '',
        guestNotes: collectGuestNotes(),
        showGuestNote: document.getElementById('showGuestNote').checked,
        rsvpPhone: getNormalizedRsvpPhone() ? `+${getNormalizedRsvpPhone()}` : (document.getElementById('inputRsvpPhone')?.value || ''),
      },
      closing: {
        quote: document.getElementById('inputQuote')?.value || '',
        attribution: document.getElementById('inputQuoteAttribution')?.value || ''
      },
      actions: {
        calendarLabel: document.getElementById('inputCalendarLabel')?.value || '',
        locationLabel: document.getElementById('inputLocationLabel')?.value || '',
        replyStyle: attendance.dataset.replyStyle,
        rsvpLabel: document.getElementById('inputRsvpLabel')?.value || '',
        replayLabel: document.getElementById('inputReplayLabel')?.value || ''
      },
      media: {
        audioTrackId: selectedTrackId,
        hasCustomAudio: Boolean(selectedAudioFile || retainedCustomAudio)
      },
      sections: collectCurrentSections()
    };
  }


  // --- Guided setup, passwordless account and cloud projects ---
  let signedInClient = null;
  let currentProjectId = null;
  let correctingInvitation = null;
  studioWalkthrough = setupStudioWalkthrough({
    enabled: false,
    activateTab: activateStudioTab,
    canStart: () => !correctingInvitation && !document.body.classList.contains('client-mode')
  });
  function syncEditorMode() {
    if (correctingInvitation) studioWalkthrough?.stop();
    document.body.classList.toggle('editing-paid', Boolean(correctingInvitation));
    document.getElementById('studioHeading').textContent = 'Edit invitation';
    document.querySelector('#builderActions [data-next-tab="tabPublish"]').textContent = 'Review & publish';
    document.getElementById('builderReviewTitle').textContent = correctingInvitation ? 'Review changes' : 'Checkout';
    if (correctingInvitation) document.getElementById('checkoutActions').classList.add('hidden');
  }
  let ownedInvitations = [];
  let cloudSaveTimer = null;
  const exitGuard = setupExitGuard(window);
  let correctionVersion = 0;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !cloudSaveTimer || correctingInvitation) return;
    clearTimeout(cloudSaveTimer);
    saveCloudProject({ quiet: true }).catch(() => {});
  });

  document.getElementById('editExistingInvitationBtn')?.addEventListener('click', () => {
    studioWalkthrough?.stop();
    activateStudioTab('tabDetails');
    builderUI.select('support');
    const accountAccordion = document.getElementById('accountAccordion');
    if (accountAccordion) accountAccordion.open = true;
    requestAnimationFrame(() => {
      const target = signedInClient && ownedInvitations.length
        ? document.getElementById('paidInvitationEditor')
        : document.getElementById('accountEmail');
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (target?.matches('input, select, button')) target.focus({ preventScroll: true });
    });
    trackAnalyticsEvent('edit_invitation_shortcut_clicked', { signed_in: Boolean(signedInClient) });
  });

  function setAccountMessage(message, type = '') {
    const element = document.getElementById('accountMessage');
    if (!element) return;
    element.textContent = message;
    element.dataset.type = type;
  }

  function setAccountState(client) {
    signedInClient = client;
    document.getElementById('draftSaveHint').textContent = client
      ? 'Changes save automatically on this device and to your account.'
      : 'Changes save automatically on this device. Sign in below to also save to your account.';
    document.querySelector('.account-summary-text strong').textContent = client
      ? 'Your account & published invitations'
      : 'Sign in to save across devices';
    if (!client) {
      if (correctingInvitation) exitGuard.clear();
      correctingInvitation = null;
      syncEditorMode();
      ownedInvitations = [];
      document.getElementById('paidInvitationEditor')?.classList.add('hidden');
      document.getElementById('musicCorrectionActions')?.classList.add('hidden');
      document.getElementById('paidCorrectionNotice')?.classList.add('hidden');
      document.getElementById('publishForm')?.classList.remove('hidden');
      document.querySelector('#tabPublish .publish-intro')?.classList.remove('hidden');
      document.querySelector('#tabPublish .publish-guidance')?.classList.remove('hidden');
      document.querySelector('.editor-save-actions')?.classList.remove('hidden');
    }
    document.getElementById('otpRequestForm')?.classList.toggle('hidden', Boolean(client));
    document.getElementById('accountGoogleGroup')?.classList.toggle('hidden', Boolean(client) || !accountGoogle.ready);
    // Google's script loads only once the account panel is open, never for guests or landing visitors.
    if (!client && document.getElementById('accountAccordion')?.open) ensureAccountGoogleButton();
    document.getElementById('otpVerifyForm')?.classList.add('hidden');
    document.getElementById('accountSignedIn')?.classList.toggle('hidden', !client);
    const emailLabel = document.getElementById('accountSignedInEmail');
    if (emailLabel) emailLabel.textContent = client?.email || '';
    const deliveryEmail = document.getElementById('publishEmail');
    if (deliveryEmail) {
      deliveryEmail.readOnly = Boolean(client);
      if (client) deliveryEmail.value = client.email;
      document.getElementById('deliveryHint').textContent = client
        ? 'Verified email for your link and receipt. Sign out to change it.'
        : 'Your receipt and live invitation link go here.';
    }
    if (publishCheckoutBtn && !checkoutBusy && !razorpayVerification) publishCheckoutBtn.textContent = paymentLabel();
    const editShortcut = document.getElementById('editExistingInvitationBtn');
    if (editShortcut) editShortcut.textContent = client ? 'Edit my invitation' : 'Edit a paid invitation';
  }

  async function loadLatestCloudProject() {
    if (!signedInClient) return;
    const response = await fetch('/api/projects/latest', { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const result = await response.json();
    if (result.project?.config) {
      currentProjectId = result.project.status === 'published' ? null : result.project.id;
      applyInvitationConfig(result.project.config, { fallbackLayout: result.project.status === 'published' ? 'classic' : NEW_INVITE_LAYOUT, upgradeDraftStyle: result.project.status === 'draft' });
      const slugInput = document.getElementById('publishSlug');
      // Never prefill the purchase address. The customer must deliberately choose it.
      if (slugInput) {
        slugInput.value = '';
        slugInput.dataset.edited = 'false';
      }
      setAccountMessage('Your latest cloud project is loaded.', 'success');
    }
  }


  async function loadOwnedInvitations() {
    const response = await fetch('/api/invitations/mine');
    if (!response.ok) return;
    ownedInvitations = (await response.json()).invitations || [];
    const select = document.getElementById('paidInvitationSelect');
    select.replaceChildren(new Option('Select an invitation', ''));
    for (const invitation of ownedInvitations) {
      select.add(new Option(`${invitation.config.couple.groom} & ${invitation.config.couple.bride} — ${invitation.slug}`, invitation.slug));
    }
    document.getElementById('paidInvitationEditor').classList.toggle('hidden', !ownedInvitations.length);
    if (ownedInvitations.length) {
      select.value = correctingInvitation?.slug || ownedInvitations[0].slug;
      select.dispatchEvent(new Event('change'));
    }
  }
  document.getElementById('paidInvitationSelect')?.addEventListener('change', (event) => {
    correctingInvitation = ownedInvitations.find((item) => item.slug === event.target.value) || null;
    syncEditorMode();
    const button = document.getElementById('saveCorrectionsBtn');
    const musicButton = document.getElementById('saveMusicCorrectionBtn');
    const correctionExpired = !correctingInvitation || correctingInvitation.editUntil * 1000 <= Date.now();
    button.disabled = correctionExpired;
    if (musicButton) musicButton.disabled = correctionExpired;
    document.getElementById('musicCorrectionActions')?.classList.toggle('hidden', !correctingInvitation);
    document.getElementById('paidCorrectionNotice')?.classList.toggle('hidden', !correctingInvitation);
    document.getElementById('publishForm')?.classList.toggle('hidden', Boolean(correctingInvitation));
    document.querySelector('#tabPublish .publish-intro')?.classList.toggle('hidden', Boolean(correctingInvitation));
    document.querySelector('#tabPublish .publish-guidance')?.classList.toggle('hidden', Boolean(correctingInvitation));
    document.querySelector('.editor-save-actions').classList.toggle('hidden', Boolean(correctingInvitation));
    if (!correctingInvitation) return;
    currentProjectId = null;
    selectedAudioFile = null;
    applyInvitationConfig(correctingInvitation.config);
    const deadline = new Date(correctingInvitation.editUntil * 1000).toLocaleString();
    const hosting = correctingInvitation.hostedUntil ? ` Guaranteed hosting included until ${new Date(correctingInvitation.hostedUntil * 1000).toLocaleDateString()}. Your guest link continues afterwards.` : ' Your guest link stays available.';
    document.getElementById('correctionStatus').textContent = button.disabled
      ? `The correction window ended on ${deadline}.${hosting}`
      : `Unlimited corrections until ${deadline}. Your link stays the same.${hosting}`;
    const musicStatus = document.getElementById('musicCorrectionStatus');
    if (musicStatus) musicStatus.textContent = button.disabled
      ? `The correction window ended on ${deadline}.${hosting}`
      : 'Your link stays the same.';
    document.getElementById('publishSlug').value = correctingInvitation.slug;
    setAccountMessage('Your paid invitation is loaded. The update button stays visible while you edit.');
  });
  document.getElementById('newInvitationBtn')?.addEventListener('click', () => {
    correctingInvitation = null;
    clearPresetUndo();
    scheduleCloudSave();
    setInviteLayout(NEW_INVITE_LAYOUT);
    syncEditorMode();
    currentProjectId = null;
    retainedCustomAudio = false;
    selectedAudioFile = null;
    document.getElementById('paidInvitationSelect').value = '';
    document.querySelector('.editor-save-actions').classList.remove('hidden');
    document.getElementById('saveCorrectionsBtn').disabled = true;
    document.getElementById('musicCorrectionActions')?.classList.add('hidden');
    document.getElementById('paidCorrectionNotice')?.classList.add('hidden');
    document.querySelector('#tabPublish .publish-intro')?.classList.remove('hidden');
    document.querySelector('#tabPublish .publish-guidance')?.classList.remove('hidden');
    const musicButton = document.getElementById('saveMusicCorrectionBtn');
    if (musicButton) musicButton.disabled = true;
    document.getElementById('publishSlug').dataset.edited = 'false';
    suggestPublishSlug();
    document.getElementById('publishSuccess').classList.add('hidden');
    document.getElementById('publishForm').classList.remove('hidden');
    document.getElementById('correctionStatus').textContent = 'Creating a new invitation from these details. Choose a new address at checkout.';
  });
  async function saveLiveInvitationCorrection(source = 'details') {
    if (!correctingInvitation) return;
    const target = correctingInvitation;
    const buttons = [document.getElementById('saveCorrectionsBtn'), document.getElementById('saveMusicCorrectionBtn')].filter(Boolean);
    const statuses = [document.getElementById('correctionStatus'), document.getElementById('musicCorrectionStatus')].filter(Boolean);
    const setCorrectionStatus = (message) => statuses.forEach((element) => { element.textContent = message; });
    if (selectedAudioFile && !document.getElementById('musicRightsCheck').checked) {
      setCorrectionStatus('Confirm that you have permission to use this music, then try again.');
      return;
    }
    buttons.forEach((button) => { button.disabled = true; });
    setCorrectionStatus(source === 'music' ? 'Uploading your music and updating the live invitation…' : 'Updating your invitation…');
    try {
      const body = new FormData();
      const config = getClientConfigObject();
      const version = correctionVersion;
      body.set('config', JSON.stringify(config));
      if (selectedAudioFile) body.set('audio', selectedAudioFile);
      try {
        const shareImage = await createSocialShareImage();
        if (shareImage) body.set('image', shareImage, 'preview.png');
      } catch (imageErr) {
        console.warn('Social share preview generation skipped:', imageErr);
      }
      const response = await fetch(`/api/invitations/${encodeURIComponent(target.slug)}`, { method: 'PATCH', body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The update failed. Please retry.');
      if (version === correctionVersion && target === correctingInvitation) exitGuard.clear();
      target.config = config;
      if (config.media.hasCustomAudio) target.config.media.audioUrl = `/media/${target.slug}/soundtrack?v=${Date.now()}`;
      setCorrectionStatus('Your live invitation is updated. Guests will see the change within one minute.');
      trackAnalyticsEvent('invitation_corrected');
    } catch (error) { setCorrectionStatus(error.message); }
    finally {
      const correctionExpired = target.editUntil * 1000 <= Date.now();
      buttons.forEach((button) => { button.disabled = correctionExpired; });
    }
  }

  document.getElementById('saveCorrectionsBtn')?.addEventListener('click', () => saveLiveInvitationCorrection('details'));
  document.getElementById('saveMusicCorrectionBtn')?.addEventListener('click', () => saveLiveInvitationCorrection('music'));

  async function refreshAccount() {
    try {
      const response = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
      if (!response.ok) return setAccountState(null);
      const result = await response.json();
      setAccountState(result.client);
      await loadLatestCloudProject();
      await loadOwnedInvitations();
    } catch {
      setAccountState(null);
    }
  }

  async function saveCloudProject({ quiet = false } = {}) {
    cloudSaveTimer = null;
    if (correctingInvitation) {
      if (!quiet) setAccountMessage('Preview your corrections, then select Publish changes below.');
      return { local: true };
    }
    const config = getClientConfigObject();
    try {
      localStorage.setItem('inviteStoryProgress', JSON.stringify(config));
      exitGuard.clear();
      setBuilderSaveStatus('Saved on this device');
    } catch (error) {
      exitGuard.arm();
      captureAmplitudeEvent('builder_save_failed', { stage: 'local' });
      setBuilderSaveStatus('Draft not saved', 'Your changes could not be saved. Keep this page open and try saving again.');
      throw error;
    }
    if (!signedInClient) {
      if (!quiet) setAccountMessage('Saved on this device. Sign in to save across devices.', 'success');
      return { local: true };
    }
    try {
      const response = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: currentProjectId, slug: document.getElementById('publishSlug')?.value || '', config })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Cloud save failed.');
      currentProjectId = result.project.id;
      setBuilderSaveStatus('Saved to your account');
      if (!quiet) setAccountMessage('Saved securely to your Vowvel account.', 'success');
      return result.project;
    } catch (error) {
      captureAmplitudeEvent('builder_save_failed', { stage: 'account_sync' });
      setBuilderSaveStatus('Saved on this device only', 'Your draft is saved here, but account sync failed. Retry to save across devices.');
      throw error;
    }
  }

  function scheduleCloudSave() {
    if (isFreshDemo) return;
    queueMicrotask(() => {
      builderUI.refresh();
      importEditor.refreshComparison();
    });
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
    if (correctingInvitation) {
      correctionVersion++;
      exitGuard.arm();
      setBuilderSaveStatus('Changes not published');
      return;
    }
    setBuilderSaveStatus('Saving…');
    cloudSaveTimer = setTimeout(() => saveCloudProject({ quiet: true }).catch(() => {}), 1200);
  }

  function setBuilderSaveStatus(message, error = '') {
    const status = document.getElementById('builderSaveStatus');
    const state = error ? 'error' : message.startsWith('Saved') ? 'saved' : message === 'Saving…' ? 'saving' : '';
    if (status.textContent !== message) status.textContent = message;
    if (status.dataset.state !== state) status.dataset.state = state;
    // Keep recovery instructions visible until saving succeeds.
    if (message === 'Saving…') return;
    document.getElementById('builderSaveError').textContent = error;
    document.getElementById('builderSaveNotice').hidden = !error;
  }

  document.getElementById('otpRequestForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = document.getElementById('accountEmail')?.value.trim() || '';
    const button = document.getElementById('sendOtpBtn');
    button.disabled = true;
    setAccountMessage('Sending your secure code…');
    try {
      const response = await fetch('/api/auth/request-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The code could not be sent.');
      document.getElementById('otpVerifyForm')?.classList.remove('hidden');
      document.getElementById('accountOtp')?.focus();
      setAccountMessage(`Code sent to ${email}. It expires in 10 minutes.`, 'success');
      trackAnalyticsEvent('login_code_requested');
    } catch (error) {
      setAccountMessage(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('accountAccordion')?.addEventListener('toggle', (event) => {
    if (event.currentTarget.open && !signedInClient) ensureAccountGoogleButton();
  });

  function ensureAccountGoogleButton() {
    if (accountGoogle.mounting) return;
    accountGoogle.mounting = mountGoogleSignIn(document.getElementById('accountGoogleBtn'), handleCustomerGoogleCredential, { theme: 'filled_black', width: 280 })
      .then((shown) => {
        accountGoogle.ready = shown;
        document.getElementById('accountGoogleGroup')?.classList.toggle('hidden', !shown || Boolean(signedInClient));
      });
  }

  async function handleCustomerGoogleCredential(credential) {
    setAccountMessage('Signing in with Google…');
    try {
      const result = await postGoogleCredential('/api/auth/google', credential);
      await completeAccountSignIn(result.client, 'google');
    } catch (error) {
      setAccountMessage(error.message, 'error');
    }
  }

  async function completeAccountSignIn(client, method) {
    const access = document.getElementById('customerAccess');
    const checkout = access.open && access.dataset.checkout === 'true';
    const returning = access.open;
    if (returning) access.close();
    setAccountState(client);
    setAccountMessage('Signed in. Your work now saves across devices.', 'success');
    trackAnalyticsEvent('login', { method });
    trackMetaEvent('CompleteRegistration', { content_category: 'diy', status: true });
    if (checkout) {
      // Preserve the checkout draft even if this account already owns a project.
      clearTimeout(cloudSaveTimer);
      currentProjectId = null;
      publishEmail.value = client.email;
      await saveCloudProject({ quiet: true });
      publishCheckoutBtn.textContent = paymentLabel();
      setPublishMessage('Email verified. Review your invitation and continue to payment.', 'success');
      publishCheckoutBtn.focus();
      return;
    }
    await loadLatestCloudProject();
    await loadOwnedInvitations();
    if (returning) {
      openStudioDashboard();
      document.getElementById('editExistingInvitationBtn').click();
    }
    if (!currentProjectId && !correctingInvitation) await saveCloudProject({ quiet: true });
  }

  document.getElementById('otpVerifyForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = document.getElementById('accountEmail')?.value.trim() || '';
    const code = document.getElementById('accountOtp')?.value.trim() || '';
    const button = document.getElementById('verifyOtpBtn');
    button.disabled = true;
    try {
      const response = await fetch('/api/auth/verify-code', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Sign-in failed.');
      await completeAccountSignIn(result.client, 'email_otp');
    } catch (error) {
      setAccountMessage(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById('accountLogoutBtn')?.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    currentProjectId = null;
    publishEmail.value = '';
    setAccountState(null);
    setAccountMessage('Signed out. This browser will continue keeping a local copy.');
    trackAnalyticsEvent('logout');
  });

  function updateBuildGuide(published = false) {
    const config = getClientConfigObject();
    const ready = {
      details: Boolean(config.couple.groom && config.couple.bride && config.event.venueName),
      doors: Boolean(config.doorStyleId),
      music: true,
      colors: Boolean(config.theme),
      publish: published || !document.getElementById('publishSuccess')?.classList.contains('hidden')
    };
    Object.entries(ready).forEach(([key, complete]) => {
      document.querySelector(`[data-guide="${key}"]`)?.classList.toggle('complete', complete);
    });
    const label = document.getElementById('guideProgressLabel');
    const activeStep = document.getElementById('tabPublish')?.classList.contains('active') ? 4 : 3;
    if (label) label.textContent = ready.publish ? 'Invitation is live' : `Step ${activeStep} of 4`;
  }

  document.querySelectorAll('#editorForm input, #editorForm textarea, #editorForm select, #publishEmail, #publishSlug').forEach((element) => {
    element.addEventListener('input', () => { updateBuildGuide(); scheduleCloudSave(); });
  });
  document.querySelectorAll('.theme-swatch-btn').forEach((element) => {
    element.addEventListener('click', () => { updateBuildGuide(); scheduleCloudSave(); });
  });
  document.getElementById('localAudioFileInput')?.addEventListener('change', () => { updateBuildGuide(); scheduleCloudSave(); });
  updateBuildGuide();
  refreshAccount();

  function updateExportConfigJson() {
    const configBox = document.getElementById('configJsonOutput');
    if (configBox) {
      configBox.value = JSON.stringify(getClientConfigObject(), null, 2);
    }
  }

  // Copy & Download JSON Handlers
  const copyConfigBtn = document.getElementById('copyConfigJsonBtn');
  if (copyConfigBtn) {
    copyConfigBtn.addEventListener('click', () => {
      const jsonText = document.getElementById('configJsonOutput')?.value;
      if (jsonText) {
        navigator.clipboard.writeText(jsonText).then(() => {
          copyConfigBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block; vertical-align:-1px; margin-right:4px;"><polyline points="20 6 9 17 4 12"/></svg>Copied to Clipboard!';
          setTimeout(() => copyConfigBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline-block; vertical-align:-1px; margin-right:4px;"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>Copy Client JSON Config', 2000);
        });
      }
    });
  }

  const downloadConfigBtn = document.getElementById('downloadConfigJsonBtn');
  if (downloadConfigBtn) {
    downloadConfigBtn.addEventListener('click', () => {
      const jsonText = document.getElementById('configJsonOutput')?.value;
      if (jsonText) {
        const groom = document.getElementById('inputGroom')?.value || 'client';
        const bride = document.getElementById('inputBride')?.value || 'invitation';
        const blob = new Blob([jsonText], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `config-${groom.toLowerCase()}-${bride.toLowerCase()}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
    });
  }

  // --- 1-Click Client Build Package Exporter (Netlify / Vercel Ready) ---
  const generateClientBuildBtn = document.getElementById('generateClientBuildBtn');
  if (generateClientBuildBtn) {
    generateClientBuildBtn.addEventListener('click', async () => {
      const btn = generateClientBuildBtn;
      btn.innerText = '⌛ Generating Client Package...';

      try {
        console.log('Starting Client ZIP Build package generation...');
        const groom = document.getElementById('inputGroom')?.value || 'Client';
        const bride = document.getElementById('inputBride')?.value || 'Invitation';
        const clientSlug = `${groom.toLowerCase()}-and-${bride.toLowerCase()}`.replace(/[^a-z0-9-]/g, '-');

        const zip = new JSZip();

        // 1. Get HTML Content safely
        let indexHtmlText = '';
        try {
          const res = await fetch('./index.html');
          if (res.ok) {
            const t = await res.text();
            if (t && t.includes('<!DOCTYPE')) indexHtmlText = t;
          }
        } catch (e) {
          /* Fallback to document outerHTML if fetch fails */
        }
        if (!indexHtmlText || indexHtmlText.trim().length < 50) {
          indexHtmlText = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
        }

        // Standardize bundle links in standalone HTML
        indexHtmlText = indexHtmlText.replace(/<link[^>]*rel="stylesheet"[^>]*href="[^"]*assets\/index-[^"]*\.css"[^>]*>/gi, '<link rel="stylesheet" href="./style.css">');
        indexHtmlText = indexHtmlText.replace(/<script[^>]*src="[^"]*assets\/index-[^"]*\.js"[^>]*><\/script>/gi, '<script type="module" src="./main.js"></script>');

        // Parse DOM and strip all Studio/Admin/Console elements for clean client deliverable
        try {
          const parser = new DOMParser();
          const doc = parser.parseFromString(indexHtmlText, 'text/html');

          ['openStudioBtn', 'toggleClientModeBtn', 'exitClientModeBtn', 'toggleConsoleBtn', 'studioDashboard', 'consoleModal', 'doorModal', 'editorModal', 'doorSelectBtn', 'editDetailsBtn', 'landingFloatingCta', 'supportWhatsappBtn', 'demoConversionCard'].forEach(id => {
            const el = doc.getElementById(id);
            if (el) el.remove();
          });

          // Strip brand tag (.brand-tag) completely for pure client deliverable
          const brandTag = doc.querySelector('.brand-tag');
          if (brandTag) brandTag.remove();

          // Ensure style.css link is present
          const cssLink = doc.querySelector('link[href="./style.css"]');
          if (!cssLink) {
            const newLink = doc.createElement('link');
            newLink.rel = 'stylesheet';
            newLink.href = './style.css';
            doc.head.appendChild(newLink);
          }

          // Pre-bake door ID on body attribute for client deliverable
          const doorId = currentDoorId || '1';
          doc.body.setAttribute('data-door-id', doorId);
          doc.body.classList.add('client-mode', 'deliverable-mode');

          // Ensure poster image, video, poster attribute, and preload links match selected doorId
          const posterEl = doc.getElementById('doorPoster');
          if (posterEl) posterEl.src = `./assets/doors/${doorId}.png`;

          const videoEl = doc.getElementById('doorVideo');
          if (videoEl) {
            videoEl.src = `./assets/doors/${doorId}.mp4`;
            videoEl.setAttribute('poster', `./assets/doors/${doorId}.png`);
            videoEl.setAttribute('preload', 'auto');
          }

          const sourceEl = doc.getElementById('videoSource');
          if (sourceEl) sourceEl.src = `./assets/doors/${doorId}.mp4`;

          const preloadPosterEl = doc.getElementById('preloadPoster') || doc.querySelector('link[rel="preload"][as="image"]');
          if (preloadPosterEl) preloadPosterEl.href = `./assets/doors/${doorId}.png`;

          const preloadVideoEl = doc.getElementById('preloadVideo') || doc.querySelector('link[rel="preload"][as="video"]');
          if (preloadVideoEl) preloadVideoEl.href = `./assets/doors/${doorId}.mp4`;

          indexHtmlText = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
        } catch (e) {
          console.warn('DOMParser cleanup note:', e);
        }

        // Pre-bake every customizable line safely into the standalone client HTML.
        const exportTextBindings = {
          inputTapTitle: 'displayTapTitle', inputTapSubtitle: 'displayTapSubtitle',
          inputGroom: 'displayGroom', inputBride: 'displayBride', inputConnector: 'displayConnector',
          inputOpeningLine: 'displayOpeningLine',
          inputGreeting: 'displayGreeting', inputTagline: 'displayTagline',
          inputDateNum: 'displayDateNum', inputMonth: 'displayMonth', inputYear: 'displayYear',
          inputDay: 'displayDay', inputTime: 'displayTime', inputVenue: 'displayVenue', inputLocation: 'displayLocation',
          inputRevealLabel: 'displayRevealLabel',
          inputItineraryTitle: 'displayItineraryTitle',
          inputQuote: 'displayQuote', inputQuoteAttribution: 'displayQuoteAttribution',
          inputCalendarLabel: 'displayCalendarLabel', inputLocationLabel: 'displayLocationLabel', inputRsvpLabel: 'displayRsvpLabel', inputReplayLabel: 'displayReplayLabel'
        };
        const exportDoc = new DOMParser().parseFromString(indexHtmlText, 'text/html');
        exportDoc.querySelector('.attendance')?.setAttribute('data-reply-style', attendance.dataset.replyStyle);
        Object.entries(exportTextBindings).forEach(([inputId, displayId]) => {
          const display = exportDoc.getElementById(displayId);
          if (display) display.textContent = document.getElementById(inputId)?.value || '';
        });
        renderGuestNote(exportDoc);
        // Pre-bake every itinerary event into the standalone timeline
        const exportTimeline = exportDoc.getElementById('timelineWrapper');
        const exportTimelineTemplate = exportDoc.getElementById('timelineItemTemplate');
        if (exportTimeline && exportTimelineTemplate) {
          exportTimeline.innerHTML = '';
          collectItineraryEvents().forEach((event) => {
            const node = exportTimelineTemplate.content.firstElementChild.cloneNode(true);
            illustrateTime(node, event);
            node.querySelector('[data-field="title"]').textContent = event.title;
            node.querySelector('[data-field="description"]').textContent = event.description;
            exportTimeline.appendChild(node);
          });
        }
        syncStoryContent(exportDoc);
        const sections = collectCurrentSections();
        exportDoc.querySelectorAll('[data-section]').forEach(node => {
          node.classList.toggle('section-hidden', sections[node.dataset.section] === false);
        });
        indexHtmlText = '<!DOCTYPE html>\n' + exportDoc.documentElement.outerHTML;

        // Pre-bake selected door poster, video paths, and link preload href
        const doorId = currentDoorId || '1';
        const exportPosterUrl = doorPosterUrl(doorId);
        const exportVideoUrl = doorVideoUrl(doorId);
        indexHtmlText = indexHtmlText.replace(/href="\.?\/assets\/doors\/[^"]*\.png"/g, `href="${exportPosterUrl}"`);
        indexHtmlText = indexHtmlText.replace(/src="\.?\/assets\/doors\/[^"]*\.png"/g, `src="${exportPosterUrl}"`);
        indexHtmlText = indexHtmlText.replace(/src="\.?\/assets\/doors\/[^"]*\.mp4"/g, `src="${exportVideoUrl}"`);

        zip.file('index.html', indexHtmlText);

        // 2. Get style.css content safely (supporting Vite hashed asset paths)
        let styleCssText = '';
        const cssLinkEl = document.querySelector('link[rel="stylesheet"]:not([href*="googleapis"])');
        if (cssLinkEl && cssLinkEl.href) {
          try {
            const r = await fetch(cssLinkEl.href);
            if (r.ok) styleCssText = await r.text();
          } catch(e) {}
        }
        if (!styleCssText) {
          try {
            const r = await fetch('./style.css');
            if (r.ok) styleCssText = await r.text();
          } catch(e) {}
        }
        zip.file('style.css', styleCssText || '/* Vowvel Wedding Invitation Styles */');

        // 3. Get main.js content safely (supporting Vite hashed asset paths)
        let mainJsText = '';
        const scriptEl = document.querySelector('script[src*="assets/"], script[src="./main.js"], script[src="/main.js"]');
        if (scriptEl && scriptEl.src) {
          try {
            const r = await fetch(scriptEl.src);
            if (r.ok) mainJsText = await r.text();
          } catch(e) {}
        }
        if (!mainJsText) {
          try {
            const r = await fetch('./main.js');
            if (r.ok) mainJsText = await r.text();
          } catch(e) {}
        }

        // Pre-bake currentDoorId in main.js export
        if (mainJsText) {
          mainJsText = mainJsText.replace(/let currentDoorId = [^;]+;/, `let currentDoorId = '${doorId}';`);
        }
        zip.file('main.js', mainJsText || `let currentDoorId = '${doorId}'; console.log("Client script ready.");`);

        // 4. Add client configuration JSON & Netlify/Vercel performance headers
        zip.file('client-config.json', JSON.stringify(getClientConfigObject(), null, 2));

        zip.file('vercel.json', JSON.stringify({
          cleanUrls: true,
          trailingSlash: false,
          headers: [
            { source: "/assets/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
            { source: "/(.*)", headers: [{ key: "X-Content-Type-Options", value: "nosniff" }] }
          ]
        }, null, 2));

        zip.file('_headers', `/*\n  X-Frame-Options: SAMEORIGIN\n  X-Content-Type-Options: nosniff\n\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`);

        // 5. Fetch ONLY the selected door image and video for lightweight client export
        const imgPath = `assets/doors/${doorId}.png`;
        const vidPath = `assets/doors/${doorId}.mp4`;

        // Selected Image asset
        try {
          let imgData = null;
          if (window.electronAPI && typeof window.electronAPI.readAssetBinary === 'function') {
            imgData = await window.electronAPI.readAssetBinary(imgPath);
          }
          if (!imgData) {
            let r = await fetch(`./${imgPath}`).catch(() => null);
            if (!r || !r.ok) r = await fetch(`/${imgPath}`).catch(() => null);
            if (r && r.ok) imgData = await r.blob();
          }
          if (imgData) {
            zip.file(imgPath, imgData);
            console.log(`[ZIP Export] Packaged selected image: ${imgPath}`);
          } else {
            console.warn(`[ZIP Export] Failed to read selected image asset: ${imgPath}`);
          }
        } catch(e) {
          console.warn(`[ZIP Export] Image error for ${imgPath}:`, e);
        }

        // Selected Video asset
        try {
          let vidData = null;
          if (window.electronAPI && typeof window.electronAPI.readAssetBinary === 'function') {
            vidData = await window.electronAPI.readAssetBinary(vidPath);
          }
          if (!vidData) {
            let r = await fetch(`./${vidPath}`).catch(() => null);
            if (!r || !r.ok) r = await fetch(`/${vidPath}`).catch(() => null);
            if (r && r.ok) vidData = await r.blob();
          }
          if (vidData) {
            zip.file(vidPath, vidData);
            console.log(`[ZIP Export] Packaged selected video: ${vidPath}`);
          } else {
            console.warn(`[ZIP Export] Failed to read selected video asset: ${vidPath}`);
          }
        } catch(e) {
          console.warn(`[ZIP Export] Video error for ${vidPath}:`, e);
        }

        // 6. Generate & Trigger Download
        console.log('Zipping files and triggering download...');
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        const zipUrl = URL.createObjectURL(zipBlob);
        const a = document.createElement('a');
        a.href = zipUrl;
        a.download = `client-build-${clientSlug}.zip`;
        a.click();
        URL.revokeObjectURL(zipUrl);

        console.log('Client build ZIP generated and downloaded successfully!');
        btn.innerText = 'Client Zip Downloaded!';
        setTimeout(() => btn.innerText = 'Generate Netlify / Vercel Zip Build', 3000);

      } catch (err) {
        console.error('Failed to generate client build zip:', err);
        btn.innerText = 'Build failed — try again';
        setTimeout(() => btn.innerText = 'Generate Netlify / Vercel Zip Build', 3000);
      }
    });
  }

  // Initialize JSON text output on load
  updateExportConfigJson();

  // --- Music Tab Controls Wiring ---
  const musicPlayPauseBtn = document.getElementById('musicPlayPauseBtn');
  const musicStopBtn = document.getElementById('musicStopBtn');
  const musicMuteBtn = document.getElementById('musicMuteBtn');
  const musicVolumeSlider = document.getElementById('musicVolumeSlider');
  function setMusicControlsEnabled(enabled) {
    [musicPlayPauseBtn, musicStopBtn, musicMuteBtn, musicVolumeSlider].forEach((control) => {
      if (control) control.disabled = !enabled;
    });
  }

  // Custom audio is normalized to a compact, mono 30-second WAV before preview/upload.
  const localAudioFileInput = document.getElementById('localAudioFileInput');
  const audioFileName = document.getElementById('audioFileName');
  const musicRightsRow = document.getElementById('musicRightsRow');
  let audioSelectionVersion = 0;
  const weddingTrackSelect = document.getElementById('weddingTrackSelect');
  for (const track of WEDDING_TRACKS) {
    const option = document.createElement('option');
    option.value = track.id;
    option.textContent = track.title;
    weddingTrackSelect?.append(option);
  }
  function renderMusicCredit() {
    const credit = document.getElementById('musicCredit');
    const track = findWeddingTrack(selectedTrackId);
    credit.replaceChildren();
    credit.classList.toggle('hidden', !track);
    if (!track) return;
    credit.append(`“${track.title}” by Kevin MacLeod — `);
    const source = document.createElement('a');
    source.href = track.source; source.textContent = 'incompetech.com';
    source.target = '_blank'; source.rel = 'noopener noreferrer';
    const license = document.createElement('a');
    license.href = track.license; license.textContent = 'CC BY 4.0';
    license.target = '_blank'; license.rel = 'noopener noreferrer';
    credit.append(source, ' · ', license);
  }
  weddingTrackSelect?.addEventListener('change', () => {
    ++audioSelectionVersion;
    selectedAudioFile = null;
    retainedCustomAudio = false;
    selectedTrackId = findWeddingTrack(weddingTrackSelect.value)?.id || null;
    localAudioFileInput.value = '';
    musicRightsRow?.classList.add('hidden');
    const track = findWeddingTrack(selectedTrackId);
    stopAllAudio();
    if (track) playLocalAudioFile(track.url, track.title);
    else if (localAudioElement) { localAudioElement.removeAttribute('src'); localAudioElement.load(); }
    setMusicControlsEnabled(Boolean(track));
    audioFileName.textContent = track ? 'Included soundtrack selected' : 'No music selected';
    document.getElementById('nowPlayingTitle').textContent = track?.title || 'No music selected';
    renderMusicCredit();
    updateExportConfigJson();
    scheduleCloudSave();
    trackAnalyticsEvent('included_music_selected', { track_id: selectedTrackId || 'none' });
  });

  if (localAudioFileInput) {
    localAudioFileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (file) {
        trackAnalyticsEvent('music_upload_started');
        const selectionVersion = ++audioSelectionVersion;
        selectedAudioFile = null;
        selectedTrackId = null;
        retainedCustomAudio = false;
        document.getElementById('weddingTrackSelect').value = '';
        renderMusicCredit();
        if (audioFileName) audioFileName.textContent = 'Trimming the first 30 seconds…';
        try {
          const trimmedFile = await trimAudioForUpload(file);
          if (selectionVersion !== audioSelectionVersion) return;
          selectedAudioFile = trimmedFile;
          musicRightsRow?.classList.remove('hidden');
          setMusicControlsEnabled(true);
          const seconds = Math.min(MAX_CUSTOM_AUDIO_SECONDS, Math.max(1, Math.round(trimmedFile.size / (CUSTOM_AUDIO_SAMPLE_RATE * 2))));
          if (audioFileName) audioFileName.textContent = `${file.name} · first ${seconds}s ready`;

          playLocalAudioFile(trimmedFile, `${file.name} (first ${seconds}s)`);
          trackAnalyticsEvent('music_upload_ready', { duration_seconds: seconds });
          trackMetaCustomEvent('MusicPrepared', { content_category: 'diy' });
          updateExportConfigJson();
        } catch (error) {
          if (selectionVersion !== audioSelectionVersion) return;
          selectedAudioFile = null;
          musicRightsRow?.classList.add('hidden');
          setMusicControlsEnabled(false);
          e.target.value = '';
          if (audioFileName) audioFileName.textContent = error.message;
          trackAnalyticsEvent('music_upload_failed');
          console.warn('[Audio] Could not prepare custom music:', error);
        }
        builderUI.refresh();
      }
    });
  }

  document.querySelector('label[for="localAudioFileInput"]')?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      localAudioFileInput?.click();
    }
  });

  // Play / Pause Toggle
  if (musicPlayPauseBtn) {
    musicPlayPauseBtn.addEventListener('click', () => {
      if (isAudioPlaying) {
        localAudioElement?.pause();
        isAudioPlaying = false;
        updateMusicUIState(0);
      } else {
        if (localAudioElement && localAudioElement.src) {
          localAudioElement.play().then(() => {
            isAudioPlaying = true;
            updateMusicUIState(1);
          }).catch((error) => {
            isAudioPlaying = false;
            updateMusicUIState(0);
            console.debug('[Audio] Playback requires guest interaction.', error);
          });
        }
      }
    });
  }

  // Stop Button
  if (musicStopBtn) {
    musicStopBtn.addEventListener('click', () => {
      stopAllAudio();
    });
  }

  // Mute / Unmute Button
  if (musicMuteBtn) {
    musicMuteBtn.addEventListener('click', () => {
      isAudioMuted = !isAudioMuted;
      if (localAudioElement) localAudioElement.muted = isAudioMuted;

      const volIcon = document.getElementById('musicVolIcon');
      const muteIcon = document.getElementById('musicMuteIcon');
      if (volIcon) volIcon.classList.toggle('hidden', isAudioMuted);
      if (muteIcon) muteIcon.classList.toggle('hidden', !isAudioMuted);

      if (audioIconOn) audioIconOn.classList.toggle('hidden', isAudioMuted);
      if (audioIconOff) audioIconOff.classList.toggle('hidden', !isAudioMuted);
    });
  }

  // Volume Slider
  if (musicVolumeSlider) {
    musicVolumeSlider.addEventListener('input', (e) => {
      currentVolume = parseInt(e.target.value, 10);
      if (localAudioElement) {
        localAudioElement.volume = isAudioMuted ? 0 : (currentVolume / 100);
      }
      if (currentVolume > 0 && isAudioMuted) {
        isAudioMuted = false;
        if (localAudioElement) localAudioElement.muted = false;
        const volIcon = document.getElementById('musicVolIcon');
        const muteIcon = document.getElementById('musicMuteIcon');
        if (volIcon) volIcon.classList.remove('hidden');
        if (muteIcon) muteIcon.classList.add('hidden');
        if (audioIconOn) audioIconOn.classList.remove('hidden');
        if (audioIconOff) audioIconOff.classList.add('hidden');
      }
    });
  }

  // --- Header Audio Toggle Button ---
  if (audioToggleBtn) {
    audioToggleBtn.addEventListener('click', () => {
      isAudioMuted = !isAudioMuted;
      video.muted = isAudioMuted;
      if (localAudioElement) localAudioElement.muted = isAudioMuted;

      if (isAudioMuted) {
        if (audioIconOn) audioIconOn.classList.add('hidden');
        if (audioIconOff) audioIconOff.classList.remove('hidden');
      } else {
        if (audioIconOn) audioIconOn.classList.remove('hidden');
        if (audioIconOff) audioIconOff.classList.add('hidden');
        getAudioContext();
        if ((isPlaying || hasOpened) && localAudioElement?.paused) startInvitationAudio();
      }
    });
  }

  // --- Hosted Publishing, R2 Upload & Razorpay Checkout ---
  const publishForm = document.getElementById('publishForm');
  const publishEmail = document.getElementById('publishEmail');
  const publishSlug = document.getElementById('publishSlug');
  const slugStatus = document.getElementById('slugStatus');
  const publishMessage = document.getElementById('publishMessage');
  const publishCheckoutBtn = document.getElementById('publishCheckoutBtn');
  const musicRightsCheck = document.getElementById('musicRightsCheck');
  const metaEmailConsentCheck = document.getElementById('metaEmailConsentCheck');
  const couponCodeInput = document.getElementById('couponCode');
  const couponStatus = document.getElementById('couponStatus');
  const applyCouponBtn = document.getElementById('applyCouponBtn');
  const extendValidity = document.getElementById('extendValidity');
  let couponDiscountBps = 0;
  let appliedCouponCode = '';
  let razorpayVerification = null;
  let publishSettings = { rootDomain: 'invitestory.in', priceLabel: '₹1,999', amountPaise: 199900, currency: 'INR', market: 'india', provider: 'razorpay' };
  const paymentRegionHelp = document.getElementById('paymentRegionHelp');
  const checkoutPaymentMethods = document.getElementById('checkoutPaymentMethods');
  const couponAppliedChip = document.getElementById('couponAppliedChip');
  let settingsRequest = 0;
  let checkoutBusy = false;
  let metaCheckoutTrackedFor = '';
  let checkoutAmount = 199900;
  let slugCheckTimer = null;

  function normaliseSlug(value) {
    return value.toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 40);
  }

  function setPublishMessage(message, type = '') {
    if (!publishMessage) return;
    const recovery = document.getElementById('paypalRecovery');
    const target = recovery.classList.contains('hidden') ? publishMessage : document.getElementById('recoveryMessage');
    target.textContent = message;
    target.dataset.type = type;
  }

  function formatCheckoutPrice(amountPaise) {
    const isUSD = publishSettings.currency === 'USD';
    const locale = isUSD ? 'en-US' : 'en-IN';
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: publishSettings.currency || 'INR',
      minimumFractionDigits: amountPaise % 100 === 0 ? 0 : 2,
      maximumFractionDigits: amountPaise % 100 === 0 ? 0 : 2
    }).format(amountPaise / 100);
  }

  function selectedValidityMonths() { return extendValidity.checked ? 12 : 6; }
  function refreshHostingAdvice() {
    const months = selectedValidityMonths();
    const advice = hostingAdvice(document.getElementById('smartDatePicker').value, months);
    const note = document.getElementById('hostingAdvice');
    const period = document.getElementById('checkoutDockPeriod');
    period.textContent = `${months} months included`;
    note.hidden = !advice;
    if (!advice) {
      note.querySelector('strong').textContent = '';
      note.querySelector('span').textContent = '';
      return;
    }
    const format = date => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const end = format(advice.deadline);
    const event = format(advice.event);
    note.dataset.state = advice.state;
    const covered = advice.state === 'covered';
    const beyond = advice.state === 'beyond';
    if (!covered) period.textContent = `${months} months · Ends before event`;
    note.querySelector('strong').textContent = covered ? 'Your date is covered'
      : beyond ? 'Consider publishing closer to your event' : 'Consider 12 months';
    note.querySelector('span').textContent = covered
      ? `Publish today and your link is guaranteed through ${end}, past your event on ${event}.`
      : beyond ? `If you publish today, even 12 months of guaranteed hosting would end on ${end}, before your event on ${event}.`
      : `If you publish today, six months of guaranteed hosting ends on ${end}. Choose 12 months to cover ${event}.`;
  }
  function refreshCheckoutQuote() {
    if (checkoutBusy || pendingPayPal || razorpayVerification) return;
    const months = selectedValidityMonths();
    const quote = invitationQuote(publishSettings.amountPaise, publishSettings.currency, months, couponDiscountBps);
    checkoutAmount = quote.amount;
    document.getElementById('publishPrice').textContent = formatCheckoutPrice(quote.amount - quote.extensionAmount);
    updateTotal(document.getElementById('checkoutDockPrice'), formatCheckoutPrice(quote.amount));
    document.getElementById('checkoutPlanMonths').textContent = `${months} months`;
    refreshHostingAdvice();
    document.getElementById('checkoutValiditySummary').textContent = couponDiscountBps ? 'Coupon applied to base price' : 'Hosting & unlimited edits';
    document.getElementById('extensionPriceLabel').textContent = `+${formatCheckoutPrice(extensionPrice(publishSettings.currency))}`;
    const original = document.getElementById('publishOriginalPrice');
    original.textContent = formatCheckoutPrice(publishSettings.amountPaise);
    original.classList.toggle('hidden', !couponDiscountBps);
    publishCheckoutBtn.textContent = paymentLabel();
  }
  extendValidity.addEventListener('change', () => {
    refreshCheckoutQuote();
    trackAnalyticsEvent('validity_option_selected', { validity_months: selectedValidityMonths(), currency: publishSettings.currency });
  });

  async function applyCoupon() {
    if (checkoutBusy || razorpayVerification || pendingPayPal) return;
    const code = String(couponCodeInput?.value || '').toUpperCase().trim();
    const couponMarket = publishSettings.market;
    if (!code) {
      appliedCouponCode = ''; couponDiscountBps = 0; refreshCheckoutQuote();
      if (couponAppliedChip) couponAppliedChip.classList.add('hidden');
      if (couponStatus) couponStatus.textContent = 'Partner codes are applied automatically from invite links.';
      return;
    }
    applyCouponBtn.disabled = true;
    if (couponStatus) couponStatus.textContent = 'Checking coupon…';
    try {
      const response = await fetch(`/api/coupons/${encodeURIComponent(code)}?region=${couponMarket}&months=${selectedValidityMonths()}`);
      const result = await response.json();
      if (couponMarket !== publishSettings.market || code !== couponCodeInput.value.toUpperCase().trim() || checkoutBusy) return;
      if (!response.ok || !result.valid) throw new Error(result.error || 'This coupon code is not valid.');
      appliedCouponCode = result.code;
      couponDiscountBps = result.discountPercent * 100;
      couponCodeInput.value = result.code;
      refreshCheckoutQuote();
      const savedText = `${result.discountPercent}% off (${formatCheckoutPrice(result.discountPaise)} saved)`;
      if (couponStatus) couponStatus.textContent = `${result.discountPercent}% off your invitation. You save ${formatCheckoutPrice(result.discountPaise)}. The extension price stays the same.`;
      if (couponAppliedChip) {
        couponAppliedChip.textContent = `✓ Code ${result.code} applied — ${savedText}`;
        couponAppliedChip.classList.remove('hidden');
      }
      trackAnalyticsEvent('coupon_applied', { coupon_code: result.code });
    } catch (error) {
      if (couponMarket !== publishSettings.market || code !== couponCodeInput.value.toUpperCase().trim()) return;
      captureAmplitudeEvent('coupon_rejected');
      appliedCouponCode = ''; couponDiscountBps = 0; refreshCheckoutQuote();
      if (couponAppliedChip) couponAppliedChip.classList.add('hidden');
      if (couponStatus) couponStatus.textContent = error.message;
    } finally { applyCouponBtn.disabled = checkoutBusy; }
  }

  applyCouponBtn?.addEventListener('click', applyCoupon);
  couponCodeInput?.addEventListener('input', () => {
    appliedCouponCode = ''; couponDiscountBps = 0; refreshCheckoutQuote();
    if (couponAppliedChip) couponAppliedChip.classList.add('hidden');
    couponCodeInput.value = couponCodeInput.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (couponStatus) couponStatus.textContent = 'Select Apply to validate this code.';
  });

  function lockCheckoutOptions(locked) {
    extendValidity.disabled = locked;
    couponCodeInput.disabled = locked;
    applyCouponBtn.disabled = locked;
    document.querySelectorAll('[name="paymentRegion"]').forEach(input => { input.disabled = locked; });
  }

  function paymentLabel() {
    if (publishSettings.available && publishSettings.verifyDeliveryEmail && !signedInClient) return 'Verify email to continue';
    return publishSettings.testCheckout ? 'Test payment & publish' : 'Pay & publish';
  }
  function showMarketPricing() {
    if (bootstrappedInvitation || !isStudioHost) return;
    const managedText = publishSettings.managedPriceLabel || (publishSettings.market === 'international' ? 'US$44' : `${publishSettings.priceLabel} + US$25`);
    document.querySelectorAll('[data-managed-price]').forEach(el => {
      el.textContent = managedText;
      if (managedText.includes('₹') && managedText.includes('US$')) {
        const fee = document.createElement('small');
        fee.textContent = 'Publishing in rupees, plus the service fee in US dollars.';
        el.append(fee);
      }
    });
    document.querySelectorAll('[data-managed-addon]').forEach(el => { el.textContent = el.textContent.trim().startsWith('+') ? '+US$25' : 'US$25'; });
    document.querySelectorAll('[data-price-label]').forEach(el => { el.textContent = publishSettings.priceLabel; });
    const customise = document.querySelector('#openStudioBtn span:last-child');
    if (customise) refreshLandingCopy();
    document.getElementById('publishDomainSuffix').textContent = `.${publishSettings.rootDomain}`;
    document.getElementById('publishPrice').textContent = publishSettings.priceLabel;
    document.getElementById('publishOriginalPrice').classList.add('hidden');
    publishCheckoutBtn.textContent = paymentLabel();
    paymentRegionHelp.textContent = publishSettings.market === 'international'
      ? 'Pay securely with card or PayPal via Razorpay.'
      : 'Pay securely with Razorpay.';
    const paymentLabels = publishSettings.market === 'international'
      ? ['Cards', 'PayPal', 'Visa', 'Mastercard']
      : ['UPI', 'Visa', 'Mastercard', 'RuPay'];
    checkoutPaymentMethods?.replaceChildren(...paymentLabels.map((label) => {
      const badge = document.createElement('span');
      badge.textContent = label;
      return badge;
    }));
    const homeBadges = document.getElementById('homePaymentBadges');
    homeBadges?.replaceChildren(...paymentLabels.map((label) => {
      const badge = document.createElement('strong');
      badge.textContent = label;
      return badge;
    }));
    refreshCheckoutQuote();
    const unavailable = publishSettings.available === false && !razorpayVerification;
    document.getElementById('tabPublish').classList.toggle('payment-unavailable', unavailable);
    publishCheckoutBtn.hidden = unavailable;
    document.getElementById('paymentSupport').hidden = !unavailable;
    document.getElementById('paymentUnavailable').hidden = !unavailable;
    document.getElementById('checkoutTermsNote').hidden = unavailable;
  }
  async function loadPublishSettings(region = '') {
    if (!isStudioHost || bootstrappedInvitation || !publishCheckoutBtn) return;
    const currentRequest = ++settingsRequest;
    publishCheckoutBtn.disabled = true;
    try {
      const response = await fetch(`/api/settings${region ? `?region=${region}` : ''}`, { headers: { Accept: 'application/json' } });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Settings unavailable');
      const settings = await response.json();
      if (currentRequest !== settingsRequest) return;
      publishSettings = settings;
      if (location.hostname === 'diy.invitestory.in') configureProductAnalytics({ available: settings.analyticsAvailable, ...settings.posthog });
      configureAmplitudeAnalytics(location.hostname === 'diy.invitestory.in' ? settings.amplitude : undefined);
      // Observe only the view still visible when consent/settings become available.
      // A startup gallery already closed or an earlier landing action is never replayed.
      recordCurrentAmplitudeExposure();
      importEditor.setAvailable(settings.aiAvailable);
    } catch {
      if (currentRequest !== settingsRequest) return;
      configureAmplitudeAnalytics();
      // UI-only Vite previews still let the owner review both price presentations.
      publishSettings.available = false;
      if (region && ['localhost','127.0.0.1'].includes(location.hostname)) publishSettings = { ...publishSettings, market: region, provider: 'razorpay', currency: region === 'international' ? 'USD' : 'INR', amountPaise: region === 'international' ? 1900 : 199900, priceLabel: region === 'international' ? 'US$19' : '₹1,999', managedPriceLabel: region === 'international' ? 'US$44' : '₹1,999 + US$25', available: true };
    }
    if (currentRequest !== settingsRequest) return;
    checkoutAmount = publishSettings.amountPaise;
    appliedCouponCode = '';
    couponDiscountBps = 0;
    showMarketPricing();
    trackMetaEvent('ViewContent', { content_ids: ['cinematic_invitation'], content_category: 'diy', content_type: 'product', value: publishSettings.amountPaise / 100, currency: publishSettings.currency });
    publishCheckoutBtn.disabled = checkoutBusy || publishSettings.available === false;
  }
  const referralCode = new URLSearchParams(window.location.search).get('coupon') || new URLSearchParams(window.location.search).get('ref');
  loadPublishSettings().then(async () => {
    await handlePayPalReturn();
    if (referralCode && couponCodeInput) {
      couponCodeInput.value = referralCode;
      applyCoupon();
    }
  });

  if (publishSlug) {
    publishSlug.addEventListener('input', () => {
      publishSlug.removeAttribute('aria-invalid');
      document.getElementById('publishSlugError')?.classList.add('hidden');
      const slug = normaliseSlug(publishSlug.value);
      document.querySelector('.subdomain-suggestion').hidden = slug === document.getElementById('suggestSlugText').textContent;
      publishSlug.value = slug;
      if (slugStatus) slugStatus.dataset.available = 'false';
      clearTimeout(slugCheckTimer);
      if (slug.length < 3) {
        if (slugStatus) slugStatus.textContent = 'Use at least 3 characters.';
        return;
      }
      if (slugStatus) slugStatus.textContent = 'Checking availability…';
      loadRazorpayCheckout().catch(() => {});
      slugCheckTimer = setTimeout(async () => {
        try {
          const response = await fetch(`/api/slugs/${encodeURIComponent(slug)}`);
          const result = await response.json();
          if (slug !== publishSlug.value) return;
          if (!response.ok || typeof result.available !== 'boolean') throw new Error('Availability unavailable');
          if (slugStatus) {
            slugStatus.textContent = result.available
              ? `${slug}.${publishSettings.rootDomain} is available`
              : 'That address is already taken.';
            slugStatus.dataset.available = String(Boolean(result.available));
          }
        } catch (error) {
          if (slugStatus && slug === publishSlug.value) slugStatus.textContent = 'Availability will be confirmed at checkout.';
        }
      }, 350);
    });
  }

  function updateSlugSuggestionText() {
    const groom = document.getElementById('inputGroom')?.value || '';
    const bride = document.getElementById('inputBride')?.value || '';
    const suggested = normaliseSlug(`${groom}-and-${bride}`) || 'our-wedding';
    const suggestSlugText = document.getElementById('suggestSlugText');
    if (suggestSlugText) suggestSlugText.textContent = suggested;
    document.getElementById('publishSlug').placeholder = suggested;
    return suggested;
  }

  function suggestPublishSlug() {
    const suggested = updateSlugSuggestionText();
    return suggested;
  }

  const suggestSlugBtn = document.getElementById('suggestSlugBtn');
  if (suggestSlugBtn && publishSlug) {
    suggestSlugBtn.addEventListener('click', () => {
      const suggested = updateSlugSuggestionText();
      publishSlug.value = suggested;
      publishSlug.dataset.edited = 'true';
      publishSlug.dispatchEvent(new Event('input', { bubbles: true }));
      trackAnalyticsEvent('slug_suggestion_used');
    });
  }

  publishSlug?.addEventListener('change', () => { publishSlug.dataset.edited = 'true'; });
  publishEmail?.addEventListener('input', () => {
    publishEmail.removeAttribute('aria-invalid');
    document.getElementById('publishEmailError')?.classList.add('hidden');
  });
  document.getElementById('inputGroom')?.addEventListener('input', updateSlugSuggestionText);
  document.getElementById('inputBride')?.addEventListener('input', updateSlugSuggestionText);
  updateSlugSuggestionText();

  let razorpayLoadPromise = null;
  function loadRazorpayCheckout() {
    if (window.Razorpay) return Promise.resolve();
    if (razorpayLoadPromise) return razorpayLoadPromise;
    razorpayLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = resolve;
      script.onerror = () => { razorpayLoadPromise = null; reject(new Error('Payment checkout could not be loaded.')); };
      document.head.appendChild(script);
    });
    return razorpayLoadPromise;
  }

  async function uploadDraftAudio(draft) {
    if (!selectedAudioFile) return;
    const response = await fetch(`/api/drafts/${encodeURIComponent(draft.draftId)}/audio`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${draft.uploadToken}`,
        'Content-Type': selectedAudioFile.type || 'audio/wav'
      },
      body: selectedAudioFile
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || 'The music upload failed.');
    }
  }

  function createSocialShareImage() {
    return createClientShareImage(getClientConfigObject(), doorPosterUrl(currentDoorId));
  }

  async function uploadDraftShareImage(draft) {
    const image = await createSocialShareImage();
    const response = await fetch(`/api/drafts/${encodeURIComponent(draft.draftId)}/share-image`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${draft.uploadToken}`,
        'Content-Type': 'image/png'
      },
      body: image
    });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || 'The social preview image upload failed.');
    }
  }

  async function completePayment(draft, payment) {
    const response = await fetch('/api/payments/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payment)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Payment verification failed.');
    await showPublishedPayment(draft, payment, result);
  }

  async function showPublishedPayment(draft, payment, result) {
    publishForm?.classList.add('hidden');
    document.getElementById('checkoutActions').classList.add('hidden');
    document.getElementById('successValidityMonths').textContent = result.validityMonths || draft.validityMonths || 6;
    const success = document.getElementById('publishSuccess');
    const link = document.getElementById('publishedLink');
    const deliveredEmail = document.getElementById('publishedEmail');
    if (link) {
      link.href = result.url;
      link.textContent = result.url;
    }
    if (deliveredEmail) deliveredEmail.textContent = draft.email || publishEmail.value;
    success?.classList.remove('hidden');
    success?.focus();
    const publishedDialog = document.getElementById('paperPublished');
    document.getElementById('paperView').href = result.url;
    document.getElementById('paperCouple').textContent = document.getElementById('reviewNames').textContent;
    const copy = document.getElementById('paperCopy');
    copy.textContent = 'Copy link';
    for (const prefix of ['live', 'published']) {
      document.getElementById(prefix + 'CopyStatus').textContent = '';
      document.getElementById(prefix + 'ManualLink').hidden = true;
    }
    copy.onclick = () => copyInvitationLink(result.url, document.getElementById('liveManualLink'), document.getElementById('liveCopyStatus'));
    publishedDialog.showModal();
    updateBuildGuide(true);
    trackAnalyticsEvent('purchase', {
      ...(draft.designAttribution || {}),
      purchased_design: draft.designAttribution?.selected_design || 'unknown',
      transaction_id: draft.orderId,
      validity_months: result.validityMonths || draft.validityMonths || 6,
      value: Number(draft.amount || 199900) / 100,
      currency: draft.currency || 'INR',
      items: [{ item_id: 'cinematic_invitation', item_name: 'Cinematic Wedding Invitation', price: Number(draft.amount || 199900) / 100, quantity: 1 }]
    });
    trackMetaEvent('Purchase', {
      value: Number(draft.amount || 199900) / 100,
      currency: draft.currency || 'INR',
      content_ids: ['diy_invitation_499'],
      content_name: 'Vowvel DIY Wedding Invitation',
      content_category: 'diy',
      content_type: 'product',
      num_items: 1
    }, `purchase:${payment.razorpay_payment_id || draft.orderId}`);
    trackAnalyticsEvent('invitation_published');
    captureAmplitudeEvent('publication_confirmed');
    if (signedInClient) await loadOwnedInvitations();
  }

  const paypalStorageKey = 'invitestory:paypal-checkout:v1';
  let pendingPayPal = null;
  try { pendingPayPal = JSON.parse(sessionStorage.getItem(paypalStorageKey) || 'null'); } catch {}
  function storePayPal(draft) {
    sessionStorage.setItem(paypalStorageKey, JSON.stringify(draft));
    pendingPayPal = draft;
  }
  async function paypalPost(path, draft) {
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${draft.uploadToken}` }, body: JSON.stringify({ draftId: draft.draftId }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'PayPal could not complete this request.');
    return result;
  }
  async function continuePayPal(draft) {
    const result = await paypalPost('/api/paypal/start', draft);
    storePayPal({ ...draft, orderId: result.orderId });
    trackAnalyticsEvent('checkout_opened');
    window.location.assign(result.approvalUrl);
  }
  async function verifyPendingPayPal() {
    if (!pendingPayPal) return;
    const result = await paypalPost('/api/paypal/capture', pendingPayPal);
    await showPublishedPayment(pendingPayPal, {}, result);
    sessionStorage.removeItem(paypalStorageKey);
    pendingPayPal = null;
    checkoutBusy = false;
    document.getElementById('paypalRecovery').classList.add('hidden');
    history.replaceState(null, '', window.location.pathname);
  }
  function showPayPalRecovery(message) {
    openStudioDashboard();
    activateStudioTab('tabPublish');
    document.getElementById('paypalRecovery').classList.remove('hidden');
    publishForm.classList.add('hidden');
    setPublishMessage(message, 'info');
  }
  async function handlePayPalReturn() {
    const params = new URLSearchParams(location.search);
    if (bootstrappedInvitation || !isStudioHost || !pendingPayPal) {
      if (params.has('paypal') && isStudioHost) {
        openStudioDashboard(); activateStudioTab('tabPublish');
        setPublishMessage('If you approved PayPal payment, your invitation will be published after verification and its link emailed to you. Contact support with your PayPal reference if needed.', 'info');
      }
      return;
    }
    publishSettings = { ...publishSettings, market: 'international', currency: 'USD', provider: 'paypal', amountPaise: pendingPayPal.amount };
    publishSettings.priceLabel = `US${formatCheckoutPrice(pendingPayPal.amount)}`;
    checkoutAmount = pendingPayPal.amount;
    showMarketPricing();
    showPayPalRecovery('Your PayPal checkout is saved. Continue payment, or check its status if you already approved it.');
    if (params.get('paypal') === 'cancel') trackAnalyticsEvent('checkout_closed');
    if (params.get('paypal') === 'return' && params.get('draft') === pendingPayPal.draftId) {
      try { await verifyPendingPayPal(); } catch (error) { captureAmplitudeEvent('checkout_error', { stage: 'paypal_recovery' }); setPublishMessage(error.message + ' Use Check payment to retry without paying again.', 'error'); }
    }
  }
  for (const [id, action] of [['paypalContinueBtn', () => continuePayPal(pendingPayPal)], ['paypalVerifyBtn', verifyPendingPayPal]]) {
    document.getElementById(id)?.addEventListener('click', async event => {
      event.currentTarget.disabled = true;
      captureAmplitudeEvent('payment_button_clicked', { phase: 'paypal_recovery' });
      try { await action(); } catch (error) { captureAmplitudeEvent('checkout_error', { stage: 'paypal_recovery' }); setPublishMessage(error.message, 'error'); }
      finally { document.getElementById(id).disabled = false; }
    });
  }

  if (publishForm) {
    publishForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (checkoutBusy) return;
      captureAmplitudeEvent('payment_button_clicked', { phase: razorpayVerification ? 'verification_retry' : pendingPayPal ? 'paypal_recovery' : 'new_checkout' });
      trackAnalyticsEvent('payment_button_clicked', { currency: publishSettings.currency, value: checkoutAmount / 100, validity_months: selectedValidityMonths() });
      const blocked = (field, reason) => trackAnalyticsEvent('checkout_validation_error', { field, reason, validity_months: selectedValidityMonths() });
      if (razorpayVerification) {
        checkoutBusy = true;
        publishCheckoutBtn.disabled = true;
        try { await completePayment(razorpayVerification.draft, razorpayVerification.payment); razorpayVerification = null; }
        catch (error) { captureAmplitudeEvent('checkout_error', { stage: 'verification_retry' }); setPublishMessage(error.message, 'error'); }
        finally { checkoutBusy = false; publishCheckoutBtn.disabled = false; }
        return;
      }
      if (pendingPayPal) return showPayPalRecovery('Continue your existing PayPal checkout or check its payment status.');
      if (publishSettings.available === false) return;
      if (correctingInvitation) return setPublishMessage('This invitation is already paid. Open Personalise and select Publish changes.', 'error');
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { blocked('', 'offline'); return setPublishMessage("You're offline — your draft is saved on this device. Reconnect to pay.", 'error'); }
      if (!validateEssentials()) { blocked('', 'essentials_missing'); return; }
      const email = publishEmail?.value.trim() || '';
      const slug = normaliseSlug(publishSlug?.value || '');
      const emailError = document.getElementById('publishEmailError');
      const slugError = document.getElementById('publishSlugError');
      const termsError = document.getElementById('publishTermsError');
      const showFieldError = (el, message) => {
        if (!el) return;
        if (!message) { el.textContent = ''; el.classList.add('hidden'); return; }
        el.textContent = message;
        el.classList.remove('hidden');
      };
      const focusField = (input) => {
        if (!input) return;
        input.setAttribute('aria-invalid', 'true');
        input.focus({ preventScroll: true });
        input.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
        emphasize(document.getElementById(input.id + 'Error'));
      };
      publishEmail.removeAttribute('aria-invalid');
      publishSlug.removeAttribute('aria-invalid');
      showFieldError(emailError, '');
      showFieldError(slugError, '');
      showFieldError(termsError, '');
      if (!/^\S+@\S+\.\S+$/.test(email)) {
        blocked('email', 'invalid_email');
        showFieldError(emailError, 'Enter a valid email — your link and receipt go here.');
        focusField(publishEmail);
        return;
      }
      if (!slug) {
        blocked('link', 'missing_link');
        showFieldError(slugError, 'Choose your invitation address before paying.');
        focusField(publishSlug);
        return;
      }
      if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) {
        blocked('link', 'invalid_link');
        showFieldError(slugError, 'Use 3–40 lowercase letters, numbers or hyphens.');
        focusField(publishSlug);
        return;
      }
      if (selectedAudioFile && !musicRightsCheck?.checked) {
        blocked('music_rights', 'music_rights_required');
        setPublishMessage('Confirm that you have permission to use the uploaded music.', 'error');
        try { musicRightsCheck?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
        return;
      }
      if (publishSettings.verifyDeliveryEmail && !signedInClient) {
        showClientAccess(email);
        return;
      }
      // Tapping Pay is the acceptance: the agreement sits beside the button and the server records it.

      const marketingEmailConsent = Boolean(metaEmailConsentCheck?.checked);

      trackAnalyticsEvent('begin_checkout', {
        validity_months: selectedValidityMonths(),
        value: checkoutAmount / 100,
        currency: publishSettings.currency,
        items: [{ item_id: 'cinematic_invitation', item_name: 'Cinematic Wedding Invitation', price: checkoutAmount / 100, quantity: 1 }]
      });
      // Report InitiateCheckout to Meta once per invitation address on this page.
      // A customer who retries after an error would otherwise send one event per tap,
      // inflating checkouts in Ads Manager (e.g. 38 in an hour from one visitor).
      if (metaCheckoutTrackedFor !== slug) {
        metaCheckoutTrackedFor = slug;
        trackMetaEvent('InitiateCheckout', {
          value: checkoutAmount / 100,
          currency: publishSettings.currency,
          content_ids: ['diy_invitation_499'],
          content_category: 'diy',
          content_type: 'product',
          num_items: 1
        }, `checkout:${currentProjectId || slug}`);
      }
      checkoutBusy = true;
      lockCheckoutOptions(true);
      publishCheckoutBtn.disabled = true;
      publishCheckoutBtn.textContent = 'Preparing your invitation…';
      setPublishMessage('');
      try {
        if (marketingEmailConsent) await enableMetaEmailMatching(email);
        if (publishSettings.provider === 'paypal') {
          sessionStorage.setItem('invitestory:paypal-storage-check', '1');
          sessionStorage.removeItem('invitestory:paypal-storage-check');
        }
        const checkoutConfig = getClientConfigObject();
        const checkoutDesignAttribution = { ...designAttribution, selected_design: checkoutConfig.doorStyleId };
        const orderResponse = await fetch('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ region: publishSettings.market, email, slug, projectId: currentProjectId, config: checkoutConfig, termsAccepted: true, termsVersion: PUBLISHING_TERMS_VERSION, publicLinkAcknowledged: true, marketingEmailConsent, couponCode: appliedCouponCode, validityMonths: selectedValidityMonths(), amplitude: getAmplitudeCheckoutSnapshot() })
        });
        const draft = await orderResponse.json();
        if (orderResponse.status === 401 && publishSettings.verifyDeliveryEmail) {
          currentProjectId = null;
          setAccountState(null);
          showClientAccess(email);
        }
        if (!orderResponse.ok) throw new Error(draft.error || 'Checkout could not be created.');
        draft.designAttribution = checkoutDesignAttribution;
        publishCheckoutBtn.textContent = 'Opening secure payment…';
        setPublishMessage('Preparing your artwork and music before payment…', 'info');
        await Promise.all([uploadDraftAudio(draft), uploadDraftShareImage(draft),
          draft.provider === 'paypal' ? Promise.resolve() : loadRazorpayCheckout()]);
        if (draft.provider === 'paypal') {
          storePayPal({ ...draft, email });
          showPayPalRecovery('Opening PayPal. Your invitation will publish only after payment is confirmed.');
          await continuePayPal(pendingPayPal);
          return;
        }
        publishCheckoutBtn.textContent = 'Complete payment';

        let paymentReceived = false;
        const checkout = new window.Razorpay({
          key: draft.keyId,
          amount: draft.amount,
          currency: draft.currency,
          name: 'Vowvel',
          description: 'Hosted cinematic wedding invitation',
          order_id: draft.orderId,
          prefill: { email },
          theme: { color: '#000000' },
          handler: async (payment) => {
            paymentReceived = true;
            setPublishMessage('Confirming payment…', 'info');
            try {
              publishCheckoutBtn.textContent = 'Publishing your invitation…';
              await completePayment(draft, payment);
            } catch (error) {
              checkoutBusy = false;
              razorpayVerification = { draft, payment };
              captureAmplitudeEvent('checkout_error', { stage: 'finalize' });
              setPublishMessage(error.message, 'error');
              publishCheckoutBtn.disabled = false;
              publishCheckoutBtn.textContent = 'Verify payment and publish';
            }
          },
          modal: {
            ondismiss: () => {
              if (paymentReceived) return;
              checkoutBusy = false;
              lockCheckoutOptions(false);
              trackAnalyticsEvent('checkout_closed');
              publishCheckoutBtn.disabled = false;
              publishCheckoutBtn.textContent = paymentLabel();
              setPublishMessage('Checkout closed. Your draft is still safe.', 'info');
            }
          }
        });
        checkout.on('payment.failed', (response) => {
          trackAnalyticsEvent('payment_failed');
          setPublishMessage(response.error?.description || 'Payment failed. Please try again.', 'error');
        });
        checkout.open();
        trackAnalyticsEvent('checkout_opened');
        trackMetaEvent('AddPaymentInfo', {
          value: Number(draft.amount || 199900) / 100,
          currency: draft.currency || 'INR',
          content_ids: ['diy_invitation_499'],
          content_category: 'diy'
        });
      } catch (error) {
        checkoutBusy = false;
        lockCheckoutOptions(false);
        captureAmplitudeEvent('checkout_error', { stage: 'prepare' });
        trackAnalyticsEvent('checkout_error');
        const message = error instanceof Error ? error.message : 'Checkout could not be started.';
        setPublishMessage(message.includes('JSON') ? 'Publishing is ready in the app, but the Cloudflare backend still needs to be deployed.' : message, 'error');
        publishCheckoutBtn.disabled = false;
        publishCheckoutBtn.textContent = paymentLabel();
      }
    });
  }

  document.getElementById('copyPublishedLinkBtn')?.addEventListener('click', async () => {
    const url = document.getElementById('publishedLink')?.href;
    if (!url) return;
    if (await copyInvitationLink(url, document.getElementById('publishedManualLink'), document.getElementById('publishedCopyStatus'))) {
      trackAnalyticsEvent('published_link_copied');
    }
  });

  // --- Map Modal Controls ---
  openMapBtn.addEventListener('click', () => {
    trackAnalyticsEvent('map_opened');
    mapModal.classList.remove('hidden');
    closeMapModal.focus({ preventScroll: true });
  });
  function dismissMap() {
    mapModal.classList.add('hidden');
    openMapBtn.focus({ preventScroll: true });
  }
  closeMapModal.addEventListener('click', dismissMap);
  mapModal.addEventListener('click', event => { if (event.target === mapModal) dismissMap(); });
  mapModal.addEventListener('keydown', keepModalFocus);
  mapModal.addEventListener('keydown', event => { if (event.key === 'Escape') dismissMap(); });

  // --- Tutorial Video Modal Controls ---
  const tutorialModal = document.getElementById('tutorialModal');
  const tutorialBtn = document.getElementById('tutorialBtn');
  const studioTutorialBtn = document.getElementById('studioTutorialBtn');
  const closeTutorialModal = document.getElementById('closeTutorialModal');
  const tutorialPlayerContainer = document.getElementById('tutorialPlayerContainer');
  const tutorialIframe = document.getElementById('tutorialIframe');
  const tutorialExternalLink = document.getElementById('tutorialExternalLink');

  let tutorialReturnFocus;
  tutorialModal?.addEventListener('keydown', keepModalFocus);
  function openTutorialModal(event) {
    tutorialReturnFocus = event.currentTarget;
    const isMobile = window.innerWidth <= 768 || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
    trackAnalyticsEvent('tutorial_opened', { view_type: isMobile ? 'mobile_shorts' : 'web_video' });

    if (isMobile) {
      const shortsId = 'evdfxMAO-6E';
      if (tutorialPlayerContainer) {
        tutorialPlayerContainer.classList.remove('tutorial-web-player');
        tutorialPlayerContainer.classList.add('tutorial-mobile-shorts');
      }
      if (tutorialIframe) {
        tutorialIframe.src = `https://www.youtube-nocookie.com/embed/${shortsId}?autoplay=1&playsinline=1&rel=0`;
      }
      if (tutorialExternalLink) {
        tutorialExternalLink.href = 'https://youtube.com/shorts/evdfxMAO-6E?feature=share';
      }
    } else {
      const videoId = 'IBfwbtPblDQ';
      if (tutorialPlayerContainer) {
        tutorialPlayerContainer.classList.remove('tutorial-mobile-shorts');
        tutorialPlayerContainer.classList.add('tutorial-web-player');
      }
      if (tutorialIframe) {
        tutorialIframe.src = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0`;
      }
      if (tutorialExternalLink) {
        tutorialExternalLink.href = 'https://youtu.be/IBfwbtPblDQ';
      }
    }

    tutorialModal?.classList.remove('hidden');
    closeTutorialModal?.focus({ preventScroll: true });
  }

  function closeTutorialModalFunc() {
    if (tutorialModal) tutorialModal.classList.add('hidden');
    if (tutorialIframe) tutorialIframe.src = '';
    tutorialReturnFocus?.focus({ preventScroll: true });
  }

  tutorialBtn?.addEventListener('click', openTutorialModal);
  studioTutorialBtn?.addEventListener('click', openTutorialModal);
  closeTutorialModal?.addEventListener('click', closeTutorialModalFunc);

  if (tutorialModal) {
    tutorialModal.addEventListener('click', (e) => {
      if (e.target === tutorialModal) closeTutorialModalFunc();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tutorialModal && !tutorialModal.classList.contains('hidden')) {
      closeTutorialModalFunc();
    }
  });

  // --- Add to Calendar (Google Calendar & iOS .ics support) ---
  if (addToCalendarBtn) {
    addToCalendarBtn.addEventListener('click', () => {
      trackAnalyticsEvent('calendar_add_started');
      const groom = document.getElementById('displayGroom')?.innerText || 'Groom';
      const bride = document.getElementById('displayBride')?.innerText || 'Bride';
      const venue = document.getElementById('inputVenue').value.trim();
      const location = document.getElementById('inputLocation').value.trim();
      const occasion = getCurrentOccasion();

      const title = `${occasion.label} of ${groom} & ${bride}`;
      const details = `Join us to celebrate the ${occasion.label.toLowerCase()} of ${groom} and ${bride}${venue ? ' at ' + venue : ''}.`;
      const loc = [venue, location].filter(Boolean).join(', ');

      const startsAt = new Date(getTargetWeddingDate());
      const endsAt = new Date(startsAt.getTime() + 6 * 60 * 60 * 1000);
      const formatCalendarDate = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

      const days = !document.getElementById('inputTime').value.trim()
        ? allDayRange(document.getElementById('smartDatePicker').value) : null;
      if (!days && !Number.isFinite(startsAt.getTime())) return;
      const [start, end] = days || [formatCalendarDate(startsAt), formatCalendarDate(endsAt)];
      const type = days ? ';VALUE=DATE' : '';
      const isAppleDevice = /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent) && !/Chrome|CriOS/i.test(navigator.userAgent);
      
      if (isAppleDevice) {
        // Generate and download .ics for native Apple Calendar integration
        const icsContent = [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//Vowvel//Event Invitation//EN',
          'CALSCALE:GREGORIAN',
          'METHOD:PUBLISH',
          'BEGIN:VEVENT',
          `UID:${Date.now()}@invitestory.in`,
          `DTSTAMP:${formatCalendarDate(new Date())}`,
          `DTSTART${type}:${start}`,
          `DTEND${type}:${end}`,
          `SUMMARY:${title}`,
          `DESCRIPTION:${details}`,
          `LOCATION:${loc}`,
          'STATUS:CONFIRMED',
          'END:VEVENT',
          'END:VCALENDAR'
        ].join('\r\n');

        const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
        const downloadLink = document.createElement('a');
        downloadLink.href = URL.createObjectURL(blob);
        downloadLink.setAttribute('download', `${occasion.type}-${groom}-and-${bride}.ics`);
        document.body.appendChild(downloadLink);
        downloadLink.click();
        document.body.removeChild(downloadLink);
        setTimeout(() => URL.revokeObjectURL(downloadLink.href), 1000);
      } else {
        // Open Google Calendar Web
        const googleCalendarUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(loc)}&dates=${start}/${end}`;
        window.open(googleCalendarUrl, '_blank', 'noopener,noreferrer');
      }
    });
  }

  // --- Save / Load Progress via LocalStorage ---
  const saveProgressBtn = document.getElementById('saveProgressBtn');
  
  function loadSavedProgress() {
    try {
      const saved = localStorage.getItem('inviteStoryProgress');
      if (saved) {
        const config = JSON.parse(saved);
        // Unpublished drafts from before styles existed move to the new default.
        applyInvitationConfig(config, { fallbackLayout: NEW_INVITE_LAYOUT, upgradeDraftStyle: true });
        setBuilderSaveStatus('Saved on this device');
        personalized = Boolean(config.couple?.groom && config.couple?.bride);
        console.log('[System] Loaded saved progress.');
      }
    } catch (e) {
      console.warn('Failed to load saved progress:', e);
    }
  }

  if (saveProgressBtn) {
    const retrySaveBtn = document.getElementById('retryBuilderSave');
    const saveDraftNow = async () => {
      if (correctingInvitation) return;
      clearTimeout(cloudSaveTimer);
      saveProgressBtn.disabled = true;
      retrySaveBtn.disabled = true;
      saveProgressBtn.textContent = 'Saving…';
      setBuilderSaveStatus('Saving…');
      try {
        await saveCloudProject();
        trackAnalyticsEvent('invitation_details_saved');
      } catch (e) {
        console.error('Failed to save progress:', e);
      } finally {
        saveProgressBtn.disabled = false;
        retrySaveBtn.disabled = false;
        saveProgressBtn.textContent = 'Save draft now';
      }
    };
    saveProgressBtn.addEventListener('click', saveDraftNow);
    retrySaveBtn.addEventListener('click', saveDraftNow);
  }

  function applyInvitationConfig(config, { fallbackLayout = 'classic', upgradeDraftStyle = false } = {}) {
    if (!config) return;
    clearPresetUndo();
    exitGuard.clear();
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
    const retiredLayouts = ['golden-vellum-seal', 'golden-vellum-large', 'golden-vellum', 'botanical-vellum', 'cinematic-heart', 'royal', 'garden', 'floral'];
    const layout = upgradeDraftStyle && retiredLayouts.includes(config.layout) ? NEW_INVITE_LAYOUT : config.layout;
    setInviteLayout(savedLayout(layout, fallbackLayout));
    isFreshDemo = false;
    venuePhoto.restore(config.event?.venuePhoto);
    const savedItinerary = Array.isArray(config.event?.itinerary) ? config.event.itinerary : [];
    const itinerary = savedItinerary;
    const occasion = inferOccasion(config);
    const values = {
      inputOccasionType: occasion.type,
      inputOccasionLabel: occasion.type === 'other' ? occasion.label : '',
      inputTapTitle: config.opening?.tapTitle,
      inputTapSubtitle: config.opening?.tapSubtitle,
      inputGroom: config.couple?.groom,
      inputBride: config.couple?.bride,
      inputConnector: config.couple?.connector,
      inputOpeningLine: config.headerInvocation,
      inputGreeting: config.greetingSubtitle,
      inputTagline: config.invitationTagline,
      inputDateNum: config.event?.dateNum,
      inputMonth: config.event?.month,
      inputYear: config.event?.year,
      inputDay: config.event?.dayOfWeek,
      inputTime: normalizeInvitationTime(config.event?.time),
      inputVenue: config.event?.venueName,
      inputLocation: config.event?.locationAddress,
      inputMapUrl: config.event?.mapUrl,
      inputValetGate: config.event?.valetGate,
      inputRevealLabel: config.event?.revealButtonLabel,
      inputItineraryTitle: config.event?.itineraryTitle,
      inputQuote: config.closing?.quote,
      inputQuoteAttribution: config.closing?.attribution,
      inputDressCode: config.event?.dressCode,
      inputDietaryNotes: config.event?.dietaryNotes ?? '',
      inputRsvpPhone: config.event?.rsvpPhone,
      inputCalendarLabel: config.actions?.calendarLabel,
      inputLocationLabel: config.actions?.locationLabel,
      inputRsvpLabel: config.actions?.rsvpLabel,
      inputReplayLabel: config.actions?.replayLabel
    };
    Object.entries(values).forEach(([id, value]) => {
      const input = document.getElementById(id);
      if (input && typeof value === 'string') input.value = value;
    });
    syncOccasionEditor();
    setReplyStyle(config.actions?.replyStyle);
    restoreGuestNotes(config.event);
    syncRsvpPhoneUI(config.event?.rsvpPhone);
    syncSmartPickersFromStoredFields();
    rebuildItineraryEditors(itinerary);
    if (config.doorStyleId && getDoorById(config.doorStyleId)) {
      switchDoorStyle(String(config.doorStyleId));
    }
    if (config.theme) document.querySelector(`.theme-swatch-btn[data-theme="${config.theme}"]`)?.click();
    selectedTrackId = findWeddingTrack(config.media?.audioTrackId)?.id || null;
    retainedCustomAudio = Boolean(config.media?.hasCustomAudio && config.media?.audioUrl);
    weddingTrackSelect.value = selectedTrackId || '';
    renderMusicCredit();
    const includedTrack = findWeddingTrack(selectedTrackId);
    if (includedTrack) {
      selectedAudioFile = null;
      playLocalAudioFile(includedTrack.url, includedTrack.title, { autoplay: false });
      setMusicControlsEnabled(true);
    } else if (config.media?.audioUrl) {
      selectedAudioFile = null;
      playLocalAudioFile(config.media.audioUrl, 'Wedding soundtrack', { autoplay: false });
      setMusicControlsEnabled(true);
    }
    if (!includedTrack && !config.media?.audioUrl) {
      selectedAudioFile = null;
      stopAllAudio();
      if (localAudioElement) { localAudioElement.removeAttribute('src'); localAudioElement.load(); }
      setMusicControlsEnabled(false);
    }
    document.querySelectorAll('[data-section-target]').forEach(toggle => {
      toggle.checked = config.sections?.[toggle.dataset.sectionTarget] !== false;
    });
    applySectionVisibility(config.sections);
    updateLiveDetails();
  }

  function startFreshInvitation() {
    venuePhoto.restore('');
    setReplyStyle();
    clearPresetUndo();
    exitGuard.clear();
    isFreshDemo = false;
    restoreGuestNotes();
    for (const id of ['smartDatePicker', 'smartTimePicker', 'inputDateNum', 'inputMonth', 'inputYear', 'inputDay', 'inputTime', 'inputVenue', 'inputLocation', 'inputMapUrl', 'inputRsvpPhone', 'inputDressCode', 'inputDietaryNotes']) {
      document.getElementById(id).value = '';
    }
    document.getElementById('liveDateTimeBadge').textContent = 'Choose your date & time';
    rebuildItineraryEditors([]);
    // Empty schedules hide automatically. New events should be visible unless explicitly disabled.
    document.getElementById('toggleSectionItinerary').checked = true;
    applySectionVisibility();
  }
  function validateEssentials() {
    if (publishedInvitation || correctingInvitation) return true;
    const errors = builderUI.validate();
    if (errors.length) {
      for (const field of new Set(errors.map(error => error[1]))) trackAnalyticsEvent('field_validation_error', { field });
      return false;
    }
    trackAnalyticsEvent('essentials_completed');
    return true;
  }
  function previewEditorDetails() {
    toggleClientMode();
    trackAnalyticsEvent('preview_opened');
  }
  const importEditor = setupInvitationImport({
    track: trackAnalyticsEvent, getItinerary: collectItineraryEvents,
    setItinerary: events => {
      rebuildItineraryEditors(events);
      if (events.length) document.getElementById('toggleSectionItinerary').checked = true;
    },
    syncPhone: syncRsvpPhoneUI,
    hasPhoto: () => Boolean(venuePhoto.value),
    showPanel: view => builderUI.select(view, {reset:true}),
    openDetail: id => {
      builderUI.select('details');
      builderUI.focusDetail(id);
    },
    onChange: () => {
      personalized = true;
      refreshLandingCopy();
      applySectionVisibility();
      syncOccasionEditor();
      if (!document.getElementById('smartDatePicker').value) {
        for (const id of ['inputDateNum', 'inputMonth', 'inputYear', 'inputDay', 'inputTime']) document.getElementById(id).value = '';
        document.getElementById('liveDateTimeBadge').textContent = 'Choose your date & time';
      } else syncFromSmartDatePicker();
      if (!document.getElementById('smartTimePicker').value) document.getElementById('inputTime').value = '';
      updateLiveDetails(); updateSlugSuggestionText();
      builderUI.refresh();
      essentialsFlow?.refresh();
      try { localStorage.setItem('inviteStoryProgress', JSON.stringify(getClientConfigObject())); } catch {}
      scheduleCloudSave();
    }
  });
  document.querySelectorAll('[data-managed-service]').forEach(link => link.addEventListener('click', () => {
    trackAnalyticsEvent('managed_service_clicked', { placement: link.dataset.managedService });
  }));
  document.querySelectorAll('[data-collection-link]').forEach(link => link.addEventListener('click', () => trackAnalyticsEvent('collection_clicked', { placement: 'landing' })));
  if (isStudioHost && !bootstrappedInvitation) {
    setAnalyticsDetailsProvider(() => {
      const invitation = getClientConfigObject();
      delete invitation.event.venuePhoto;
      if (quickDialog?.open) invitation.couple = { ...invitation.couple, groom: document.getElementById('quickYourName').value, bride: document.getElementById('quickPartnerName').value };
      return {
        invitation_details: invitation,
        delivery_email: document.getElementById('publishEmail')?.value.trim() || '',
        account_email: document.getElementById('accountEmail')?.value.trim() || '',
        invitation_slug: document.getElementById('publishSlug')?.value.trim() || '',
        autofill_text: document.getElementById('importText')?.value || ''
      };
    });
    let detailsAnalyticsTimer;
    const captureChangedDetails = element => {
      clearTimeout(detailsAnalyticsTimer);
      detailsAnalyticsTimer = setTimeout(() => trackAnalyticsEvent('invitation_details_changed', { changed_field: element.id || element.dataset.field || 'itinerary' }), 1500);
    };
    document.addEventListener('input', event => {
      if (event.target.matches('#editorForm input:not([type="password"]):not([type="file"]), #editorForm textarea, #editorForm select, #publishEmail, #publishSlug, #accountEmail, #importText, #quickYourName, #quickPartnerName')) captureChangedDetails(event.target);
    });
    document.addEventListener('change', event => {
      if (event.target.matches('#editorForm input:not([type="password"]):not([type="file"]), #editorForm select')) captureChangedDetails(event.target);
    });
    window.addEventListener('pagehide', () => {
      clearTimeout(detailsAnalyticsTimer);
      trackAnalyticsEvent('invitation_details_changed', { changed_field: 'page_exit' });
    });
  }

  // Hosted invitation data takes precedence over browser draft data.
  if (publishedInvitation?.config) {
    if (publishedInvitation.config.doorStyleId) {
      switchDoorStyle(String(publishedInvitation.config.doorStyleId));
    }
    applyInvitationConfig(publishedInvitation.config);
    const occasion = inferOccasion(publishedInvitation.config);
    document.title = `${publishedInvitation.config.couple?.groom || ''} & ${publishedInvitation.config.couple?.bride || ''} — ${occasion.label} invitation`;
  } else if (!document.body.classList.contains('client-mode')) {
    const campaign = new URLSearchParams(window.location.search).get('demo');
    let savedDraft = false;
    try { savedDraft = Boolean(localStorage.getItem('inviteStoryProgress')); } catch {}
    if (!savedDraft) {
      isFreshDemo = true;
      restoreGuestNotes({
        showGuestNote: true,
        guestNotes: [
          { icon: 'parking', title: 'Parking', text: 'Free parking is available by the main entrance.' },
          { icon: 'food', title: 'Dinner', text: 'Please let us know about any food allergies when you RSVP.' }
        ]
      });
      document.getElementById('inputVenue').value = 'The Garden Pavilion';
      // Keep the sample countdown live without touching saved dates.
      const sample = new Date();
      sample.setDate(sample.getDate() + 120 + (12 - sample.getDay()) % 7);
      document.getElementById('smartDatePicker').value = [sample.getFullYear(), sample.getMonth()+1, sample.getDate()].map(n => String(n).padStart(2, '0')).join('-');
      syncFromSmartDatePicker();
      const variants = {
        classic: ['classic', 'Aarav', 'Meera'],
        romantic: ['romantic', 'Fathima', 'Shamil'],
        formal: ['formal', 'Maria', 'Joel'],
        modern: ['modern', 'Alex', 'Jordan']
      };
      const variant = variants[campaign] || variants.modern;
      applyWordingPreset(variant[0]);
      document.getElementById('inputGroom').value = variant[1];
      document.getElementById('inputBride').value = variant[2];
      document.getElementById('inputLocation').value = 'Kochi, Kerala';
      updateLiveDetails();
      clearTimeout(cloudSaveTimer);
      cloudSaveTimer = null;
      trackAnalyticsEvent('demo_variant_viewed', { variant: variants[campaign] ? campaign : 'modern' });
    }
    loadSavedProgress();
    updateSlugSuggestionText();
    refreshLandingCopy();
    if (switcherEnabled && urlParams.get('inside') === '1') previewInside();
    const note = document.getElementById('designEntryNote');
    if (personalized && (designEntry.advertisedId || designEntry.collection.length)) {
      note.textContent = 'Your saved invitation is here. Explore the advertised designs anytime.';
    } else if (designEntry.advertisedId) {
      note.textContent = 'The design from your ad. Make it yours, or explore other styles.';
    }
    if (designEntry.collection.length && !personalized && !signedInClient) openDesignGallery(true);
  }

  // --- One-tap Wording Switcher & Live Ceremony Showcase ---
  renderHeroFan();
  heroMotion?.introduce();
  if (document.body.classList.contains('gallery-loading')) {
    const revealGallery = () => document.body.classList.remove('gallery-loading');
    if (!switcherEnabled || posterImg.complete) revealGallery();
    else {
      posterImg.addEventListener('load', revealGallery, { once: true });
      posterImg.addEventListener('error', revealGallery, { once: true });
    }
  }
  const DEMO_VARIANTS = {
    classic: ['classic', 'Aarav', 'Meera'],
    romantic: ['romantic', 'Fathima', 'Shamil'],
    formal: ['formal', 'Maria', 'Joel'],
    modern: ['modern', 'Alex', 'Jordan']
  };
  function syncTraditionPills(activeKey) {
    document.querySelectorAll('[data-demo-preset]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.demoPreset === activeKey));
    });
  }
  const initialDemo = new URLSearchParams(window.location.search).get('demo');
  syncTraditionPills(DEMO_VARIANTS[initialDemo] ? initialDemo : 'modern');
  document.querySelectorAll('[data-demo-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.demoPreset;
      const variant = DEMO_VARIANTS[key];
      if (!variant) return;
      applyWordingPreset(variant[0]);
      if (!personalized) {
        const groomInput = document.getElementById('inputGroom');
        const brideInput = document.getElementById('inputBride');
        if (groomInput) groomInput.value = variant[1];
        if (brideInput) brideInput.value = variant[2];
      }
      updateLiveDetails();
      syncTraditionPills(key);
      quickSelectedPack = key;
      syncQuickTraditionPills();
      try {
        const nextUrl = new URL(window.location.href);
        nextUrl.searchParams.set('demo', key);
        window.history.replaceState({}, '', nextUrl.toString());
      } catch {}
      trackAnalyticsEvent('demo_variant_viewed', { variant: key });
      if (btn.classList.contains('wording-sample')) {
        document.getElementById('invitationContainer')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
      }
    });
  });

  // --- Landing Card Auto-Fill Hook (opens studio straight to Start tab) ---
  function openImportEditor() {
    if (isFreshDemo && !correctingInvitation) {
      startFreshInvitation();
      document.getElementById('inputGroom').value = '';
      document.getElementById('inputBride').value = '';
      updateLiveDetails();
      builderUI.refresh();
    }
    openFullEditor({ track: false });
    builderUI.select('start', { reset: true });
    const importDetails = document.getElementById('invitationImport');
    importDetails.open = true;
    requestAnimationFrame(() => importDetails.scrollIntoView({ block: 'start' }));
  }
  document.getElementById('heroAutofillBtn')?.addEventListener('click', openImportEditor);

  // --- Direct Tap-to-Edit on the live invitation canvas when editing ---
  const tapSectionMap = {
    opening: { view: 'look', target: 'tabDoors' },
    invocation: { view: 'story', target: 'inputOpeningLine' },
    greeting: { view: 'story', target: 'inputGreeting' },
    names: { view: 'details', target: 'inputGroom' },
    tagline: { view: 'story', target: 'inputTagline' },
    date: { view: 'details', target: 'smartDatePicker' },
    countdown: { view: 'details', target: 'smartDatePicker' },
    venue: { view: 'details', target: 'inputVenue' },
    itinerary: { view: 'story', target: 'trayExtras' },
    quote: { view: 'story', target: 'inputQuote' },
    dressCode: { view: 'story', target: 'inputDressCode' },
    guestNotes: { view: 'story', target: 'inputDietaryNotes' },
    actions: { view: 'details', target: 'inputRsvpPhone' }
  };
  document.getElementById('invitationContainer')?.addEventListener('click', (event) => {
    if (!document.body.classList.contains('studio-open') || document.body.classList.contains('client-mode')) return;
    if (event.target.closest('button, a, input, canvas')) return;
    const section = event.target.closest('[data-section]');
    const mapping = section && tapSectionMap[section.dataset.section];
    if (!mapping) return;
    document.querySelectorAll('.studio-nav-tab').forEach((tab) => { if (tab.dataset.tab === 'tabDetails') tab.click(); });
    builderUI.select(mapping.view);
    const el = document.getElementById(mapping.target);
    if (el) {
      for (let p = el; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
      requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) el.focus({ preventScroll: true });
      });
    }
  });

  // --- Shareable Watermarked Preview Link ---
  const sharePreviewResult = document.getElementById('sharePreviewResult');
  document.querySelectorAll('[data-share-preview-btn]').forEach((btn) => {
    let resetLabel;
    let originalLabel;
    btn.addEventListener('click', async () => {
      if (!resetLabel) originalLabel = btn.textContent;
      clearTimeout(resetLabel);
      resetLabel = null;
      btn.disabled = true;
      btn.textContent = 'Creating preview link…';
      try {
        const config = getClientConfigObject();
        const image = await createClientShareImage(config, doorPosterUrl(currentDoorId)).catch(() => null);
        const options = { method: 'POST' };
        if (image && image.size <= 3 * 1024 * 1024) {
          const form = new FormData();
          form.set('config', JSON.stringify(config));
          form.set('image', image, 'cover.png');
          options.body = form;
        } else {
          options.headers = { 'Content-Type': 'application/json' };
          options.body = JSON.stringify({ config });
        }
        const response = await fetch('/api/preview-links', options);
        const result = await response.json();
        if (!response.ok || !result.url) throw new Error(result.error || 'Could not create preview link.');
        const shareText = `Check out our wedding invitation preview! ${result.url}`;
        const whatsappHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
        const feedback = document.createElement('span');
        feedback.className = 'copy-status';
        if (sharePreviewResult) {
          sharePreviewResult.replaceChildren();
          const row = document.createElement('div');
          row.className = 'share-preview-links';
          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'subtle-chip-btn';
          copyBtn.textContent = 'Copy link';
          const waLink = document.createElement('a');
          waLink.href = whatsappHref;
          waLink.target = '_blank';
          waLink.rel = 'noopener noreferrer';
          waLink.className = 'subtle-chip-btn share-preview-wa';
          waLink.textContent = 'WhatsApp';
          row.append(copyBtn, waLink);
          const note = document.createElement('small');
          note.textContent = 'Let someone see your invitation before you publish.';
          note.title = 'Watermarked preview valid for 7 days. Pay only when ready to go live.';
          const url = document.createElement('input');
          url.readOnly = true;
          url.value = result.url;
          url.setAttribute('aria-label', 'Preview link');
          url.addEventListener('focus', () => url.select());
          copyBtn.addEventListener('click', () => copyInvitationLink(result.url, url, feedback));
          const field = document.createElement('div');
          field.className = 'preview-link-field';
          field.append(url);
          sharePreviewResult.append(note, field, row, feedback);
          sharePreviewResult.classList.remove('hidden');
          document.getElementById('paperShare').showModal();
        }
        let copied = false;
        try {
          await navigator.clipboard.writeText(result.url);
          copied = true;
        } catch {
          feedback.textContent = 'Select the link above to copy it manually.';
        }
        if (typeof navigator.share === 'function' && window.matchMedia('(max-width: 768px)').matches) {
          navigator.share({ title: 'Invitation Preview', text: 'Check out our wedding invitation preview!', url: result.url }).catch(() => {});
        }
        btn.textContent = copied ? 'Preview link copied ✓' : 'Preview link ready';
        resetLabel = setTimeout(() => { btn.textContent = originalLabel; resetLabel = null; }, 3200);
        trackAnalyticsEvent('preview_opened', { source: 'share_preview_link' });
      } catch (error) {
        btn.textContent = originalLabel;
        if (sharePreviewResult) {
          sharePreviewResult.textContent = error.message || 'Could not create preview link right now.';
          sharePreviewResult.classList.remove('hidden');
          document.getElementById('paperShare').showModal();
        }
      } finally {
        btn.disabled = false;
      }
    });
  });

});
