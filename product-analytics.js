import { cleanAnalyticsEvent, cleanProductLog, cleanWebAnalyticsEvent } from './analytics-events.js';
export { cleanAnalyticsEvent } from './analytics-events.js';

let available = false;
let distinctId = '';
let posthogConfigured = false;
let posthogConfig = null;
let posthog;
let posthogLoading;
let detailsProvider = () => ({});
let configured = false;
const pendingEvents = [];
export function setAnalyticsDetailsProvider(provider) { detailsProvider = provider; }

async function configurePostHogLogs() {
  const context = getAnalyticsContext();
  if (!context || !posthogConfig) {
    if (!context && available && typeof window !== 'undefined') {
      console.info('[Analytics] Tracking paused by browser privacy preference (DNT/GPC).');
    }
    return;
  }
  try {
    posthogLoading ||= import('posthog-js').then(module => module.default);
    posthog = await posthogLoading;
    if (typeof window !== 'undefined') window.posthog = posthog;
    const analytics = getAnalyticsContext();
    if (!analytics || !posthogConfig) return;
    if (!posthogConfigured) {
      posthog.init(posthogConfig.projectToken, {
        api_host: posthogConfig.host,
        bootstrap: { distinctID: analytics.distinctId, isIdentifiedID: false },
        persistence: 'memory',
        person_profiles: 'never',
        respect_dnt: true,
        autocapture: false,
        capture_pageview: true,
        capture_pageleave: true,
        rageclick: false,
        capture_dead_clicks: false,
        capture_heatmaps: false,
        capture_performance: true,
        capture_exceptions: false,
        disable_session_recording: true,
        disable_surveys: true,
        advanced_disable_flags: true,
        before_send: event => getAnalyticsContext() ? cleanWebAnalyticsEvent({
          ...event, properties: { ...event.properties, $raw_user_agent: navigator.userAgent }
        }) : null,
        logs: {
          serviceName: 'invitestory-web', environment: import.meta.env?.DEV ? 'development' : 'production',
          captureConsoleLogs: false,
          beforeSend(record) {
            const clean = cleanProductLog(record);
            if (!getAnalyticsContext() || !clean) return null;
            // SDK logs attach the current URL, which can contain draft recovery tokens.
            return { ...clean, attributes: { ...clean.attributes, 'url.full': null } };
          }
        }
      });
      posthogConfigured = true;
    } else {
      posthog.opt_in_capturing();
    }
  } catch { posthogLoading = null; }
}
export function configureProductAnalytics(config = {}) {
  configured = true;
  available = Boolean(config.available);
  posthogConfig = config.projectToken && ['https://us.i.posthog.com', 'https://eu.i.posthog.com'].includes(config.host) ? config : null;
  if (available) configurePostHogLogs();
  for (const event of pendingEvents.splice(0)) captureProductEvent(event.event, event.properties);
}

export function getAnalyticsContext() {
  if (!available || navigator.globalPrivacyControl || navigator.doNotTrack === '1') return null;
  if (!distinctId) {
    try { distinctId = sessionStorage.getItem('inviteStoryAnalyticsId') || ''; } catch {}
    if (!distinctId) distinctId = crypto.randomUUID();
    try { sessionStorage.setItem('inviteStoryAnalyticsId', distinctId); } catch {}
  }
  return { distinctId };
}

export function captureProductEvent(event, properties = {}) {
  if (!configured) {
    if (pendingEvents.length < 50) pendingEvents.push({ event, properties });
    return;
  }
  const analytics = getAnalyticsContext();
  if (!analytics) return;
  let details = {};
  try { details = detailsProvider() || {}; } catch {}
  const clean = cleanAnalyticsEvent(event, { ...details, ...properties, viewport: matchMedia('(max-width: 767px)').matches ? 'mobile' : 'desktop' });
  if (!clean) return;
  const body = JSON.stringify({ ...clean, ...analytics });
  fetch('/api/analytics', { method: 'POST', headers: { 'content-type': 'application/json' },
    body, keepalive: new TextEncoder().encode(body).byteLength < 60000 }).catch(() => {});
}

export function captureProductLog(level, message, attributes = {}) {
  if (!getAnalyticsContext() || !posthogConfigured || typeof posthog.logger?.[level] !== 'function') return;
  posthog.logger[level](message, attributes);
}
