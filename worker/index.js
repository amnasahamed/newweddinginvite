import { guestUrl, accountReady, checkoutReady, confirmCapture, matchesCapture, deliverReceipt, retryReceipts } from './client-services.js';
export { ImportQuota } from './import-quota.js';
import { PHOTO_CHARS, validVenuePhoto } from '../venue-photo.js';
import { eventIconKey } from '../event-icons.js';
import { guestNotes } from '../guest-notes.js';
import { savedLayout, savedReplyStyle } from '../invitation-layout.js';
import { extraOpenings } from '../extra-openings.js';
import { amplitudeAvailable, captureAmplitude } from './amplitude.js';
import { analyticsPolicy } from './analytics-policy.js';
import { amplitudeSalesAvailable, saveAmplitudeCheckout, revokeAmplitudeJourney, queueAmplitudePurchase,
  verifyRazorpayAnalytics, drainAmplitudeSales } from './amplitude-sales.js';
import { paypalConfigured, paypalApi, getPayPalOrder, capturePayPalOrder, completedCapture, verifyPayPalWebhook } from './paypal.js';
import { findWeddingTrack } from '../music-catalog.js';
import { MAX_IMPORT_BYTES, validateImportInput, extractInvitation } from './gemini-import.js';
import { cleanAnalyticsEvent } from '../analytics-events.js';
import { verifyGoogleIdToken } from './google-auth.js';
import { PUBLISHING_TERMS_VERSION, calendarDeadline, editingDeadline, extensionPrice, invitationQuote } from '../invitation-policy.js';
const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_SHARE_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_CONFIG_BYTES = 48 * 1024 + PHOTO_CHARS;
const MAX_ITINERARY_EVENTS = 25;
const MAX_DOOR_POSTER_BYTES = 6 * 1024 * 1024;
const MAX_DOOR_THUMB_BYTES = 256 * 1024;
const MAX_DOOR_VIDEO_BYTES = 30 * 1024 * 1024;
const EXPIRED_DRAFT_CLEANUP_BATCH_SIZE = 100;
const EXPIRED_DRAFT_CLEANUP_MAX_BATCHES = 10;
const DRAFT_TTL_SECONDS = 72 * 60 * 60;
const OTP_TTL_SECONDS = 10 * 60;
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const ADMIN_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const PARTNER_TERMS_VERSION = '2026-12-09';
const TERMS_VERSION = PUBLISHING_TERMS_VERSION;
import { isValidSlug } from './guest-slug.js';
const OCCASION_LABELS = Object.freeze({
  wedding: 'Wedding', engagement: 'Engagement',
  reception: 'Reception', anniversary: 'Anniversary', other: 'Celebration'
});

function resolveOccasion(config = {}) {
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

const VALID_REVEAL_CATEGORIES = ['door', 'envelope', 'window', 'curtain', 'special'];

function normalizeRevealCategory(val) {
  const clean = String(val || '').trim().toLowerCase();
  return VALID_REVEAL_CATEGORIES.includes(clean) ? clean : 'door';
}

const BUILTIN_DOORS = [
  { id: '1', title: 'Emerald Arch', description: 'Botanical bougainvillea arch & classic sage tone', category: 'door' },
  { id: '2', title: 'Royal Mediterranean', description: 'Majestic royal blue door with floral surround', category: 'door' },
  { id: '3', title: 'Moroccan Emerald', description: 'Intricate arabesque arch with brass lantern', category: 'door' },
  { id: '4', title: 'Gold Arabesque', description: 'Ornate geometric gold lattice & white arch', category: 'door' },
  { id: '6', title: 'Blush Tree of Life', description: 'Sculptural carved tree motif & soft plaster', category: 'door' },
  ...extraOpenings
];
const BUILTIN_DOOR_IDS = BUILTIN_DOORS.map((door) => door.id);

const SECTION_DEFINITIONS = [
  ['opening', 'Opening prompt (tap to open)'],
  ['invocation', 'Opening greeting'],
  ['greeting', 'Family greeting'],
  ['names', 'Couple names'],
  ['tagline', 'Invitation message'],
  ['date', 'Scratch-to-reveal date card'],
  ['countdown', 'Live countdown'],
  ['venue', 'Venue & location'],
  ['itinerary', 'Event itinerary'],
  ['quote', 'Couple quote'],
  ['dressCode', 'Dress code badge'],
  ['actions', 'Action buttons (calendar / map / RSVP)'],
  ['footer', 'Replay footer']
];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      const response = await routeRequest(request, env, ctx, url);
      return withSecurityHeaders(response, env);
    } catch (error) {
      console.error(JSON.stringify({ event: 'request_failed', path: url.pathname, message: error?.message }));
      return withSecurityHeaders(json({ error: 'The request could not be completed. Please try again.' }, 500), env);
    }
  },

  async scheduled(_controller, env, ctx) {
    if (env.PROJECT_MODE !== 'standalone') ctx.waitUntil(runScheduledMaintenance(env, ctx));
  }
};

// Some asset servers (including local Wrangler) ignore byte ranges. Browsers
// need a partial response to seek to the final frame on Skip and editor preview.
async function serveOpening(request, env) {
  const response = await env.ASSETS.fetch(request);
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('range') || '');
  if (response.status !== 200 || !range || request.headers.has('if-range')) return response;
  const bytes = await response.arrayBuffer();
  const start = Number(range[1]);
  const end = Math.min(bytes.byteLength - 1, range[2] ? Number(range[2]) : Infinity);
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
  const headers = new Headers(response.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${start}-${end}/${bytes.byteLength}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}

async function routeRequest(request, env, ctx, url) {
      const publishing = env.PROJECT_MODE === 'publishing';
      if ((publishing || env.PROJECT_MODE === 'standalone') && url.hostname === 'vowvel.com' && ['GET', 'HEAD'].includes(request.method)) {
        url.protocol = 'https:';
        url.hostname = 'www.vowvel.com';
        url.port = '';
        return Response.redirect(url.href, 308);
      }
      if (env.PROJECT_MODE === 'standalone') {
        if (request.method === 'GET' && url.pathname === '/api/public/config') return getPublicSiteConfig({});
        if (request.method === 'GET' && url.pathname === '/api/settings') return getSettings({
          PUBLIC_ROOT_DOMAIN: env.PUBLIC_ROOT_DOMAIN, INVITATION_PRICE_PAISE: env.INVITATION_PRICE_PAISE,
          GEMINI_API_KEY: env.IMPORT_QUOTA && env.GEMINI_API_KEY
        }, request);
        if (request.method === 'GET' && url.pathname === '/api/auth/me') return json({client:null});
        if (url.pathname === '/api/public/current' || url.pathname.startsWith('/i/') || url.searchParams.has('invite')) {
          return new Response('Invitation not found', {status:404});
        }
        // Only the import endpoint may continue through the shared origin and host checks.
        if (url.pathname !== '/api/invitation-import' && (url.pathname.startsWith('/api/') || url.pathname.startsWith('/door-media/'))) {
          return json({error:'Cloud services are not configured for this project.'},503);
        }
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !['/api/webhooks/razorpay', '/api/webhooks/paypal'].includes(url.pathname)) {
        const origin = request.headers.get('origin');
        if (origin && origin !== url.origin) return json({ error: 'Cross-site request blocked.' }, 403);
      }
      const studioHost = String(env.STUDIO_HOST || `diy.${env.PUBLIC_ROOT_DOMAIN || 'invitestory.in'}`).toLowerCase();
      const isStudio = url.hostname === studioHost ||
        (url.hostname === env.STUDIO_ALIAS && (publishing || env.PROJECT_MODE === 'standalone'));
      // Guest origins serve only their own public invitation, media and static files.
      if (publishing && !isStudio) {
        const slug = resolveSlug(url, env);
        if (!isValidSlug(slug) || url.hostname !== `${slug}.${env.PUBLIC_ROOT_DOMAIN}` ||
            !['GET', 'HEAD'].includes(request.method)) return new Response('Not found', { status: 404 });
        if (url.pathname === '/' || url.pathname === '/index.html') return serveInvitationHtml(request, env, slug);
        if (url.pathname === '/api/public/current') return getPublicInvitation(request, env);
        if (url.pathname === `/og/${slug}.png`) return serveShareImage(request, env);
        if (url.pathname === `/media/${slug}/soundtrack`) return serveAudio(request, env);
        if (!/^\/(?:assets|music|paper|door-media)\//.test(url.pathname) &&
            !/^\/(?:favicon\.(?:svg|ico)|vowvel-\d+\.png|apple-touch-icon\.png|site\.webmanifest|robots\.txt|api\/public\/config)$/.test(url.pathname)) {
          return new Response('Not found', { status: 404 });
        }
      }
      // Client accounts run independently of payment activation. Keep other staff APIs closed.
      if (publishing && isStudio && url.pathname.startsWith('/api/')) {
        const path = url.pathname;
        const publicApi = ['/api/settings', '/api/public/current', '/api/public/config', '/api/auth/google/config',
          '/api/invitation-import', '/api/preview-links'].includes(path) || path.startsWith('/api/slugs/');
        const clientApi = /^\/api\/(?:auth\/(?:me|request-code|verify-code|logout|google)|projects(?:\/latest)?|invitations\/[a-z0-9-]+)$/.test(path);
        const checkoutApi = path === '/api/orders' || path.startsWith('/api/coupons/');
        const settlement = path === '/api/webhooks/razorpay' || path === '/api/payments/verify' || path.startsWith('/api/drafts/');
        if (!publicApi && !clientApi && !(checkoutApi && checkoutReady(env)) &&
            !(settlement && env.RAZORPAY_KEY_ID?.startsWith('rzp_live_') && env.RAZORPAY_KEY_SECRET)) {
          return json({ error: 'This service is temporarily unavailable.' }, 503);
        }
      }
      if (publishing && isStudio && request.method === 'GET' && url.searchParams.has('invite')) {
        const slug = normaliseSlug(url.searchParams.get('invite'));
        if (!isValidSlug(slug)) return new Response('Not found', {status:404});
        return Response.redirect(guestUrl(env, slug), 302);
      }
      if (url.hostname.toLowerCase() === `opening.${env.PUBLIC_ROOT_DOMAIN || 'invitestory.in'}`) {
        url.hostname = studioHost;
        return Response.redirect(url.toString(), 308);
      }
      // Admin and partner-manager pages and APIs are available only on the configured studio host.
      const adminPath = /^\/(?:admin(?:[/.]|$)|api\/admin(?:\/|$)|manager(?:[/.]|$)|api\/manager(?:\/|$))/i.test(decodeURIComponent(url.pathname));
      if (adminPath && url.hostname.toLowerCase() !== studioHost) {
        return new Response('Not found', { status: 404 });
      }
      if (request.method === 'GET' && url.pathname === '/api/settings') return getSettings(env, request);
      if (['/api/invitation-import', '/api/analytics', '/api/analytics/amplitude', '/api/analytics/amplitude/revoke'].includes(url.pathname)) {
        if (!isStudio && !['localhost', '127.0.0.1'].includes(url.hostname)) return json({ error: 'Not found.' }, 404);
        if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
        if (url.pathname === '/api/analytics/amplitude') return captureAmplitude(request, env, { readJson });
        if (url.pathname === '/api/analytics/amplitude/revoke') return revokeAmplitudeJourney(request, env, readJson);
        return url.pathname === '/api/invitation-import' ? importInvitation(request, env, ctx) : captureAnalytics(request, env, ctx);
      }
      if (request.method === 'POST' && url.pathname === '/api/auth/request-code') return requestLoginCode(request, env);
      if (request.method === 'POST' && url.pathname === '/api/auth/verify-code') return verifyLoginCode(request, env);
      if (request.method === 'GET' && url.pathname === '/api/auth/google/config') return googleSignInConfig(env);
      if (request.method === 'POST' && url.pathname === '/api/auth/google') return customerGoogleSignIn(request, env);
      if (request.method === 'POST' && url.pathname === '/api/auth/logout') return logout(request, env);
      if (request.method === 'GET' && url.pathname === '/api/auth/me') return getCurrentClient(request, env);
      if (request.method === 'GET' && url.pathname === '/api/invitations/mine') return listOwnedInvitations(request, env);
      if (request.method === 'PATCH' && /^\/api\/invitations\/[a-z0-9-]+$/.test(url.pathname)) return correctInvitation(request, env);
      if (request.method === 'GET' && url.pathname === '/api/projects/latest') return getLatestProject(request, env);
      if (request.method === 'POST' && url.pathname === '/api/projects') return saveProject(request, env);
      if (request.method === 'GET' && url.pathname === '/api/public/current') return getPublicInvitation(request, env);
      if (request.method === 'GET' && url.pathname.startsWith('/api/slugs/')) return checkSlug(url, env);
      if (request.method === 'GET' && url.pathname.startsWith('/api/coupons/')) return checkCoupon(url, env, request);
      if (request.method === 'POST' && url.pathname === '/api/partners/register') return registerInfluencer(request, env);
      if (request.method === 'POST' && url.pathname === '/api/partners/register/verify') return verifyInfluencerRegistration(request, env);
      if (request.method === 'POST' && url.pathname === '/api/partners/auth/request-code') return requestInfluencerLoginCode(request, env);
      if (request.method === 'POST' && url.pathname === '/api/partners/auth/verify-code') return verifyInfluencerLoginCode(request, env);
      if (request.method === 'POST' && url.pathname === '/api/partners/auth/google') return partnerGoogleSignIn(request, env);
      if (request.method === 'POST' && url.pathname === '/api/partners/coupon-code') return choosePartnerCouponCode(request, env);
      if (request.method === 'GET' && url.pathname === '/api/partners/code-available') return checkPartnerCode(request, env, url);
      if (request.method === 'POST' && url.pathname === '/api/partners/auth/logout') return influencerLogout(request, env);
      if (request.method === 'GET' && url.pathname === '/api/partners/dashboard') return influencerDashboard(request, env);
      if (request.method === 'PATCH' && url.pathname === '/api/partners/profile') return updateInfluencerProfile(request, env);
      if (request.method === 'POST' && url.pathname === '/api/partners/disputes') return partnerCreateDispute(request, env);
      if (request.method === 'POST' && /^\/api\/partners\/disputes\/[^/]+\/messages$/.test(url.pathname)) return partnerReplyDispute(request, env);
      if (request.method === 'POST' && url.pathname === '/api/paypal/start') return startPayPal(request, env);
      if (request.method === 'POST' && url.pathname === '/api/paypal/capture') return finishPayPal(request, env, ctx);
      if (request.method === 'POST' && url.pathname === '/api/webhooks/paypal') return paypalWebhook(request, env, ctx);
      if (request.method === 'POST' && url.pathname === '/api/orders') return createOrder(request, env);
      if (request.method === 'POST' && url.pathname === '/api/preview-links') return createPreviewLink(request, env);
      if (request.method === 'PUT' && /^\/api\/drafts\/[^/]+\/audio$/.test(url.pathname)) return uploadAudio(request, env);
      if (request.method === 'PUT' && /^\/api\/drafts\/[^/]+\/share-image$/.test(url.pathname)) return uploadShareImage(request, env);
      if (request.method === 'POST' && url.pathname === '/api/payments/verify') return verifyPayment(request, env, ctx);
      if (request.method === 'POST' && url.pathname === '/api/webhooks/razorpay') return handleRazorpayWebhook(request, env, ctx);
      if (['GET', 'HEAD'].includes(request.method) && url.pathname.startsWith('/media/')) return serveAudio(request, env);
      if (request.method === 'GET' && url.pathname.startsWith('/door-media/')) return serveDoorMedia(request, env);
      if (request.method === 'GET' && url.pathname.startsWith('/og/')) return serveShareImage(request, env);
      // --- Admin panel API ---
      if (request.method === 'POST' && url.pathname === '/api/admin/request-code') return requestAdminLoginCode(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/verify-code') return verifyAdminLoginCode(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/google') return adminGoogleSignIn(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/logout') return adminLogout(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/me') return adminMe(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/purchases') return adminListPurchases(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/overview') return adminOverview(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/customers') return adminListCustomers(request, env);
      if (request.method === 'GET' && /^\/api\/admin\/invitations\/[^/]+$/.test(url.pathname)) return adminGetInvitation(request, env);
      if (request.method === 'PATCH' && /^\/api\/admin\/invitations\/[^/]+$/.test(url.pathname)) return adminManageInvitation(request, env, ctx);
      if (request.method === 'PUT' && /^\/api\/admin\/invitations\/[^/]+\/share-image$/.test(url.pathname)) return adminUploadInvitationShareImage(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/operations') return adminOperations(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/reconcile-payments') return adminReconcilePayments(request, env, ctx);
      if (request.method === 'GET' && url.pathname === '/api/admin/business-settings') return adminGetBusinessSettings(request, env);
      if (request.method === 'PUT' && url.pathname === '/api/admin/business-settings') return adminSaveBusinessSettings(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/doors') return adminListDoors(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/doors') return adminCreateDoor(request, env);
      if (request.method === 'PATCH' && /^\/api\/admin\/doors\/[^/]+$/.test(url.pathname)) return adminUpdateDoor(request, env);
      if (request.method === 'DELETE' && /^\/api\/admin\/doors\/[^/]+$/.test(url.pathname)) return adminDeleteDoor(request, env);
      if (request.method === 'PUT' && /^\/api\/admin\/doors\/[^/]+\/poster$/.test(url.pathname)) return adminUploadDoorPoster(request, env);
      if (request.method === 'PUT' && /^\/api\/admin\/doors\/[^/]+\/video$/.test(url.pathname)) return adminUploadDoorVideo(request, env);
      if (request.method === 'PUT' && /^\/api\/admin\/doors\/[^/]+\/thumb$/.test(url.pathname)) return adminUploadDoorThumb(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/sections') return adminGetSections(request, env);
      if (request.method === 'PUT' && url.pathname === '/api/admin/sections') return adminSaveSections(request, env);
      if (request.method === 'GET' && url.pathname === '/api/admin/coupons') return adminListCoupons(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/coupons/bulk') return adminBulkCreateCoupons(request, env);
      if (request.method === 'POST' && url.pathname === '/api/admin/coupons') return adminSaveCoupon(request, env);
      if (request.method === 'GET' && /^\/api\/admin\/coupons\/[^/]+$/.test(url.pathname)) return adminCouponDetails(request, env);
      if (request.method === 'PATCH' && /^\/api\/admin\/coupons\/[^/]+$/.test(url.pathname)) return adminSaveCoupon(request, env);
      if (request.method === 'DELETE' && /^\/api\/admin\/coupons\/[^/]+$/.test(url.pathname)) return adminDeleteCoupon(request, env);
      if (request.method === 'POST' && /^\/api\/admin\/coupons\/[^/]+\/send-statement$/.test(url.pathname)) return adminSendCouponStatement(request, env);
      if (request.method === 'PATCH' && /^\/api\/admin\/coupons\/[^/]+\/payouts\/\d{4}-\d{2}$/.test(url.pathname)) return adminSaveCouponPayout(request, env);
      // --- Partner manager API (manager or admin session) ---
      if (url.pathname.startsWith('/api/manager/')) {
        const path = url.pathname;
        const method = request.method;
        if (method === 'POST' && path === '/api/manager/request-code') return requestManagerLoginCode(request, env);
        if (method === 'POST' && path === '/api/manager/verify-code') return verifyManagerLoginCode(request, env);
        if (method === 'POST' && path === '/api/manager/google') return managerGoogleSignIn(request, env);
        if (method === 'POST' && path === '/api/manager/logout') return managerLogout(request, env);
        if (method === 'GET' && path === '/api/manager/me') return managerMe(request, env);
        if (method === 'GET' && path === '/api/manager/overview') return managerOverview(request, env);
        if (method === 'GET' && path === '/api/manager/partners') return managerListPartners(request, env);
        if (method === 'POST' && path === '/api/manager/partners') return managerCreatePartner(request, env);
        if (method === 'GET' && /^\/api\/manager\/partners\/[^/]+$/.test(path)) return managerPartnerDetails(request, env);
        if (method === 'PATCH' && /^\/api\/manager\/partners\/[^/]+$/.test(path)) return managerUpdatePartner(request, env);
        if (method === 'DELETE' && /^\/api\/manager\/partners\/[^/]+$/.test(path)) return managerRemovePartner(request, env);
        if (method === 'POST' && /^\/api\/manager\/partners\/[^/]+\/statement$/.test(path)) return managerSendStatement(request, env);
        if (method === 'PUT' && /^\/api\/manager\/partners\/[^/]+\/payouts\/[^/]+$/.test(path)) return managerSavePayout(request, env);
        if (method === 'GET' && path === '/api/manager/payouts') return managerPayouts(request, env);
        if (method === 'GET' && path === '/api/manager/disputes') return managerListDisputes(request, env);
        if (method === 'GET' && /^\/api\/manager\/disputes\/[^/]+$/.test(path)) return managerDisputeDetails(request, env);
        if (method === 'PATCH' && /^\/api\/manager\/disputes\/[^/]+$/.test(path)) return managerUpdateDispute(request, env);
        if (method === 'GET' && path === '/api/manager/activity') return managerActivity(request, env);
        return json({ error: 'Not found.' }, 404);
      }
      // Public site configuration consumed by the invitation page (doors + sections).
      if (request.method === 'GET' && url.pathname === '/api/public/config') return getPublicSiteConfig(env);
      // Keep one canonical admin URL and bypass Static Assets' HTML redirects.
      if (request.method === 'GET' && url.pathname === '/admin/') {
        url.pathname = '/admin';
        return Response.redirect(url.toString(), 308);
      }
      if (request.method === 'GET' && url.pathname === '/admin') {
        return env.ASSETS.fetch(new Request(new URL('/admin.html', request.url), request));
      }
      if (request.method === 'GET' && url.pathname === '/manager/') {
        url.pathname = '/manager';
        return Response.redirect(url.toString(), 308);
      }
      if (request.method === 'GET' && url.pathname === '/manager') {
        return env.ASSETS.fetch(new Request(new URL('/manager.html', request.url), request));
      }
      if (request.method === 'GET' && ['/partners', '/partners/'].includes(url.pathname)) {
        return env.ASSETS.fetch(new Request(new URL('/partners.html', request.url), request));
      }
      // SEO landing page for "wedding invitation maker" searches; studio host only.
      if (request.method === 'GET' && ['/wedding-invitation-maker', '/wedding-invitation-maker/'].includes(url.pathname)
        && isStudio) {
        return env.ASSETS.fetch(new Request(new URL('/wedding-invitation-maker.html', request.url), request));
      }
      if (request.method === 'GET' && ['/legal', '/terms', '/privacy', '/refunds'].includes(url.pathname)) {
        return serveLegalPage(request, env);
      }
      if (request.method === 'GET' && url.pathname.startsWith('/i/')) {
        const slug = normaliseSlug(url.pathname.slice(3));
        if (!isValidSlug(slug)) return new Response('Not found', { status: 404 });
        return Response.redirect(guestUrl(env, slug), 302);
      }
      if (request.method === 'GET' && /^\/preview\/[a-zA-Z0-9_-]{12,64}$/.test(url.pathname)) {
        return servePreviewHtml(request, env, url.pathname.slice('/preview/'.length));
      }
      const invitationSlug = resolveSlug(url, env);
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html') && isValidSlug(invitationSlug)) {
        return serveInvitationHtml(request, env, invitationSlug);
      }
      if (request.method === 'GET' && url.pathname === '/') {
        return env.ASSETS.fetch(new Request(new URL('/index.html', request.url), request));
      }
      if (request.method === 'GET' && /^\/assets\/doors\/\d+\.mp4$/.test(url.pathname)) {
        return serveOpening(request, env);
      }
      return env.ASSETS.fetch(request);
}

function withSecurityHeaders(response, env) {
  const headers = new Headers(response.headers);
  const posthogHost = analyticsHost(env);
  const posthogCspHost = env.POSTHOG_PROJECT_TOKEN && posthogHost ? new URL(posthogHost).hostname.replace(/^[^.]+\./, '*.') : '';
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('x-frame-options', 'SAMEORIGIN');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(self "https://checkout.razorpay.com")');
  headers.set('content-security-policy', `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://connect.facebook.net https://checkout.razorpay.com https://challenges.cloudflare.com https://static.cloudflareinsights.com https://accounts.google.com/gsi/client${posthogCspHost ? ` https://${posthogCspHost}` : ''}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com/gsi/style; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://www.facebook.com https://connect.facebook.net https://api.razorpay.com https://lumberjack.razorpay.com https://challenges.cloudflare.com https://cloudflareinsights.com https://*.cloudflareinsights.com https://accounts.google.com/gsi/${posthogCspHost ? ` https://${posthogCspHost}` : ''}; worker-src 'self' blob: data:; frame-src https://api.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com https://www.youtube-nocookie.com https://www.youtube.com https://accounts.google.com/gsi/; form-action 'self' https://api.razorpay.com; upgrade-insecure-requests`);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { ...JSON_HEADERS, ...headers } });
}

function checkoutMarket(request, region) {
  if (region === 'india' || region === 'international') return region;
  const country = request.cf?.country;
  return country && !['IN', 'XX', 'T1'].includes(country) ? 'international' : 'india';
}
function marketPrice(env, market) {
  return market === 'international' ? 1900 : getPrice(env);
}
function getSettings(env, request) {
  const market = checkoutMarket(request, new URL(request.url).searchParams.get('region'));
  const amount = marketPrice(env, market);
  return json({
    rootDomain: env.PUBLIC_ROOT_DOMAIN || 'yourdomain.com',
    priceLabel: market === 'international' ? 'US$19' : `₹${(amount / 100).toLocaleString('en-IN')}`,
    amountPaise: amount, currency: market === 'international' ? 'USD' : 'INR', market,
    provider: 'razorpay',
    managedAddonUsdCents: 2500,
    managedPriceLabel: market === 'international' ? 'US$44' : `₹${(amount / 100).toLocaleString('en-IN')} + US$25`,
    aiAvailable: Boolean(env.GEMINI_API_KEY),
    amplitude: { available: amplitudeAvailable(env) && analyticsPolicy(request) !== 'unavailable',
      collectionMode: analyticsPolicy(request), purchaseAvailable: amplitudeSalesAvailable(env) },
    analyticsAvailable: Boolean(env.POSTHOG_PROJECT_TOKEN && analyticsHost(env)),
    posthog: env.POSTHOG_PROJECT_TOKEN && analyticsHost(env) ? { projectToken: env.POSTHOG_PROJECT_TOKEN, host: analyticsHost(env) } : null,
    available: checkoutReady(env),
    emailSignIn: accountReady(env),
    verifyDeliveryEmail: Boolean(env.CHECKOUT_MODE || env.PROJECT_MODE === 'publishing'),
    testCheckout: env.CHECKOUT_MODE === 'test',
    extensionAmountPaise: extensionPrice(market === 'international' ? 'USD' : 'INR'),
    termsVersion: TERMS_VERSION
  }, 200, { 'cache-control': 'private, no-store' });
}

function analyticsHost(env) {
  const host = env.POSTHOG_HOST || 'https://us.i.posthog.com';
  return ['https://us.i.posthog.com', 'https://eu.i.posthog.com'].includes(host) ? host : null;
}

function aiAnalyticsContext(value) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value?.distinctId || '')) return null;
  return { distinctId: value.distinctId };
}

function captureAiGeneration(env, ctx, analytics, traceId, properties) {
  const host = analyticsHost(env);
  if (!analytics || !env.POSTHOG_PROJECT_TOKEN || !host) return;
  ctx.waitUntil(fetch(`${host}/capture/`, {
    method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_key: env.POSTHOG_PROJECT_TOKEN, event: '$ai_generation',
      properties: { ...properties, distinct_id: analytics.distinctId, $ai_trace_id: traceId, $ai_session_id: null, $process_person_profile: false, $geoip_disable: true } })
  }).then(response => { if (!response.ok) console.warn('ai_observability_delivery_failed'); }).catch(() => {}));
}

async function checkImportQuota(request, env) {
  const dailyLimit = Math.max(1, Math.min(1000, Number(env.GEMINI_DAILY_LIMIT) || 200));
  if (env.IMPORT_QUOTA) {
    const actor = await hashClientIp(request, env);
    const counter = env.IMPORT_QUOTA.get(env.IMPORT_QUOTA.idFromName('shared'));
    const result = await counter.fetch('https://quota.internal/', {
      method: 'POST', body: JSON.stringify({ actor, limit: dailyLimit })
    });
    return result.ok ? result.text() : 'unavailable';
  }
  if (!(await enforceAbuseLimit(request, env, 'invitation-import', 5, 3600))) return 'hour';
  const day = Math.floor(Date.now() / 86400000) * 86400;
  const quota = await env.DB.prepare(`INSERT INTO abuse_counters (scope, actor_hash, window_start, request_count)
    VALUES ('gemini-daily', 'shared', ?, 1) ON CONFLICT(scope, actor_hash, window_start)
    DO UPDATE SET request_count = request_count + 1 RETURNING request_count`).bind(day).first();
  return Number(quota?.request_count) > dailyLimit ? 'day' : 'ok';
}

async function importInvitation(request, env, ctx) {
  if (!env.GEMINI_API_KEY || (env.PROJECT_MODE === 'standalone' && !env.IMPORT_QUOTA)) return json({ error: 'Card autofill is not available yet. You can enter your details below.' }, 503);
  const body = await readJson(request, MAX_IMPORT_BYTES);
  const input = validateImportInput(body);
  if (input.error) return json({ error: input.error }, 400);
  const analytics = aiAnalyticsContext(body?.analytics);
  const quota = await checkImportQuota(request, env);
  if (quota === 'hour') return json({ error: 'You have reached the autofill limit for this hour. You can still enter or edit details below.' }, 429);
  if (quota === 'day') return json({ error: 'Autofill has reached today’s limit. Please enter your details below.' }, 429);
  if (quota !== 'ok') return json({ error: 'Autofill is temporarily unavailable.' }, 503);
  try {
    const traceId = crypto.randomUUID();
    const { cardText, ...fields } = await extractInvitation(env, input.parts, fetch,
      properties => captureAiGeneration(env, ctx, analytics, traceId, properties), body.includeTranscript);
    return json({ fields, cardText }, 200, { 'cache-control': 'no-store' });
  } catch {
    return json({ error: 'We could not read those details right now. Try a clearer card or enter them below. Your draft has not changed.' }, 502);
  }
}

async function captureAnalytics(request, env) {
  if (!env.POSTHOG_PROJECT_TOKEN) return new Response(null, { status: 204 });
  const body = await readJson(request, 262144);
  const event = cleanAnalyticsEvent(body?.event, body?.properties);
  if (!event || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body?.distinctId || '')) return json({ error: 'Invalid event.' }, 400);
  if (!(await enforceAbuseLimit(request, env, 'product-analytics', 1200, 3600))) return new Response(null, { status: 429 });
  const host = analyticsHost(env);
  if (!host) return json({ error: 'Analytics unavailable.' }, 503);
  // Classification must describe the originating browser, not this Worker.
  const userAgent = request.headers.get('user-agent')?.slice(0, 2048);
  try {
    const response = await fetch(`${host}/capture/`, {
      method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: env.POSTHOG_PROJECT_TOKEN, event: event.event,
        properties: { ...event.properties, distinct_id: body.distinctId, $process_person_profile: false, $geoip_disable: true,
          ...(userAgent ? { $raw_user_agent: userAgent } : {}) } })
    });
    if (!response.ok) {
      console.warn('product_analytics_delivery_failed');
      return json({ error: 'Analytics delivery failed.' }, 502);
    }
    return new Response(null, { status: 202 });
  } catch {
    console.warn('product_analytics_delivery_failed');
    return json({ error: 'Analytics delivery failed.' }, 502);
  }
}

// Short-lived production checkout check. One verified account and one unique slug.
async function privateCheckPrice(env, session, code, market, months, slug) {
  if (!session || code !== 'VOWCHECK27' || market !== 'india' || months !== 6 ||
      slug !== 'zayd-layla-check' || env.CHECKOUT_MODE !== 'live' || Date.now() >= 1798391818000 ||
      getPrice(env) !== 199900 || await sha256(session.email.toLowerCase() + ':' + code) !== '8e77e585e2bf6be081b37391176c45eb1e92150f79a72e6354ed9a0ace5983ea') return null;
  return {code, coupon_type:'promotion', discount_bps:9995, commission_bps:0};
}

async function checkCoupon(url, env, request) {
  if (url.pathname === '/api/coupons/VOWCHECK27') {
    const offer = await privateCheckPrice(env, await resolveSession(request, env), 'VOWCHECK27',
      checkoutMarket(request, url.searchParams.get('region')), Number(url.searchParams.get('months') || 6), 'zayd-layla-check');
    if (!offer) return json({valid:false,error:'Invalid or expired offer.'},404);
    return json({valid:true,code:offer.code,discountPercent:99.95,originalAmountPaise:199900,
      discountPaise:199800,amountPaise:100,validityMonths:6},200,{'cache-control':'private, no-store'});
  }
  const code = normaliseCouponCode(decodeURIComponent(url.pathname.slice('/api/coupons/'.length)));
  if (!code) return json({ valid: false, error: 'Enter a valid coupon code.' }, 400);
  const coupon = await env.DB.prepare(`SELECT c.code, c.discount_bps, c.max_redemptions,
    (SELECT COUNT(*) FROM invitations i WHERE i.coupon_code = c.code) AS redemptions
    FROM influencer_coupons c WHERE c.code = ? AND c.active = 1`).bind(code).first();
  if (!coupon) return json({ valid: false, error: 'This coupon code is not valid.' }, 404);
  if (coupon.max_redemptions && Number(coupon.redemptions) >= Number(coupon.max_redemptions)) return json({ valid: false, error: 'This coupon has reached its usage limit.' }, 409);
  const market = checkoutMarket(request, url.searchParams.get('region'));
  const validityMonths = Number(url.searchParams.get('months') || 6);
  if (![6, 12].includes(validityMonths)) return json({ valid: false, error: 'Choose 6 or 12 months.' }, 400);
  const quote = invitationQuote(marketPrice(env, market), market === 'international' ? 'USD' : 'INR', validityMonths, Number(coupon.discount_bps));
  return json({ valid: true, code: coupon.code, discountPercent: Number(coupon.discount_bps) / 100, originalAmountPaise: quote.originalAmount, discountPaise: quote.discountAmount, amountPaise: quote.amount, validityMonths });
}

const DEFAULT_BUSINESS_SETTINGS = {
  legalName: 'AMNAS AHAMED KT',
  address: '',
  grievanceOfficer: '',
  supportEmail: 'hello@moregoodthings.in',
  supportPhone: '+91 82815 83882'
};

async function readBusinessSettings(env) {
  if (env.PROJECT_MODE === 'standalone') return DEFAULT_BUSINESS_SETTINGS;
  const row = await env.DB.prepare("SELECT value_json FROM admin_settings WHERE key = 'business'").first();
  let stored = {};
  try { stored = JSON.parse(row?.value_json || '{}'); } catch {}
  return { ...DEFAULT_BUSINESS_SETTINGS, ...stored };
}

async function serveLegalPage(request, env) {
  const [assetResponse, settings] = await Promise.all([
    env.ASSETS.fetch(new Request(new URL('/legal.html', request.url), request)),
    readBusinessSettings(env)
  ]);
  if (!assetResponse.ok) return assetResponse;
  const complete = Boolean(settings.legalName && settings.address && settings.grievanceOfficer && settings.supportEmail && settings.supportPhone);
  const phoneDigits = String(settings.supportPhone || '').replace(/\D/g, '');
  let html = await assetResponse.text();
  html = html
    .replace(/<strong data-business-legal-name>[^<]*<\/strong>/, `<strong data-business-legal-name>${escapeHtml(settings.legalName)}</strong>`)
    .replace(/<strong data-business-address>[^<]*<\/strong>/, `<strong data-business-address>${escapeHtml(settings.address || 'Not provided')}</strong>`)
    .replace(/<strong data-grievance-officer>[^<]*<\/strong>/, `<strong data-grievance-officer>${escapeHtml(settings.grievanceOfficer || 'Not provided')}</strong>`)
    .replace(/<a data-support-email[^>]*>[^<]*<\/a>/, `<a data-support-email href="mailto:${escapeAttribute(settings.supportEmail)}">${escapeHtml(settings.supportEmail)}</a>`)
    .replace(/<a data-support-phone[^>]*>[^<]*<\/a>/, `<a data-support-phone href="https://wa.me/${escapeAttribute(phoneDigits)}">${escapeHtml(settings.supportPhone)}</a>`);
  if (complete) html = html.replace(/<p class="notice" data-compliance-warning>[\s\S]*?<\/p>/, '');
  const headers = new Headers(assetResponse.headers);
  // The asset's validators and byte count belong to the unpersonalized shell.
  for (const header of ['etag', 'last-modified', 'content-length', 'content-encoding']) headers.delete(header);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=300');
  return new Response(html, { headers });
}

function publicInvitations(env) {
  return env.PROJECT_MODE === 'publishing' ? 'public_invitations' : 'invitations';
}

async function checkSlug(url, env) {
  const slug = normaliseSlug(decodeURIComponent(url.pathname.slice('/api/slugs/'.length)));
  if (!isValidSlug(slug)) return json({ available: false });
  await deleteExpiredSlug(slug, env);
  const [invitation, draft] = await Promise.all([
    env.DB.prepare(`SELECT 1 FROM ${publicInvitations(env)} WHERE slug = ? LIMIT 1`).bind(slug).first(),
    env.DB.prepare("SELECT 1 FROM drafts WHERE slug = ? AND status = 'pending' AND expires_at > unixepoch() LIMIT 1").bind(slug).first()
  ]);
  return json({ available: !invitation && !draft });
}

async function createOrder(request, env) {
  if (!(await enforceAbuseLimit(request, env, 'checkout', 10, 60 * 60))) return json({ error: 'Too many checkout attempts. Please try again later.' }, 429);
  const body = await readJson(request, MAX_CONFIG_BYTES + 2048);
  if (!body) return json({ error: 'Invalid request.' }, 400);

  const market = checkoutMarket(request, body.region);
  const provider = 'razorpay';
  const currency = market === 'international' ? 'USD' : 'INR';
  const validityMonths = body.validityMonths ?? 6;
  if (![6, 12].includes(validityMonths)) return json({ error: 'Choose 6 or 12 months of hosting and editing.' }, 400);
  if (!checkoutReady(env)) return json({ error: 'This payment option is temporarily unavailable. Please contact support.' }, 503);
  const email = String(body.email || '').trim().toLowerCase();
  const slug = normaliseSlug(body.slug || '');
  const config = await sanitiseConfig(body.config, env);
  const session = await resolveSession(request, env);
  const projectId = String(body.projectId || '').trim();
  const marketingEmailConsent = body.marketingEmailConsent === true;
  const couponCode = normaliseCouponCode(body.couponCode || '');
  if (body.termsAccepted !== true || body.termsVersion !== TERMS_VERSION) {
    return json({ error: 'Please review and accept the publishing terms before checkout.' }, 400);
  }
  if (body.publicLinkAcknowledged !== true) return json({ error: 'Please confirm that the invitation is viewable by anyone with its link.' }, 400);
  if (!isEmail(email)) return json({ error: 'Enter a valid email address.' }, 400);
  if (!isValidSlug(slug)) return json({ error: 'Choose a valid subdomain.' }, 400);
  if (!config) return json({ error: 'The invitation details are invalid.' }, 400);

  if (env.PROJECT_MODE === 'publishing' || env.CHECKOUT_MODE) {
    if (!session || session.email.toLowerCase() !== email) return json({ error: 'Verify your delivery email before checkout.' }, 401);
    if (!config.couple.groom || !config.couple.bride || !config.event.dateNum || !config.event.month || !config.event.year) {
      return json({ error: 'Enter both names and the event date before paying.' }, 400);
    }
    if (projectId && !await env.DB.prepare('SELECT 1 FROM projects WHERE id = ? AND client_id = ?').bind(projectId, session.id).first()) {
      return json({ error: 'Save this invitation to your account before paying.' }, 403);
    }
  }

  await deleteExpiredSlug(slug, env);
  if (await env.DB.prepare(`SELECT 1 FROM ${publicInvitations(env)} WHERE slug = ?`).bind(slug).first()) {
    return json({ error: 'That subdomain is already published.' }, 409);
  }

  const draftId = crypto.randomUUID();
  const uploadToken = randomToken();
  const uploadTokenHash = await sha256(uploadToken);
  const expiresAt = Math.floor(Date.now() / 1000) + DRAFT_TTL_SECONDS;
  const baseAmount = marketPrice(env, market);
  const coupon = couponCode === 'VOWCHECK27'
    ? await privateCheckPrice(env, session, couponCode, market, validityMonths, slug)
    : couponCode ? await env.DB.prepare(`SELECT c.*,
    (SELECT COUNT(*) FROM invitations i WHERE i.coupon_code = c.code) AS redemptions
    FROM influencer_coupons c WHERE c.code = ? AND c.active = 1`).bind(couponCode).first() : null;
  if (couponCode && !coupon) return json({ error: 'This coupon code is not valid.' }, 400);
  if (coupon?.coupon_type === 'partner' && String(coupon.influencer_email || '').toLowerCase() === email) {
    return json({ error: 'Partner codes can’t be used on your own purchase. Remove the code to continue.' }, 400);
  }
  if (coupon?.max_redemptions && Number(coupon.redemptions) >= Number(coupon.max_redemptions)) return json({ error: 'This coupon has reached its usage limit.' }, 409);
  const quote = invitationQuote(baseAmount, currency, validityMonths, Number(coupon?.discount_bps || 0));
  const originalAmount = quote.originalAmount;
  const discountPaise = quote.discountAmount;
  const amount = quote.amount;
  if (couponCode === 'VOWCHECK27' && amount !== 100) return json({error:'Price mismatch.'},409);
  const commissionPaise = coupon ? Math.round(amount * Number(coupon.commission_bps) / 10000) : 0;
  // A dismissed checkout or interrupted media upload must not strand a verified owner
  // behind their own 72-hour reservation. Only resume an identical order.
  if (session && (env.PROJECT_MODE === 'publishing' || env.CHECKOUT_MODE)) {
    const pending = await env.DB.prepare(`SELECT id, razorpay_order_id FROM drafts
      WHERE slug = ? AND status = 'pending' AND expires_at > unixepoch() AND client_id = ?
      AND email = ? AND config_json = ? AND currency = ? AND amount_paise = ? AND validity_months = ?
      AND coalesce(coupon_code, '') = ? AND terms_version = ? AND razorpay_order_id IS NOT NULL
      AND marketing_email_consent = ?`).bind(slug, session.id, email, JSON.stringify(config), currency,
        amount, validityMonths, couponCode || '', TERMS_VERSION, marketingEmailConsent ? 1 : 0).first();
    if (pending) {
      const renewed = await env.DB.prepare(`UPDATE drafts SET upload_token_hash = ?
        WHERE id = ? AND status = 'pending' RETURNING id`).bind(uploadTokenHash, pending.id).first();
      if (!renewed) return json({error:'Check your account for the published invitation.'}, 409);
      return json({draftId: pending.id, uploadToken, orderId: pending.razorpay_order_id, keyId: env.RAZORPAY_KEY_ID,
        amount, currency, provider, validityMonths, extensionAmount: quote.extensionAmount,
        couponCode: coupon?.code || null, discountPaise});
    }
  }
  const consentIpHash = await hashClientIp(request, env);
  try {
    await env.DB.prepare(`
      INSERT INTO drafts (
        id, slug, email, config_json, upload_token_hash, status, expires_at, client_id, project_id,
        amount_paise, currency, payment_provider, terms_version, terms_accepted_at, consent_ip_hash, public_link_acknowledged,
        marketing_email_consent, marketing_consent_at, coupon_code, original_amount_paise, discount_paise, commission_paise, validity_months
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, unixepoch(), ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `).bind(draftId, slug, email, JSON.stringify(config), uploadTokenHash, expiresAt, session?.id || null, projectId || null, amount, currency, provider, TERMS_VERSION, consentIpHash, marketingEmailConsent ? 1 : 0, marketingEmailConsent ? Math.floor(Date.now() / 1000) : null, coupon?.code || null, originalAmount, discountPaise, commissionPaise, validityMonths).run();
  } catch (error) {
    return json({ error: 'That subdomain is currently reserved. Try another.' }, 409);
  }

  const orderResponse = await fetch('https://api.razorpay.com/v1/orders', {
    signal: AbortSignal.timeout(15000), redirect: 'manual',
    method: 'POST',
    headers: {
      Authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ amount, currency, receipt: `invite_${draftId.slice(0, 24)}` })
  }).catch(() => null);
  if (!orderResponse?.ok) {
    await env.DB.prepare('DELETE FROM drafts WHERE id = ?').bind(draftId).run();
    console.error(JSON.stringify({ event: 'razorpay_order_failed', status: orderResponse?.status }));
    return json({ error: 'Secure checkout is temporarily unavailable.' }, 502);
  }
  const order = await orderResponse.json().catch(() => null);
  if (!order?.id || (order.amount != null && order.amount !== amount) || (order.currency && order.currency !== currency)) {
    await env.DB.prepare('DELETE FROM drafts WHERE id = ?').bind(draftId).run();
    return json({error:'The payment provider could not confirm this order.'},502);
  }
  await env.DB.prepare('UPDATE drafts SET razorpay_order_id = ? WHERE id = ?').bind(order.id, draftId).run();
  await saveAmplitudeCheckout(request, env, draftId, body.amplitude);
  return json({
    draftId,
    uploadToken,
    orderId: order.id,
    keyId: env.RAZORPAY_KEY_ID,
    amount,
    currency,
    provider: 'razorpay',
    validityMonths,
    extensionAmount: quote.extensionAmount,
    couponCode: coupon?.code || null,
    discountPaise
  });
}

async function uploadAudio(request, env) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  const contentType = (request.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (!request.body || contentLength > MAX_AUDIO_BYTES) {
    return json({ error: 'The processed 30-second audio file is too large.' }, 413);
  }
  if (!['audio/wav', 'audio/x-wav', 'audio/wave'].includes(contentType)) return json({ error: 'Audio must be processed by the invitation editor before upload.' }, 415);

  const draftId = request.url.match(/\/api\/drafts\/([^/]+)\/audio/)?.[1];
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  const draft = await env.DB.prepare(`
    SELECT id, upload_token_hash, status, expires_at FROM drafts WHERE id = ?
  `).bind(draftId).first();
  if (!draft || draft.status !== 'pending' || draft.expires_at <= Math.floor(Date.now() / 1000)) return json({ error: 'This checkout draft has expired.' }, 410);
  if (!(await safeEqual(await sha256(token), draft.upload_token_hash))) return json({ error: 'Upload is not authorised.' }, 401);

  const audioBytes = await readBodyBytes(request, MAX_AUDIO_BYTES);
  if (!audioBytes) return json({ error: 'The processed 30-second audio file is too large.' }, 413);
  if (audioBytes.byteLength < 44 || audioBytes.byteLength > MAX_AUDIO_BYTES || !isValidProcessedWav(audioBytes)) {
    return json({ error: 'The processed audio is invalid or longer than 30 seconds.' }, 422);
  }

  const audioKey = `drafts/${draft.id}.wav`;
  await env.MEDIA.put(audioKey, audioBytes, {
    httpMetadata: { contentType: 'audio/wav', cacheControl: 'private, max-age=0' }
  });
  await env.DB.prepare('UPDATE drafts SET audio_key = ? WHERE id = ?').bind(audioKey, draft.id).run();
  return json({ uploaded: true });
}

async function uploadShareImage(request, env) {
  const contentLength = Number(request.headers.get('content-length') || 0);
  const contentType = (request.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (!request.body || contentLength > MAX_SHARE_IMAGE_BYTES) return json({ error: 'The social preview image is too large.' }, 413);
  if (contentType !== 'image/png') return json({ error: 'The social preview must be a PNG image.' }, 415);

  const draftId = request.url.match(/\/api\/drafts\/([^/]+)\/share-image/)?.[1];
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  const draft = await env.DB.prepare(`
    SELECT id, upload_token_hash, status, expires_at FROM drafts WHERE id = ?
  `).bind(draftId).first();
  if (!draft || draft.status !== 'pending' || draft.expires_at <= Math.floor(Date.now() / 1000)) return json({ error: 'This checkout draft has expired.' }, 410);
  if (!(await safeEqual(await sha256(token), draft.upload_token_hash))) return json({ error: 'Upload is not authorised.' }, 401);

  const imageBytes = await readBodyBytes(request, MAX_SHARE_IMAGE_BYTES);
  if (!imageBytes) return json({ error: 'The social preview image is too large.' }, 413);
  if (!isValidSharePng(imageBytes)) return json({ error: 'The social preview image is invalid.' }, 422);
  const imageKey = `drafts/${draft.id}-share.png`;
  await env.MEDIA.put(imageKey, imageBytes, {
    httpMetadata: { contentType: 'image/png', cacheControl: 'public, max-age=31536000, immutable' }
  });
  await env.DB.prepare('UPDATE drafts SET og_image_key = ? WHERE id = ?').bind(imageKey, draft.id).run();
  return json({ uploaded: true });
}

function isValidSharePng(buffer) {
  if (buffer.byteLength < 33 || buffer.byteLength > MAX_SHARE_IMAGE_BYTES) return false;
  const view = new DataView(buffer);
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (!signature.every((byte, index) => view.getUint8(index) === byte)) return false;
  return view.getUint32(16, false) === 1200 && view.getUint32(20, false) === 630;
}

async function verifyPayment(request, env, ctx) {
  const body = await readJson(request, 4096);
  const orderId = String(body?.razorpay_order_id || '');
  const paymentId = String(body?.razorpay_payment_id || '');
  const signature = String(body?.razorpay_signature || '');
  if (!orderId || !paymentId || !signature) return json({ error: 'Payment details are incomplete.' }, 400);

  const draft = await env.DB.prepare('SELECT * FROM drafts WHERE razorpay_order_id = ?').bind(orderId).first();
  if (!draft) return json({ error: 'Payment order was not found.' }, 404);
  if (!env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_KEY_ID) return json({ error: 'Payment verification unavailable.' }, 503);
  const expected = await hmacHex(env.RAZORPAY_KEY_SECRET, `${draft.razorpay_order_id}|${paymentId}`);
  if (!(await safeEqual(expected, signature))) return json({ error: 'Payment verification failed.' }, 401);
  if (draft.status === 'paid') return publishedResponse(draft.slug, env);
  try {
    if (!await confirmCapture(env, draft, paymentId)) {
      return json({ error: 'Payment is awaiting confirmation. Retry verification without paying again.' }, 409);
    }
  } catch {
    return json({ error: 'We could not confirm payment yet. Retry verification without paying again.' }, 503);
  }
  ctx.waitUntil(verifyRazorpayAnalytics(env, draft, paymentId));

  return publishDraft(draft, paymentId, env, ctx);
}

async function handleRazorpayWebhook(request, env, ctx) {
  if (!env.RAZORPAY_WEBHOOK_SECRET) return json({ error: 'Webhook is not configured.' }, 503);
  const rawBody = await readBodyText(request, 128 * 1024);
  if (!rawBody) return json({ error: 'Invalid webhook.' }, 400);
  const signature = request.headers.get('x-razorpay-signature') || '';
  const expected = await hmacHex(env.RAZORPAY_WEBHOOK_SECRET, rawBody);
  if (!(await safeEqual(expected, signature))) return json({ error: 'Invalid webhook signature.' }, 401);

  const event = JSON.parse(rawBody);
  if (!['payment.captured', 'order.paid'].includes(event.event)) return json({ received: true });
  const payment = event.payload?.payment?.entity;
  const orderId = payment?.order_id || event.payload?.order?.entity?.id;
  const paymentId = payment?.id;
  if (!orderId || !paymentId) return json({ received: true });
  const draft = await env.DB.prepare('SELECT * FROM drafts WHERE razorpay_order_id = ?').bind(orderId).first();
  if (!draft || draft.status === 'paid') return json({ received: true });
  if (!matchesCapture(draft, payment)) return json({ error: 'Payment does not match the order.' }, 409);
  await queueAmplitudePurchase(env, draft, {status: payment.status, orderId,
    amount: payment.amount, currency: payment.currency, time: Date.now()});
  ctx.waitUntil(drainAmplitudeSales(env));
  const result = await publishDraft(draft, paymentId, env, ctx);
  if (!result.ok) return result;
  return json({ received: true });
}

async function publishDraft(draft, paymentId, env, ctx) {
  if (draft.status === 'paid') return publishedResponse(draft.slug, env);

  const config = JSON.parse(draft.config_json);
  if (config.media?.hasCustomAudio && !draft.audio_key) return json({ error: 'The music upload did not finish. Please retry.' }, 409);
  const publishedAt = Math.floor(Date.now() / 1000);
  const validityMonths = draft.validity_months === 12 ? 12 : 6;
  const includedUntil = calendarDeadline(publishedAt, validityMonths);
  const publication = await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO invitations (
        slug, email, config_json, audio_key, og_image_key, payment_id, published_at,
        client_id, project_id, razorpay_order_id, amount_paise, currency, payment_provider, paypal_order_id,
        terms_version, terms_accepted_at, consent_ip_hash, public_link_acknowledged,
        marketing_email_consent, marketing_consent_at, edit_until, hosted_until,
        coupon_code, original_amount_paise, discount_paise, commission_paise, validity_months
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(slug) DO NOTHING
    `).bind(
      draft.slug, draft.email, draft.config_json, draft.audio_key, draft.og_image_key || null,
      paymentId, publishedAt, draft.client_id || null, draft.project_id || null, draft.razorpay_order_id || null,
      draft.amount_paise ?? getPrice(env), draft.currency || 'INR', draft.payment_provider || 'razorpay', draft.paypal_order_id || null, draft.terms_version || TERMS_VERSION,
      draft.terms_accepted_at || Math.floor(Date.now() / 1000), draft.consent_ip_hash || null,
      draft.public_link_acknowledged ? 1 : 0,
      draft.marketing_email_consent ? 1 : 0, draft.marketing_consent_at || null,
      includedUntil,
      [TERMS_VERSION, '2026-09-05'].includes(draft.terms_version) ? includedUntil : null,
      draft.coupon_code || null, draft.original_amount_paise || getPrice(env), draft.discount_paise || 0, draft.commission_paise || 0, validityMonths
    ),
    env.DB.prepare(`INSERT OR IGNORE INTO client_receipts (payment_id)
      SELECT payment_id FROM invitations WHERE slug = ? AND payment_id = ?`).bind(draft.slug, paymentId),
    env.DB.prepare("UPDATE drafts SET status = 'paid', payment_id = ? WHERE id = ?").bind(paymentId, draft.id),
    ...(draft.project_id && draft.client_id ? [env.DB.prepare(`
      UPDATE projects SET status = 'published', slug = ?, config_json = ?, updated_at = unixepoch()
      WHERE id = ? AND client_id = ?
    `).bind(draft.slug, draft.config_json, draft.project_id, draft.client_id)] : [])
  ]);

  if (publication[0]?.meta?.changes === 0) return publishedResponse(draft.slug, env);
  if (env.EMAIL && env.EMAIL_FROM) ctx.waitUntil(deliverReceipt(env, paymentId, sendPublishedEmail));
  if (draft.coupon_code && env.EMAIL && env.EMAIL_FROM) {
    ctx.waitUntil(sendInfluencerSaleEmail(env, draft).catch((error) => {
      console.error(JSON.stringify({ event: 'influencer_sale_email_failed', couponCode: draft.coupon_code, message: error?.message }));
    }));
  }
  console.log(JSON.stringify({ event: 'invitation_published', slug: draft.slug, orderId: draft.paypal_order_id || draft.razorpay_order_id }));
  return publishedResponse(draft.slug, env);
}

async function getPublicInvitation(request, env) {
  const url = new URL(request.url);
  const slug = resolveSlug(url, env);
  if (!isValidSlug(slug)) return json({ error: 'Invitation not found.' }, 404);
  const invitation = await env.DB.prepare(`SELECT config_json, audio_key FROM ${publicInvitations(env)} WHERE slug = ? AND lifecycle_status = 'active'`).bind(slug).first();
  if (!invitation) return json({ error: 'Invitation not found.' }, 404);
  const config = JSON.parse(invitation.config_json);
  if (invitation.audio_key) {
    config.media = {
      ...config.media,
      audioUrl: `/media/${encodeURIComponent(slug)}/soundtrack?v=${encodeURIComponent(invitation.audio_key)}`
    };
  }
  return json({ config }, 200, { 'cache-control': 'no-store' });
}

// The editor and private invitations use the same HTML shell. Replace the
// public page metadata before adding invitation-specific link previews.
function invitationShell(html, title, description) {
  return html
    .replace(/<link rel="canonical"[^>]*>/gi, '')
    .replace(/<meta (?:property="og:[^"]+"|name="(?:robots|description|twitter:[^"]+)")[^>]*>/gi, '')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/gi, '')
    .replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(title)}</title>
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="description" content="${escapeAttribute(description)}">
  <meta property="og:title" content="${escapeAttribute(title)}">
  <meta property="og:description" content="${escapeAttribute(description)}">`);
}

async function serveInvitationHtml(request, env, slug) {
  const invitation = await env.DB.prepare(`SELECT config_json, audio_key, og_image_key FROM ${publicInvitations(env)} WHERE slug = ? AND lifecycle_status = 'active'`).bind(slug).first();
  if (!invitation) return new Response('This invitation is no longer available. Please contact the couple or Vowvel support.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

  const config = JSON.parse(invitation.config_json);
  if (invitation.audio_key) {
    config.media = {
      ...config.media,
      audioUrl: `/media/${encodeURIComponent(slug)}/soundtrack?v=${encodeURIComponent(invitation.audio_key)}`
    };
  }
  const groom = config.couple?.groom || 'The groom';
  const bride = config.couple?.bride || 'The bride';
  const couple = `${groom} & ${bride}`;
  const occasion = resolveOccasion(config);
  const eventDate = [config.event?.dayOfWeek, config.event?.dateNum, config.event?.month, config.event?.year].filter(Boolean).join(' ');
  const venue = config.event?.venueName || '';
  const title = `${couple} — ${occasion.label} invitation`;
  const descriptionParts = [`You're invited to celebrate the ${occasion.label.toLowerCase()} of ${couple}`];
  if (eventDate) descriptionParts.push(`on ${eventDate}`);
  if (venue) descriptionParts.push(`at ${venue}`);
  const description = `${descriptionParts.join(' ')}.`;
  const canonicalUrl = new URL(guestUrl(env, slug)).href;
  const requestedDoorId = String(config.doorStyleId || '');
  let doorId = BUILTIN_DOOR_IDS.includes(requestedDoorId) ? requestedDoorId : '1';
  let doorPosterPath = `/assets/doors/${doorId}.png`;
  let doorVideoPath = `/assets/doors/${doorId}.mp4`;
  if (!BUILTIN_DOOR_IDS.includes(requestedDoorId) && /^[a-z0-9][a-z0-9-]{0,30}$/.test(requestedDoorId)) {
    const customDoor = await env.DB.prepare('SELECT poster_key, video_key FROM admin_doors WHERE id = ?').bind(requestedDoorId).first();
    if (customDoor?.poster_key) {
      doorId = requestedDoorId;
      doorPosterPath = `/door-media/${customDoor.poster_key.replace(/^doors\//, '')}`;
      if (customDoor.video_key) doorVideoPath = `/door-media/${customDoor.video_key.replace(/^doors\//, '')}`;
    }
  }
  const imageUrl = invitation.og_image_key
    ? new URL(`/og/${encodeURIComponent(slug)}.png`, canonicalUrl).href
    : new URL(doorPosterPath, canonicalUrl).href;

  const assetUrl = new URL('/index.html', request.url);
  const assetResponse = await env.ASSETS.fetch(new Request(assetUrl));
  if (!assetResponse.ok) return assetResponse;
  let html = await assetResponse.text();
  // Published invitation titles contain couple names, so analytics is intentionally
  // limited to the DIY studio and legal pages and never loaded on customer links.
  html = html.replace(/<!-- Google tag \(gtag\.js\) -->[\s\S]*?<!-- End Google tag -->/i, '');
  html = html.replace(/<!-- Meta Pixel Code -->[\s\S]*?<!-- End Meta Pixel Code -->/i, '');
  html = html.replace(/<!-- Meta Pixel NoScript -->[\s\S]*?<!-- End Meta Pixel NoScript -->/i, '');
  html = html.replace(/<!-- Microsoft Clarity -->[\s\S]*?<!-- End Microsoft Clarity -->/i, '');
  const bootPayload = JSON.stringify({ config }).replace(/</g, '\\u003c');
  const posterAttribute = escapeAttribute(doorPosterPath);
  const videoAttribute = escapeAttribute(doorVideoPath);
  html = invitationShell(html, title, description)
    // index.html names no door (the studio picks one client-side), so set the
    // published door's media whether or not these attributes are present.
    .replace(/<link\s[^>]*\bid="preload(?:Poster|Video)"[^>]*>\s*/gi, '')
    .replace(/<!-- door-preload -->|(?=<\/head>)/i, () => `<link rel="preload" as="image" id="preloadPoster" href="${posterAttribute}" fetchpriority="high">\n  <link rel="preload" as="video" id="preloadVideo" href="${videoAttribute}" type="video/mp4">`)
    .replace(/<img\s+id="doorPoster"(?:\s+src="[^"]*")?/i, `<img id="doorPoster" src="${posterAttribute}"`)
    .replace(/<video\s+id="doorVideo"[^>]*>/i, (tag) => tag.replace(/\s+poster="[^"]*"/i, '').replace(/^<video\s+id="doorVideo"/i, `<video id="doorVideo" poster="${posterAttribute}"`))
    .replace(/<source\s+id="videoSource"(?:\s+src="[^"]*")?/i, `<source id="videoSource" src="${videoAttribute}"`)
    .replace(/<a href="[^"]*"(?=[^>]*class="attribution-link")/i, () => `<a href="https://${escapeAttribute(env.STUDIO_HOST || 'diy.' + env.PUBLIC_ROOT_DOMAIN)}/?utm_source=guest_footer&amp;ref=${encodeURIComponent(slug)}"`)
    .replace('</head>', () => `${socialMetaTags({ title, description, canonicalUrl, imageUrl, couple, occasionLabel: occasion.label })}<script>window.__INVITESTORY_INVITATION__=${bootPayload}</script></head>`)
    .replace(/<body(?:\s[^>]*)?>/i, '<body class="client-mode deliverable-mode">');

  const headers = new Headers(assetResponse.headers);
  // The asset's validators and byte count belong to the unpersonalized shell.
  for (const header of ['etag', 'last-modified', 'content-length', 'content-encoding']) headers.delete(header);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=60');
  return new Response(html, { status: 200, headers });
}

const PREVIEW_TTL_SECONDS = 7 * 24 * 60 * 60;

async function createPreviewLink(request, env) {
  if (!env.DB) return json({ error: 'Preview sharing is unavailable right now.' }, 503);
  if (env.PROJECT_MODE === 'publishing' && !(await enforceAbuseLimit(request, env, 'preview-link', 20, 3600))) {
    return json({ error: 'Too many previews. Please try again in an hour.' }, 429);
  }
  let input, image;
  const type = request.headers.get('content-type') || '';
  if (type.startsWith('multipart/form-data')) {
    const bytes = await readBodyBytes(request, MAX_CONFIG_BYTES + MAX_SHARE_IMAGE_BYTES + 16384);
    if (!bytes) return json({ error: 'Preview too large.' }, 413);
    try {
      const form = await new Response(bytes, { headers: { 'content-type': type } }).formData();
      const data = form.get('config');
      if (typeof data !== 'string' || new TextEncoder().encode(data).length > MAX_CONFIG_BYTES + 8192) throw new Error();
      input = JSON.parse(data);
      image = await form.get('image').arrayBuffer();
      if (!isValidSharePng(image)) throw new Error();
    } catch {
      return json({ error: 'Invalid invitation or social card.' }, 400);
    }
  } else {
    input = (await readJson(request, MAX_CONFIG_BYTES + 16384))?.config;
  }
  const config = await sanitiseConfig(input, env);
  if (!config) return json({ error: 'Could not read your invitation details.' }, 400);
  const tokenBytes = crypto.getRandomValues(new Uint8Array(15));
  const token = btoa(String.fromCharCode(...tokenBytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + PREVIEW_TTL_SECONDS;
  let key = null;
  if (image && env.MEDIA) {
    const path = `previews/${token}.png`;
    try {
      await env.MEDIA.put(path, image, { httpMetadata: { contentType: 'image/png' } });
      key = path;
    } catch { console.warn('Preview will use the cover image'); }
  }
  try {
    await env.DB.prepare('INSERT INTO preview_links (token, config_json, created_at, expires_at, og_image_key) VALUES (?, ?, ?, ?, ?)')
      .bind(token, JSON.stringify(config), now, expiresAt, key).run();
  } catch (error) {
    if (key) await env.MEDIA.delete(key).catch(() => {});
    throw error;
  }
  const origin = env.PROJECT_MODE === 'publishing' ? 'https://' + env.STUDIO_HOST : new URL(request.url).origin;
  return json({ token, url: `${origin}/preview/${token}`, expiresAt }, 201);
}

async function servePreviewHtml(request, env, token) {
  if (!env.DB) return new Response('Preview unavailable', { status: 503 });
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare('SELECT config_json, expires_at FROM preview_links WHERE token = ? AND expires_at >= ?').bind(token, now).first();
  if (!row) return new Response('This preview link has expired or does not exist.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const config = JSON.parse(row.config_json || '{}');
  const couple = [config.couple?.groom, config.couple?.bride].filter(Boolean).join(' & ') || 'Wedding';
  const title = `Preview: ${couple} — Vowvel`;
  const description = 'Unpublished invitation preview created with Vowvel.';
  const requestedDoorId = String(config.doorStyleId || '');
  const doorId = BUILTIN_DOOR_IDS.includes(requestedDoorId) ? requestedDoorId : '1';
  const doorPosterPath = `/assets/doors/${doorId}.png`;
  const doorVideoPath = `/assets/doors/${doorId}.mp4`;
  const assetResponse = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
  if (!assetResponse.ok) return assetResponse;
  let html = await assetResponse.text();
  html = html.replace(/<!-- Google tag \(gtag\.js\) -->[\s\S]*?<!-- End Google tag -->/i, '');
  html = html.replace(/<!-- Meta Pixel Code -->[\s\S]*?<!-- End Meta Pixel Code -->/i, '');
  html = html.replace(/<!-- Meta Pixel NoScript -->[\s\S]*?<!-- End Meta Pixel NoScript -->/i, '');
  html = html.replace(/<!-- Microsoft Clarity -->[\s\S]*?<!-- End Microsoft Clarity -->/i, '');
  const studioUrl = escapeAttribute(new URL('/?utm_source=preview_banner', request.url).toString());
  const bootPayload = JSON.stringify({ config, preview: true, previewToken: token }).replace(/</g, '\\u003c');
  const banner = `<aside class="preview-watermark-banner" role="note" aria-label="Unpublished preview"><span><strong>Unpublished preview</strong> · Not yet live</span><a href="${studioUrl}">Make yours →</a></aside>`;
  html = invitationShell(html, title, description)
    .replace(/(href|src)="\.\//g, '$1="/')
    .replace('</head>', () => `<script>window.__INVITESTORY_INVITATION__=${bootPayload}</script></head>`)
    .replace(/<img\s+id="doorPoster"(?:\s+src="[^"]*")?/i, `<img id="doorPoster" src="${escapeAttribute(doorPosterPath)}"`)
    .replace(/<source\s+id="videoSource"(?:\s+src="[^"]*")?/i, `<source id="videoSource" src="${escapeAttribute(doorVideoPath)}"`)
    .replace(/<body(?:\s[^>]*)?>/i, `<body class="client-mode deliverable-mode preview-mode">${banner}`);
  const headers = new Headers(assetResponse.headers);
  // The asset's validators and byte count belong to the unpersonalized shell.
  for (const header of ['etag', 'last-modified', 'content-length', 'content-encoding']) headers.delete(header);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'private, no-store');
  return new Response(html, { status: 200, headers });
}

function socialMetaTags({ title, description, canonicalUrl, imageUrl, couple, occasionLabel }) {
  const attr = escapeAttribute;
  return `
  <link rel="canonical" href="${attr(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Vowvel">
  <meta property="og:url" content="${attr(canonicalUrl)}">
  <meta property="og:image" content="${attr(imageUrl)}">
  <meta property="og:image:secure_url" content="${attr(imageUrl)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${attr(occasionLabel)} invitation for ${attr(couple)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${attr(title)}">
  <meta name="twitter:description" content="${attr(description)}">
  <meta name="twitter:image" content="${attr(imageUrl)}">
  `;
}

async function serveShareImage(request, env) {
  const url = new URL(request.url);
  const slug = normaliseSlug(decodeURIComponent(url.pathname.slice('/og/'.length).replace(/\.png$/i, '')));
  if (!isValidSlug(slug)) return new Response('Not found', { status: 404 });
  const invitation = await env.DB.prepare(`SELECT og_image_key FROM ${publicInvitations(env)} WHERE slug = ? AND lifecycle_status = 'active'`).bind(slug).first();
  if (!invitation?.og_image_key) return new Response('Not found', { status: 404 });
  const object = await env.MEDIA.get(invitation.og_image_key);
  if (!object?.body) return new Response('Not found', { status: 404 });
  return new Response(object.body, {
    headers: {
      'content-type': 'image/png',
      'content-length': String(object.size),
      'cache-control': 'public, max-age=60',
      etag: object.httpEtag,
      'x-content-type-options': 'nosniff'
    }
  });
}

async function serveAudio(request, env) {
  const url = new URL(request.url);
  const mediaPath = decodeURIComponent(url.pathname.slice('/media/'.length));
  const slug = normaliseSlug(mediaPath.split('/')[0].replace(/\.(mp3|wav)$/i, ''));
  if (!isValidSlug(slug)) return new Response('Not found', { status: 404 });
  const invitation = await env.DB.prepare(`SELECT audio_key FROM ${publicInvitations(env)} WHERE slug = ? AND lifecycle_status = 'active'`).bind(slug).first();
  if (!invitation?.audio_key) return new Response('Not found', { status: 404 });
  const requestedRange = request.headers.get('range');
  const object = await env.MEDIA.get(invitation.audio_key, requestedRange ? { range: request.headers } : undefined);
  if (!object?.body) return new Response('Not found', { status: 404 });
  const range = object.range;
  const isPartial = Boolean(requestedRange && range && Number.isFinite(range.offset) && Number.isFinite(range.length));
  const responseLength = isPartial ? range.length : object.size;
  const headers = new Headers({
    'content-type': object.httpMetadata?.contentType || (invitation.audio_key.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg'),
    'content-length': String(responseLength),
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=31536000, immutable',
    etag: object.httpEtag,
    'x-content-type-options': 'nosniff'
  });
  if (isPartial) headers.set('content-range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  return new Response(request.method === 'HEAD' ? null : object.body, { status: isPartial ? 206 : 200, headers });
}

/* ================= Influencer partner portal ================= */

const PARTNER_COOKIE = '__Host-invitestory_partner';

function normaliseInstagramId(value) {
  return String(value || '').trim().replace(/^@+/, '').toLowerCase().slice(0, 30);
}

function normaliseUpiId(value) {
  return String(value || '').trim().toLowerCase().slice(0, 100);
}

function isValidInstagramId(value) {
  return !value || /^[a-z0-9._]{1,30}$/.test(value);
}

function isValidUpiId(value) {
  return !value || /^[a-z0-9._-]{2,64}@[a-z0-9.-]{2,32}$/.test(value);
}

function partnerCookie(token, maxAge = SESSION_TTL_SECONDS) {
  return `${PARTNER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function resolveInfluencerSession(request, env) {
  const token = readCookie(request, PARTNER_COOKIE);
  if (!token) return null;
  return env.DB.prepare(`SELECT a.email, a.coupon_code, a.code_chosen FROM influencer_sessions s
    JOIN influencer_accounts a ON a.email = s.email
    WHERE s.token_hash = ? AND s.expires_at > unixepoch()`).bind(await sha256(token)).first();
}

const PARTNER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GENERATED_PARTNER_CODE_LENGTH = 5;
// Words that could pass for official Vowvel offers are not available as partner codes.
const RESERVED_PARTNER_CODES = new Set(['ADMIN', 'INVITESTORY', 'INVITE', 'STORY', 'FREE', 'TEST', 'OFFER', 'PROMO', 'DISCOUNT', 'COUPON', 'SALE', 'OFFICIAL', 'SUPPORT']);

// A partner-chosen code: 4-12 letters or numbers, stored in capitals. Returns '' when the format is wrong.
function normalisePartnerCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z0-9]{4,12}$/.test(code) ? code : '';
}

function randomPartnerChars(length) {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => PARTNER_CODE_ALPHABET[byte % PARTNER_CODE_ALPHABET.length]).join('');
}

// A code is taken when any coupon (partner, promotion or archived) uses it, or another person's
// unexpired sign-up is holding it while they verify their email.
async function partnerCodeTaken(env, code, email = '') {
  if (RESERVED_PARTNER_CODES.has(code)) return true;
  const coupon = await env.DB.prepare('SELECT 1 FROM influencer_coupons WHERE code = ? COLLATE NOCASE').bind(code).first();
  if (coupon) return true;
  const pending = await env.DB.prepare(`SELECT 1 FROM influencer_registrations
    WHERE coupon_code = ? COLLATE NOCASE AND email != ? AND expires_at > unixepoch() LIMIT 1`).bind(code, email).first();
  return Boolean(pending);
}

// System codes are at most five characters: up to three letters from the partner's name, then random characters.
async function uniqueInfluencerCode(env, name, instagramId, email = '') {
  const letters = String(instagramId || name || '').toUpperCase().replace(/[^A-Z]/g, '').replace(/[IO]/g, '').slice(0, 3);
  for (let attempt = 0; attempt < 12; attempt++) {
    const prefix = attempt < 6 ? letters : '';
    const candidate = `${prefix}${randomPartnerChars(GENERATED_PARTNER_CODE_LENGTH - prefix.length)}`;
    if (!(await partnerCodeTaken(env, candidate, email))) return candidate;
  }
  throw new Error('Could not create a unique partner code.');
}

// Picks the partner's requested code, or generates one when they left it blank.
async function choosePartnerCode(env, requested, { name, instagramId, email }) {
  if (!String(requested || '').trim()) return { code: await uniqueInfluencerCode(env, name, instagramId, email) };
  const code = normalisePartnerCode(requested);
  if (!code) return { error: 'Coupon codes use 4 to 12 letters or numbers, with no spaces or symbols.', status: 400 };
  if (await partnerCodeTaken(env, code, email)) return { error: `${code} is already taken. Try another code.`, status: 409 };
  return { code };
}

async function checkPartnerCode(request, env, url) {
  if (!(await enforceAbuseLimit(request, env, 'partner-code-check', 120, 60 * 60))) return json({ error: 'Too many checks. Try again later.' }, 429);
  const raw = url.searchParams.get('code') || '';
  const code = normalisePartnerCode(raw);
  if (!code) return json({ available: false, code: raw.trim().toUpperCase().slice(0, 12), error: 'Use 4 to 12 letters or numbers.' }, 200, { 'cache-control': 'no-store' });
  const taken = await partnerCodeTaken(env, code);
  return json({ available: !taken, code, error: taken ? `${code} is already taken.` : '' }, 200, { 'cache-control': 'no-store' });
}

function isUniqueViolation(error) {
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(String(error?.message || error));
}

function parsePartnerRegistration(body, email) {
  const name = String(body?.name || '').trim().slice(0, 100);
  const instagramId = normaliseInstagramId(body?.instagramId);
  const upiId = normaliseUpiId(body?.upiId);
  if (!name || !isEmail(email)) return { error: 'Your name and a valid email are required.' };
  if (!isValidInstagramId(instagramId)) return { error: 'Enter a valid Instagram username.' };
  if (!isValidUpiId(upiId)) return { error: 'Enter a valid UPI ID, such as name@bank.' };
  if (body?.acceptedTerms !== true) return { error: 'Accept the partner terms to continue.' };
  return { name, instagramId, upiId };
}

async function partnerEmailTaken(env, email) {
  const existingAccount = await env.DB.prepare('SELECT 1 FROM influencer_accounts WHERE email = ?').bind(email).first();
  const existingCoupon = await env.DB.prepare("SELECT 1 FROM influencer_coupons WHERE influencer_email = ? AND coupon_type = 'partner' LIMIT 1").bind(email).first();
  return Boolean(existingAccount || existingCoupon);
}

// Creates the partner coupon and account and opens a session. Returns the session token.
async function createPartnerAccount(env, { email, name, instagramId, upiId, couponCode }) {
  const sessionToken = randomToken();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO influencer_coupons
      (code, influencer_name, influencer_email, discount_bps, commission_bps, active, upi_id, instagram_id)
      VALUES (?, ?, ?, 2500, 2500, 1, ?, ?)`)
      .bind(couponCode, name, email, upiId, instagramId),
    env.DB.prepare(`INSERT INTO influencer_accounts (email, coupon_code, terms_version, terms_accepted_at, last_login_at, code_chosen)
      VALUES (?, ?, ?, unixepoch(), unixepoch(), 0)`).bind(email, couponCode, PARTNER_TERMS_VERSION),
    env.DB.prepare('INSERT INTO influencer_sessions (token_hash, email, expires_at) VALUES (?, ?, unixepoch() + ?)')
      .bind(await sha256(sessionToken), email, SESSION_TTL_SECONDS),
    env.DB.prepare('DELETE FROM influencer_registrations WHERE email = ?').bind(email)
  ]);
  return sessionToken;
}

// Finds the partner account for an email, linking a legacy admin-created coupon when there is exactly one.
async function findPartnerAccount(env, email) {
  const account = await env.DB.prepare('SELECT email, coupon_code FROM influencer_accounts WHERE email = ?').bind(email).first();
  if (account) return account;
  const coupons = await env.DB.prepare("SELECT code FROM influencer_coupons WHERE influencer_email = ? AND coupon_type = 'partner' ORDER BY created_at LIMIT 2").bind(email).all();
  if (coupons.results.length !== 1) return null;
  await env.DB.prepare('INSERT OR IGNORE INTO influencer_accounts (email, coupon_code) VALUES (?, ?)').bind(email, coupons.results[0].code).run();
  return { email, coupon_code: coupons.results[0].code };
}

async function startPartnerSession(env, email, extraStatements = []) {
  const token = randomToken();
  await env.DB.batch([
    ...extraStatements,
    env.DB.prepare('UPDATE influencer_accounts SET last_login_at = unixepoch() WHERE email = ?').bind(email),
    env.DB.prepare('INSERT INTO influencer_sessions (token_hash, email, expires_at) VALUES (?, ?, unixepoch() + ?)').bind(await sha256(token), email, SESSION_TTL_SECONDS)
  ]);
  return token;
}

async function sendPartnerOtp(env, email, code, purpose) {
  await env.EMAIL.send({
    to: email,
    from: { email: env.EMAIL_FROM, name: 'Vowvel' },
    subject: `${code} is your Vowvel partner code`,
    text: `Your Vowvel partner ${purpose} code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:32px;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1.5px;text-transform:uppercase">Vowvel partners</p><h1 style="font-family:Georgia,serif;font-weight:500">Your secure code</h1><p>Use this code to ${escapeHtml(purpose)} your partner account.</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:28px 0">${code}</p><p style="font-size:13px;color:#6c665d">It expires in 10 minutes and works once.</p></div>`
  });
}

async function registerInfluencer(request, env) {
  if (!env.AUTH_PEPPER || !env.EMAIL || !env.EMAIL_FROM) return json({ error: 'Partner registration is temporarily unavailable.' }, 503);
  if (!(await enforceAbuseLimit(request, env, 'partner-register', 8, 60 * 60))) return json({ error: 'Too many registration attempts. Try again later.' }, 429);
  const body = await readJson(request, 8192);
  const email = String(body?.email || '').trim().toLowerCase();
  const fields = parsePartnerRegistration(body, email);
  if (fields.error) return json({ error: fields.error }, 400);
  const { name, instagramId, upiId } = fields;
  if (await partnerEmailTaken(env, email)) return json({ error: 'A partner account already uses this email. Sign in instead.' }, 409);
  const recent = await env.DB.prepare('SELECT created_at FROM influencer_registrations WHERE email = ? AND created_at > unixepoch() - 3600 ORDER BY created_at DESC LIMIT 6').bind(email).all();
  const now = Math.floor(Date.now() / 1000);
  if (recent.results[0]?.created_at > now - 60) return json({ error: 'Please wait one minute before requesting another code.' }, 429);
  if (recent.results.length >= 5) return json({ error: 'Too many codes requested. Try again in an hour.' }, 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const id = crypto.randomUUID();
  // A short placeholder code; the partner picks their own code in the dashboard.
  const couponCode = await uniqueInfluencerCode(env, name, instagramId, email);
  await env.DB.prepare(`INSERT INTO influencer_registrations
    (id, email, influencer_name, instagram_id, upi_id, coupon_code, code_hash, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, unixepoch() + ?)`)
    .bind(id, email, name, instagramId, upiId, couponCode, await sha256(`${env.AUTH_PEPPER}:partner-register:${email}:${code}`), OTP_TTL_SECONDS).run();
  try {
    await sendPartnerOtp(env, email, code, 'activate');
  } catch (error) {
    await env.DB.prepare('DELETE FROM influencer_registrations WHERE id = ?').bind(id).run();
    console.error(JSON.stringify({ event: 'partner_registration_email_failed', message: error?.message }));
    return json({ error: 'The verification email could not be sent. Try again shortly.' }, 503);
  }
  return json({ sent: true, email: maskEmail(email), expiresIn: OTP_TTL_SECONDS });
}

async function verifyInfluencerRegistration(request, env) {
  if (!env.AUTH_PEPPER) return json({ error: 'Partner registration is temporarily unavailable.' }, 503);
  const body = await readJson(request, 2048);
  const email = String(body?.email || '').trim().toLowerCase();
  const code = String(body?.code || '').trim();
  if (!isEmail(email) || !/^\d{6}$/.test(code)) return json({ error: 'Enter the 6-digit code from your email.' }, 400);
  const record = await env.DB.prepare(`SELECT * FROM influencer_registrations
    WHERE email = ? ORDER BY created_at DESC LIMIT 1`).bind(email).first();
  if (!record || record.expires_at <= Math.floor(Date.now() / 1000) || record.attempts >= 5) return json({ error: 'That code has expired. Register again.' }, 401);
  const suppliedHash = await sha256(`${env.AUTH_PEPPER}:partner-register:${email}:${code}`);
  if (!(await safeEqual(suppliedHash, record.code_hash))) {
    await env.DB.prepare('UPDATE influencer_registrations SET attempts = attempts + 1 WHERE id = ?').bind(record.id).run();
    return json({ error: 'That code is not correct.' }, 401);
  }
  let sessionToken;
  try {
    sessionToken = await createPartnerAccount(env, {
      email, name: record.influencer_name, instagramId: record.instagram_id, upiId: record.upi_id, couponCode: record.coupon_code
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return json({ error: 'Something clashed while creating your account. Please sign up again.' }, 409);
  }
  return json({ signedIn: true, couponCode: record.coupon_code }, 201, { 'set-cookie': partnerCookie(sessionToken) });
}

async function requestInfluencerLoginCode(request, env) {
  if (!env.AUTH_PEPPER || !env.EMAIL || !env.EMAIL_FROM) return json({ error: 'Partner sign-in is temporarily unavailable.' }, 503);
  if (!(await enforceAbuseLimit(request, env, 'partner-otp', 10, 60 * 60))) return json({ error: 'Too many sign-in attempts. Try again later.' }, 429);
  const body = await readJson(request, 2048);
  const email = String(body?.email || '').trim().toLowerCase();
  if (!isEmail(email)) return json({ error: 'Enter a valid email address.' }, 400);
  if (!(await findPartnerAccount(env, email))) return json({ error: 'No partner account was found for this email.' }, 404);
  const recent = await env.DB.prepare('SELECT created_at FROM influencer_login_codes WHERE email = ? AND created_at > unixepoch() - 3600 ORDER BY created_at DESC LIMIT 6').bind(email).all();
  const now = Math.floor(Date.now() / 1000);
  if (recent.results[0]?.created_at > now - 60) return json({ error: 'Please wait one minute before requesting another code.' }, 429);
  if (recent.results.length >= 5) return json({ error: 'Too many codes requested. Try again in an hour.' }, 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO influencer_login_codes (id, email, code_hash, expires_at) VALUES (?, ?, ?, unixepoch() + ?)')
    .bind(id, email, await sha256(`${env.AUTH_PEPPER}:partner-login:${email}:${code}`), OTP_TTL_SECONDS).run();
  try { await sendPartnerOtp(env, email, code, 'sign in to'); }
  catch (error) {
    await env.DB.prepare('DELETE FROM influencer_login_codes WHERE id = ?').bind(id).run();
    console.error(JSON.stringify({ event: 'partner_login_email_failed', message: error?.message }));
    return json({ error: 'The sign-in email could not be sent. Try again shortly.' }, 503);
  }
  return json({ sent: true, expiresIn: OTP_TTL_SECONDS });
}

async function verifyInfluencerLoginCode(request, env) {
  if (!env.AUTH_PEPPER) return json({ error: 'Partner sign-in is temporarily unavailable.' }, 503);
  const body = await readJson(request, 2048);
  const email = String(body?.email || '').trim().toLowerCase();
  const code = String(body?.code || '').trim();
  if (!isEmail(email) || !/^\d{6}$/.test(code)) return json({ error: 'Enter the 6-digit code from your email.' }, 400);
  const record = await env.DB.prepare(`SELECT id, code_hash, attempts, expires_at FROM influencer_login_codes
    WHERE email = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`).bind(email).first();
  if (!record || record.expires_at <= Math.floor(Date.now() / 1000) || record.attempts >= 5) return json({ error: 'That code has expired. Request a new one.' }, 401);
  if (!(await safeEqual(await sha256(`${env.AUTH_PEPPER}:partner-login:${email}:${code}`), record.code_hash))) {
    await env.DB.prepare('UPDATE influencer_login_codes SET attempts = attempts + 1 WHERE id = ?').bind(record.id).run();
    return json({ error: 'That code is not correct.' }, 401);
  }
  const token = await startPartnerSession(env, email, [
    env.DB.prepare('UPDATE influencer_login_codes SET consumed_at = unixepoch() WHERE id = ?').bind(record.id)
  ]);
  return json({ signedIn: true }, 200, { 'set-cookie': partnerCookie(token) });
}

/* --- Sign in with Google (customers, partners, admin) --- */

function googleSignInConfig(env) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  return json({ clientId: clientId || null }, 200, { 'cache-control': 'public, max-age=300' });
}

// Verifies the posted Google credential. Returns { identity, body } or { response } on failure.
async function readGoogleCredential(request, env, scope, maxBytes = 8192) {
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  if (!clientId) return { response: json({ error: 'Google sign-in is not available yet. Use your email instead.' }, 503) };
  if (!(await enforceAbuseLimit(request, env, scope, 30, 60 * 60))) return { response: json({ error: 'Too many sign-in attempts. Try again later.' }, 429) };
  const body = await readJson(request, maxBytes);
  const credential = typeof body?.credential === 'string' ? body.credential : '';
  if (!credential) return { response: json({ error: 'Google sign-in did not complete. Please try again.' }, 400) };
  let identity;
  try {
    identity = await verifyGoogleIdToken(credential, clientId);
  } catch (error) {
    console.error(JSON.stringify({ event: 'google_keys_unavailable', message: error?.message }));
    return { response: json({ error: 'Google sign-in is temporarily unavailable. Use your email instead.' }, 503) };
  }
  if (!identity || !isEmail(identity.email)) return { response: json({ error: 'Google could not confirm this account. Please try again or use your email.' }, 401) };
  return { identity, body };
}

async function customerGoogleSignIn(request, env) {
  const { identity, response } = await readGoogleCredential(request, env, 'google-customer');
  if (response) return response;
  const { client, token } = await startClientSession(env, identity.email);
  return json({ client: { email: client.email } }, 200, { 'set-cookie': sessionCookie(token) });
}

// Signs a partner in with Google, creating the account in the same step for new partners
// who accepted the partner terms shown next to the button.
async function partnerGoogleSignIn(request, env) {
  const { identity, body, response } = await readGoogleCredential(request, env, 'google-partner');
  if (response) return response;
  if (await findPartnerAccount(env, identity.email)) {
    const token = await startPartnerSession(env, identity.email);
    return json({ signedIn: true }, 200, { 'set-cookie': partnerCookie(token) });
  }
  if (body?.acceptedTerms !== true) {
    return json({ error: 'No partner account uses this Google email yet. Accept the partner terms to create one.', needsTerms: true }, 404);
  }
  const name = (identity.name || identity.email.split('@')[0]).slice(0, 100);
  const couponCode = await uniqueInfluencerCode(env, name, '', identity.email);
  let token;
  try {
    token = await createPartnerAccount(env, { email: identity.email, name, instagramId: '', upiId: '', couponCode });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return json({ error: 'Something clashed while creating your account. Please try again.' }, 409);
  }
  return json({ signedIn: true, created: true }, 201, { 'set-cookie': partnerCookie(token) });
}

// One-time choice of the partner's own coupon code, made in the dashboard.
async function choosePartnerCouponCode(request, env) {
  const account = await resolveInfluencerSession(request, env);
  if (!account) return json({ error: 'Partner sign-in required.' }, 401);
  if (!(await enforceAbuseLimit(request, env, 'partner-code-choose', 30, 60 * 60))) return json({ error: 'Too many attempts. Try again later.' }, 429);
  const state = await env.DB.prepare('SELECT code_chosen FROM influencer_accounts WHERE email = ?').bind(account.email).first();
  if (Number(state?.code_chosen ?? 1) === 1) return json({ error: 'Your coupon code is already set and cannot be changed.' }, 409);
  const oldCode = account.coupon_code;
  const used = await env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM invitations WHERE coupon_code = ?) + (SELECT COUNT(*) FROM drafts WHERE coupon_code = ?) AS uses`).bind(oldCode, oldCode).first();
  if (Number(used?.uses || 0) > 0) return json({ error: 'Your current code has already been used at checkout, so it is kept.' }, 409);
  const body = await readJson(request, 1024);
  if (!String(body?.couponCode || '').trim()) return json({ error: 'Enter the coupon code you want.' }, 400);
  if (normalisePartnerCode(body.couponCode) === oldCode) {
    // Keeping the suggested code.
    await env.DB.prepare('UPDATE influencer_accounts SET code_chosen = 1 WHERE email = ?').bind(account.email).run();
    return json({ saved: true, couponCode: oldCode });
  }
  const chosen = await choosePartnerCode(env, body.couponCode, { email: account.email });
  if (chosen.error) return json({ error: chosen.error }, chosen.status);
  const code = chosen.code;
  try {
    await env.DB.batch([
      env.DB.prepare('UPDATE influencer_coupons SET code = ?, updated_at = unixepoch() WHERE code = ?').bind(code, oldCode),
      env.DB.prepare('UPDATE influencer_accounts SET coupon_code = ?, code_chosen = 1 WHERE email = ? AND code_chosen = 0').bind(code, account.email)
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return json({ error: `${code} was just taken by someone else. Try another code.` }, 409);
  }
  return json({ saved: true, couponCode: code });
}

async function adminGoogleSignIn(request, env) {
  const adminEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!isEmail(adminEmail)) return json({ error: 'Admin sign-in is not configured yet.' }, 503);
  const { identity, response } = await readGoogleCredential(request, env, 'google-admin');
  if (response) return response;
  if (!(await safeEqual(identity.email, adminEmail))) {
    console.warn(JSON.stringify({ event: 'admin_google_denied' }));
    return json({ error: 'This Google account is not an Vowvel administrator.' }, 403);
  }
  const token = await startAdminSession(env);
  return json({ signedIn: true }, 200, { 'set-cookie': adminCookie(token) });
}

async function influencerLogout(request, env) {
  const token = readCookie(request, PARTNER_COOKIE);
  if (token) await env.DB.prepare('DELETE FROM influencer_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ loggedOut: true }, 200, { 'set-cookie': partnerCookie('', 0) });
}

async function influencerDashboard(request, env) {
  const currency = reportCurrency(request);
  const account = await resolveInfluencerSession(request, env);
  if (!account) return json({ error: 'Partner sign-in required.' }, 401);
  const [coupon, stats, sales, payouts, reports] = await env.DB.batch([
    env.DB.prepare('SELECT code, influencer_name, influencer_email, instagram_id, upi_id, discount_bps, commission_bps, active FROM influencer_coupons WHERE code = ?').bind(account.coupon_code),
    env.DB.prepare(`SELECT COUNT(*) AS sales, COALESCE(SUM(amount_paise),0) AS revenue_paise,
      COALESCE(SUM(commission_paise),0) AS commission_paise,
      SUM(CASE WHEN refund_status IN ('approved','processed') THEN 1 ELSE 0 END) AS refunds,
      COALESCE(SUM(CASE WHEN refund_status IN ('approved','processed') THEN commission_paise ELSE 0 END),0) AS reversed_paise
      FROM invitations WHERE coupon_code = ? AND COALESCE(currency, 'INR') = '${currency}'`).bind(account.coupon_code),
    env.DB.prepare(`SELECT COALESCE(paypal_order_id, razorpay_order_id) AS razorpay_order_id, amount_paise, commission_paise, published_at, refund_status
      FROM invitations WHERE coupon_code = ? AND COALESCE(currency, 'INR') = '${currency}' ORDER BY published_at DESC LIMIT 100`).bind(account.coupon_code),
    env.DB.prepare('SELECT period, amount_paise, status, reference, paid_at FROM influencer_payouts WHERE coupon_code = ? AND currency = ? ORDER BY period DESC LIMIT 24').bind(account.coupon_code, currency),
    env.DB.prepare('SELECT period, sent_at FROM influencer_monthly_reports WHERE coupon_code = ? AND sent_at > 0 ORDER BY period DESC LIMIT 24').bind(account.coupon_code)
  ]);
  const couponRow = coupon.results?.[0];
  if (!couponRow) return json({ error: 'Partner coupon not found.' }, 404);
  const stat = stats.results?.[0] || {};
  const grossCommission = Number(stat.commission_paise || 0);
  const reversed = Number(stat.reversed_paise || 0);
  const paid = payouts.results.filter((row) => row.status === 'paid').reduce((sum, row) => sum + Number(row.amount_paise || 0), 0);
  return json({
    partner: { ...couponRow, code_chosen: Number(account.code_chosen ?? 1) === 1 },
    stats: { sales: Number(stat.sales || 0), refunds: Number(stat.refunds || 0), revenuePaise: Number(stat.revenue_paise || 0), commissionPaise: grossCommission, reversedPaise: reversed, netCommissionPaise: Math.max(0, grossCommission - reversed), outstandingPaise: Math.max(0, grossCommission - reversed - paid) },
    sales: sales.results.map((row) => ({ reference: String(row.razorpay_order_id || '').slice(-12), amountPaise: Number(row.amount_paise || 0), commissionPaise: Number(row.commission_paise || 0), publishedAt: Number(row.published_at), refundStatus: row.refund_status || 'none' })),
    payouts: payouts.results,
    reports: reports.results,
    disputes: await partnerDisputesFor(env, account.email)
  }, 200, { 'cache-control': 'private, no-store' });
}

async function updateInfluencerProfile(request, env) {
  const account = await resolveInfluencerSession(request, env);
  if (!account) return json({ error: 'Partner sign-in required.' }, 401);
  const body = await readJson(request, 4096);
  const instagramId = normaliseInstagramId(body?.instagramId);
  const upiId = normaliseUpiId(body?.upiId);
  if (!isValidInstagramId(instagramId)) return json({ error: 'Enter a valid Instagram username.' }, 400);
  if (!isValidUpiId(upiId)) return json({ error: 'Enter a valid UPI ID, such as name@bank.' }, 400);
  await env.DB.prepare('UPDATE influencer_coupons SET instagram_id = ?, upi_id = ?, updated_at = unixepoch() WHERE code = ?').bind(instagramId, upiId, account.coupon_code).run();
  return json({ saved: true });
}

/* ================= Admin panel ================= */

const ADMIN_COOKIE = '__Host-invitestory_admin';

async function resolveAdminSession(request, env) {
  const token = readCookie(request, ADMIN_COOKIE);
  if (!token) return null;
  const session = await env.DB.prepare(
    'SELECT token_hash FROM admin_sessions WHERE token_hash = ? AND expires_at > unixepoch()'
  ).bind(await sha256(token)).first();
  return session ? { tokenHash: session.token_hash } : null;
}

async function requireAdmin(request, env) {
  const admin = await resolveAdminSession(request, env);
  return admin || null;
}

function adminCookie(token, maxAge = ADMIN_SESSION_TTL_SECONDS) {
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function requestAdminLoginCode(request, env) {
  const email = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!isEmail(email) || !env.AUTH_PEPPER || !env.EMAIL || !env.EMAIL_FROM) {
    return json({ error: 'Admin email sign-in is not configured yet.' }, 503);
  }
  if (!(await enforceAbuseLimit(request, env, 'admin-otp', 5, 60 * 60))) return json({ error: 'Too many sign-in requests. Try again later.' }, 429);
  const body = await readJson(request, 2048);
  const suppliedEmail = String(body?.email || '').trim().toLowerCase();
  const accepted = () => json({ sent: true, expiresIn: OTP_TTL_SECONDS });
  // Never disclose the configured address or whether an address is an administrator.
  if (!isEmail(suppliedEmail) || !(await safeEqual(suppliedEmail, email))) return accepted();


  const recent = await env.DB.prepare(`
    SELECT created_at FROM admin_login_codes
    WHERE email = ? AND created_at > unixepoch() - 3600
    ORDER BY created_at DESC LIMIT 6
  `).bind(email).all();
  const now = Math.floor(Date.now() / 1000);
  if (recent.results[0]?.created_at > now - 60) {
    return json({ error: 'Please wait one minute before requesting another code.' }, 429);
  }
  if (recent.results.length >= 5) {
    return json({ error: 'Too many codes requested. Try again in an hour.' }, 429);
  }

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const codeHash = await sha256(`${env.AUTH_PEPPER}:admin:${email}:${code}`);
  const id = crypto.randomUUID();
  await env.DB.prepare(`
    INSERT INTO admin_login_codes (id, email, code_hash, expires_at)
    VALUES (?, ?, ?, unixepoch() + ?)
  `).bind(id, email, codeHash, OTP_TTL_SECONDS).run();

  try {
    await env.EMAIL.send({
      to: email,
      from: { email: env.EMAIL_FROM, name: 'Vowvel' },
      subject: `${code} is your Vowvel admin code`,
      text: `Your Vowvel admin sign-in code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.`,
      html: adminOtpEmailHtml(code)
    });
  } catch (error) {
    await env.DB.prepare('DELETE FROM admin_login_codes WHERE id = ?').bind(id).run();
    console.error(JSON.stringify({ event: 'admin_otp_email_failed', message: error?.message }));
    return json({ error: 'The admin sign-in email could not be sent. Please try again shortly.' }, 503);
  }

  return accepted();
}

async function verifyAdminLoginCode(request, env) {
  const email = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!isEmail(email) || !env.AUTH_PEPPER) return json({ error: 'Admin email sign-in is not configured yet.' }, 503);
  const body = await readJson(request, 2048);
  const suppliedEmail = String(body?.email || '').trim().toLowerCase();
  if (!(await enforceAbuseLimit(request, env, 'admin-verify', 20, 60 * 60))) return json({ error: 'Too many sign-in attempts. Try again later.' }, 429);
  if (!isEmail(suppliedEmail) || !(await safeEqual(suppliedEmail, email))) return json({ error: 'Unable to verify these sign-in details.' }, 401);
  const code = String(body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) return json({ error: 'Enter the 6-digit code from your email.' }, 400);

  const record = await env.DB.prepare(`
    SELECT id, code_hash, attempts, expires_at FROM admin_login_codes
    WHERE email = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1
  `).bind(email).first();
  const now = Math.floor(Date.now() / 1000);
  if (!record || record.expires_at <= now || record.attempts >= 5) {
    return json({ error: 'That code has expired. Request a new one.' }, 401);
  }

  const suppliedHash = await sha256(`${env.AUTH_PEPPER}:admin:${email}:${code}`);
  if (!(await safeEqual(suppliedHash, record.code_hash))) {
    await env.DB.prepare('UPDATE admin_login_codes SET attempts = attempts + 1 WHERE id = ?').bind(record.id).run();
    return json({ error: 'That code is not correct.' }, 401);
  }

  const token = await startAdminSession(env, [
    env.DB.prepare('UPDATE admin_login_codes SET consumed_at = unixepoch() WHERE id = ?').bind(record.id)
  ]);
  return json({ signedIn: true }, 200, { 'set-cookie': adminCookie(token) });
}

async function startAdminSession(env, extraStatements = []) {
  const token = randomToken();
  await env.DB.batch([
    ...extraStatements,
    env.DB.prepare('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, unixepoch() + ?)')
      .bind(await sha256(token), ADMIN_SESSION_TTL_SECONDS)
  ]);
  return token;
}

async function adminLogout(request, env) {
  const token = readCookie(request, ADMIN_COOKIE);
  if (token) await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ loggedOut: true }, 200, { 'set-cookie': adminCookie('', 0) });
}

async function adminMe(request, env) {
  const admin = await resolveAdminSession(request, env);
  return json({ admin: Boolean(admin) });
}

/* --- Customers & purchases --- */

function purchaseConfigSummary(configJson) {
  let config = {};
  try { config = JSON.parse(configJson || '{}'); } catch {}
  const groom = String(config.couple?.groom || '').slice(0, 120);
  const bride = String(config.couple?.bride || '').slice(0, 120);
  return {
    couple: { groom, bride, displayName: [groom, bride].filter(Boolean).join(' & ') || 'Unnamed couple' },
    event: {
      date: [config.event?.dayOfWeek, config.event?.dateNum, config.event?.month, config.event?.year].filter(Boolean).join(' '),
      time: String(config.event?.time || '').slice(0, 80),
      venue: String(config.event?.venueName || '').slice(0, 160),
      address: String(config.event?.locationAddress || '').slice(0, 240),
      mapUrl: sanitiseGoogleMapsUrl(config.event?.mapUrl)
    },
    theme: String(config.theme || '').slice(0, 30),
    doorStyleId: String(config.doorStyleId || '').slice(0, 31)
  };
}

function escapeLike(value) {
  return String(value).replace(/[\\%_]/g, (character) => `\\${character}`);
}

async function adminListPurchases(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const url = new URL(request.url);
  const query = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const range = ['all', '7d', '30d', '90d'].includes(url.searchParams.get('range')) ? url.searchParams.get('range') : 'all';
  const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get('limit') || '25', 10) || 25));
  const offset = Math.max(0, Math.min(100000, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0));

  const conditions = [];
  const bindings = [];
  if (query) {
    const pattern = `%${escapeLike(query)}%`;
    conditions.push("(email LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\' OR payment_id LIKE ? ESCAPE '\\' OR config_json LIKE ? ESCAPE '\\')");
    bindings.push(pattern, pattern, pattern, pattern);
  }
  const rangeSeconds = { '7d': 7 * 86400, '30d': 30 * 86400, '90d': 90 * 86400 }[range];
  if (rangeSeconds) {
    conditions.push('published_at >= unixepoch() - ?');
    bindings.push(rangeSeconds);
  }
  const status = String(url.searchParams.get('status') || 'all');
  const statusCondition = ADMIN_PURCHASE_STATUS_FILTERS[status];
  if (statusCondition) conditions.push(statusCondition);
  const currencyFilter = String(url.searchParams.get('currency') || '').toUpperCase();
  if (currencyFilter === 'INR' || currencyFilter === 'USD') {
    conditions.push("COALESCE(currency, 'INR') = ?");
    bindings.push(currencyFilter);
  }
  const email = String(url.searchParams.get('email') || '').trim().toLowerCase().slice(0, 254);
  if (email) {
    conditions.push('lower(email) = ?');
    bindings.push(email);
  }
  const sort = ADMIN_PURCHASE_SORTS[url.searchParams.get('sort')] ? url.searchParams.get('sort') : 'newest';
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [statsResult, countResult, purchasesResult] = await env.DB.batch([
    env.DB.prepare(`
      SELECT COUNT(*) AS total_sales,
        COUNT(DISTINCT lower(email)) AS unique_customers,
        COALESCE(SUM(CASE WHEN COALESCE(currency, 'INR') = 'INR' THEN amount_paise ELSE 0 END), 0) AS recorded_revenue_paise,
        COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount_paise ELSE 0 END), 0) AS recorded_revenue_usd_cents,
        SUM(CASE WHEN amount_paise IS NULL THEN 1 ELSE 0 END) AS legacy_sales,
        SUM(CASE WHEN published_at >= unixepoch() - 2592000 THEN 1 ELSE 0 END) AS last_30_days,
        SUM(CASE WHEN audio_key IS NOT NULL THEN 1 ELSE 0 END) AS with_music
      FROM invitations
    `),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM invitations ${where}`).bind(...bindings),
    env.DB.prepare(`
      SELECT slug, email, payment_id, razorpay_order_id, paypal_order_id, payment_provider, amount_paise, currency, published_at,
        audio_key, og_image_key, config_json, client_id, project_id, lifecycle_status,
        support_status, refund_status, admin_note, terms_version, terms_accepted_at, public_link_acknowledged,
        marketing_email_consent, marketing_consent_at
      FROM invitations ${where}
      ORDER BY ${ADMIN_PURCHASE_SORTS[sort]} LIMIT ? OFFSET ?
    `).bind(...bindings, limit, offset)
  ]);

  const statsRow = statsResult.results?.[0] || {};
  const total = Number(countResult.results?.[0]?.total || 0);
  const purchases = (purchasesResult.results || []).map((row) => ({
    slug: row.slug,
    email: row.email,
    paymentId: row.payment_id,
    orderId: row.paypal_order_id || row.razorpay_order_id || null,
    paymentProvider: row.payment_provider || 'razorpay',
    amountPaise: row.amount_paise == null ? null : Number(row.amount_paise),
    currency: row.currency || 'INR',
    publishedAt: Number(row.published_at),
    invitationUrl: guestUrl(env, row.slug),
    hasMusic: Boolean(row.audio_key),
    hasShareImage: Boolean(row.og_image_key),
    signedInPurchase: Boolean(row.client_id),
    projectId: row.project_id || null,
    lifecycleStatus: row.lifecycle_status || 'active',
    supportStatus: row.support_status || 'none',
    refundStatus: row.refund_status || 'none',
    adminNote: row.admin_note || '',
    termsVersion: row.terms_version || null,
    termsAcceptedAt: row.terms_accepted_at ? Number(row.terms_accepted_at) : null,
    publicLinkAcknowledged: Boolean(row.public_link_acknowledged),
    marketingEmailConsent: Boolean(row.marketing_email_consent),
    marketingConsentAt: row.marketing_consent_at ? Number(row.marketing_consent_at) : null,
    ...purchaseConfigSummary(row.config_json)
  }));

  return json({
    stats: {
      totalSales: Number(statsRow.total_sales || 0),
      uniqueCustomers: Number(statsRow.unique_customers || 0),
      recordedRevenuePaise: Number(statsRow.recorded_revenue_paise || 0),
      recordedRevenueUsdCents: Number(statsRow.recorded_revenue_usd_cents || 0),
      legacySales: Number(statsRow.legacy_sales || 0),
      last30Days: Number(statsRow.last_30_days || 0),
      withMusic: Number(statsRow.with_music || 0)
    },
    purchases,
    pagination: { total, limit, offset, hasMore: offset + purchases.length < total },
    filters: { query, range, status: statusCondition ? status : 'all', sort, currency: ['INR', 'USD'].includes(currencyFilter) ? currencyFilter : 'all', email }
  }, 200, { 'cache-control': 'private, no-store' });
}

// Fixed SQL fragments only: user input picks a key, never reaches the query text.
const ADMIN_PURCHASE_STATUS_FILTERS = {
  active: "COALESCE(lifecycle_status, 'active') = 'active'",
  archived: "lifecycle_status = 'archived'",
  support: "support_status = 'open'",
  refund: "refund_status IN ('requested','approved')",
  refunded: "refund_status = 'processed'",
  coupon: 'coupon_code IS NOT NULL',
  music: 'audio_key IS NOT NULL'
};
const ADMIN_PURCHASE_SORTS = {
  newest: 'published_at DESC, slug ASC',
  oldest: 'published_at ASC, slug ASC',
  amount_desc: 'COALESCE(amount_paise, -1) DESC, published_at DESC',
  amount_asc: 'COALESCE(amount_paise, 9223372036854775807) ASC, published_at DESC'
};

const IST_OFFSET_SECONDS = 19800;

async function adminOverview(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const url = new URL(request.url);
  const days = [7, 30, 90, 365].includes(Number(url.searchParams.get('days'))) ? Number(url.searchParams.get('days')) : 30;
  const now = Math.floor(Date.now() / 1000);
  const periodStart = now - days * 86400;
  const previousStart = periodStart - days * 86400;
  const periodSql = `SELECT COUNT(*) AS sales, COUNT(DISTINCT lower(email)) AS customers,
      COALESCE(SUM(CASE WHEN COALESCE(currency, 'INR') = 'INR' THEN amount_paise ELSE 0 END), 0) AS inr_paise,
      COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount_paise ELSE 0 END), 0) AS usd_cents,
      SUM(CASE WHEN coupon_code IS NOT NULL THEN 1 ELSE 0 END) AS coupon_sales,
      SUM(CASE WHEN COALESCE(currency, 'INR') = 'INR' AND amount_paise IS NOT NULL THEN 1 ELSE 0 END) AS inr_sales
    FROM invitations WHERE published_at >= ? AND published_at < ?`;
  const [current, previous, series, topCoupons, recent, attention, partners, drafts, lifetime] = await env.DB.batch([
    env.DB.prepare(periodSql).bind(periodStart, now + 1),
    env.DB.prepare(periodSql).bind(previousStart, periodStart),
    env.DB.prepare(`SELECT date(published_at + ${IST_OFFSET_SECONDS}, 'unixepoch') AS day, COUNT(*) AS sales,
        COALESCE(SUM(CASE WHEN COALESCE(currency, 'INR') = 'INR' THEN amount_paise ELSE 0 END), 0) AS inr_paise,
        COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount_paise ELSE 0 END), 0) AS usd_cents
      FROM invitations WHERE published_at >= ? GROUP BY day ORDER BY day`).bind(periodStart),
    env.DB.prepare(`SELECT i.coupon_code AS code, COALESCE(c.coupon_type, 'partner') AS coupon_type, c.influencer_name, COUNT(*) AS sales,
        COALESCE(SUM(CASE WHEN COALESCE(i.currency, 'INR') = 'INR' THEN i.amount_paise ELSE 0 END), 0) AS inr_paise
      FROM invitations i LEFT JOIN influencer_coupons c ON c.code = i.coupon_code
      WHERE i.coupon_code IS NOT NULL AND i.published_at >= ? GROUP BY i.coupon_code ORDER BY sales DESC, inr_paise DESC LIMIT 5`).bind(periodStart),
    env.DB.prepare(`SELECT slug, email, amount_paise, currency, published_at, coupon_code, config_json FROM invitations ORDER BY published_at DESC LIMIT 6`),
    env.DB.prepare(`SELECT SUM(CASE WHEN support_status = 'open' THEN 1 ELSE 0 END) AS open_support,
        SUM(CASE WHEN refund_status IN ('requested','approved') THEN 1 ELSE 0 END) AS refund_attention,
        SUM(CASE WHEN lifecycle_status = 'archived' THEN 1 ELSE 0 END) AS archived
      FROM invitations`),
    env.DB.prepare(`SELECT COUNT(*) AS partners,
        SUM(CASE WHEN c.active = 1 THEN 1 ELSE 0 END) AS active_partners,
        SUM(CASE WHEN COALESCE(c.upi_id, '') = '' THEN 1 ELSE 0 END) AS missing_upi,
        SUM(CASE WHEN c.created_at >= ? THEN 1 ELSE 0 END) AS new_partners
      FROM influencer_coupons c WHERE c.deleted_at IS NULL AND c.coupon_type <> 'promotion'`).bind(periodStart),
    env.DB.prepare(`SELECT COUNT(*) AS pending_drafts, SUM(CASE WHEN expires_at <= unixepoch() THEN 1 ELSE 0 END) AS awaiting_reconciliation
      FROM drafts WHERE status = 'pending'`),
    env.DB.prepare(`SELECT COUNT(*) AS sales, COUNT(DISTINCT lower(email)) AS customers,
        COALESCE(SUM(CASE WHEN COALESCE(currency, 'INR') = 'INR' THEN amount_paise ELSE 0 END), 0) AS inr_paise,
        COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount_paise ELSE 0 END), 0) AS usd_cents
      FROM invitations`)
  ]);
  // Outstanding commission is per currency: earned minus reversed refunds minus paid payouts.
  const outstanding = await env.DB.prepare(`SELECT cur.currency AS currency, COUNT(*) AS partners, SUM(cur.owed) AS owed FROM (
      SELECT c.code, x.currency,
        MAX(0, COALESCE((SELECT SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN 0 ELSE i.commission_paise END)
          FROM invitations i WHERE i.coupon_code = c.code AND COALESCE(i.currency, 'INR') = x.currency), 0)
          - COALESCE((SELECT SUM(p.amount_paise) FROM influencer_payouts p WHERE p.coupon_code = c.code AND p.status = 'paid' AND p.currency = x.currency), 0)) AS owed
      FROM influencer_coupons c CROSS JOIN (SELECT 'INR' AS currency UNION ALL SELECT 'USD') x
      WHERE c.coupon_type <> 'promotion' AND c.deleted_at IS NULL
    ) cur WHERE cur.owed > 0 GROUP BY cur.currency`).all();
  const row = (result) => result.results?.[0] || {};
  const numberRow = (value) => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, Number(item || 0)]));
  const business = await readBusinessSettings(env);
  return json({
    days,
    current: numberRow(row(current)),
    previous: numberRow(row(previous)),
    lifetime: numberRow(row(lifetime)),
    series: (series.results || []).map((item) => ({ day: item.day, sales: Number(item.sales || 0), inrPaise: Number(item.inr_paise || 0), usdCents: Number(item.usd_cents || 0) })),
    topCoupons: (topCoupons.results || []).map((item) => ({ code: item.code, couponType: item.coupon_type, name: item.influencer_name || '', sales: Number(item.sales || 0), inrPaise: Number(item.inr_paise || 0) })),
    recent: (recent.results || []).map((item) => ({ slug: item.slug, email: item.email, amountPaise: item.amount_paise == null ? null : Number(item.amount_paise), currency: item.currency || 'INR', publishedAt: Number(item.published_at), couponCode: item.coupon_code || null, couple: purchaseConfigSummary(item.config_json).couple })),
    attention: {
      ...numberRow(row(attention)),
      ...numberRow(row(drafts)),
      missingUpi: Number(row(partners).missing_upi || 0),
      paymentsReady: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET),
      legalProfileComplete: Boolean(business.legalName && business.address && business.grievanceOfficer && business.supportEmail && business.supportPhone)
    },
    partners: { ...numberRow(row(partners)), outstanding: (outstanding.results || []).map((item) => ({ currency: item.currency, partners: Number(item.partners || 0), owedPaise: Number(item.owed || 0) })) }
  }, 200, { 'cache-control': 'private, no-store' });
}

const ADMIN_CUSTOMER_SORTS = {
  recent: 'last_purchase_at DESC, email ASC',
  orders: 'orders DESC, last_purchase_at DESC',
  spend: 'inr_paise DESC, usd_cents DESC, last_purchase_at DESC',
  email: 'email ASC'
};

async function adminListCustomers(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const url = new URL(request.url);
  const query = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get('limit') || '25', 10) || 25));
  const offset = Math.max(0, Math.min(100000, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0));
  const sort = ADMIN_CUSTOMER_SORTS[url.searchParams.get('sort')] ? url.searchParams.get('sort') : 'recent';
  const where = query ? "WHERE email LIKE ? ESCAPE '\\'" : '';
  const bindings = query ? [`%${escapeLike(query)}%`] : [];
  const grouped = `SELECT lower(email) AS email, COUNT(*) AS orders,
      COALESCE(SUM(CASE WHEN COALESCE(currency, 'INR') = 'INR' THEN amount_paise ELSE 0 END), 0) AS inr_paise,
      COALESCE(SUM(CASE WHEN currency = 'USD' THEN amount_paise ELSE 0 END), 0) AS usd_cents,
      MIN(published_at) AS first_purchase_at, MAX(published_at) AS last_purchase_at,
      SUM(CASE WHEN support_status = 'open' THEN 1 ELSE 0 END) AS open_support,
      SUM(CASE WHEN refund_status IN ('requested','approved','processed') THEN 1 ELSE 0 END) AS refunds,
      MAX(CASE WHEN client_id IS NOT NULL THEN 1 ELSE 0 END) AS has_account,
      MAX(marketing_email_consent) AS marketing_consent
    FROM invitations ${where} GROUP BY lower(email)`;
  const [count, rows] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS total FROM (${grouped})`).bind(...bindings),
    env.DB.prepare(`SELECT * FROM (${grouped}) ORDER BY ${ADMIN_CUSTOMER_SORTS[sort]} LIMIT ? OFFSET ?`).bind(...bindings, limit, offset)
  ]);
  const total = Number(count.results?.[0]?.total || 0);
  const customers = (rows.results || []).map((item) => ({
    email: item.email,
    orders: Number(item.orders || 0),
    inrPaise: Number(item.inr_paise || 0),
    usdCents: Number(item.usd_cents || 0),
    firstPurchaseAt: Number(item.first_purchase_at || 0),
    lastPurchaseAt: Number(item.last_purchase_at || 0),
    openSupport: Number(item.open_support || 0),
    refunds: Number(item.refunds || 0),
    hasAccount: Boolean(item.has_account),
    marketingConsent: Boolean(item.marketing_consent)
  }));
  return json({ customers, pagination: { total, limit, offset, hasMore: offset + customers.length < total }, filters: { query, sort } }, 200, { 'cache-control': 'private, no-store' });
}

async function adminOperations(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const [invitationResult, draftResult] = await env.DB.batch([
    env.DB.prepare(`
      SELECT
        SUM(CASE WHEN lifecycle_status = 'active' THEN 1 ELSE 0 END) AS active_invitations,
        SUM(CASE WHEN lifecycle_status = 'archived' THEN 1 ELSE 0 END) AS archived_invitations,
        SUM(CASE WHEN support_status = 'open' THEN 1 ELSE 0 END) AS open_support,
        SUM(CASE WHEN refund_status IN ('requested','approved') THEN 1 ELSE 0 END) AS refund_attention,
        SUM(CASE WHEN terms_version IS NULL THEN 1 ELSE 0 END) AS legacy_consent
      FROM invitations
    `),
    env.DB.prepare(`
      SELECT COUNT(*) AS pending_drafts,
        SUM(CASE WHEN expires_at <= unixepoch() THEN 1 ELSE 0 END) AS awaiting_reconciliation
      FROM drafts WHERE status = 'pending'
    `)
  ]);
  const business = await readBusinessSettings(env);
  const invitation = invitationResult.results?.[0] || {};
  const drafts = draftResult.results?.[0] || {};
  return json({
    health: {
      paymentsConfigured: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
      webhookConfigured: Boolean(env.RAZORPAY_WEBHOOK_SECRET),
      emailConfigured: Boolean(env.EMAIL && env.EMAIL_FROM),
      abuseProtection: 'rate-limits-active',
      turnstileConfigured: Boolean(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY),
      legalProfileComplete: Boolean(business.legalName && business.address && business.grievanceOfficer && business.supportEmail && business.supportPhone)
    },
    counts: {
      activeInvitations: Number(invitation.active_invitations || 0),
      archivedInvitations: Number(invitation.archived_invitations || 0),
      openSupport: Number(invitation.open_support || 0),
      refundAttention: Number(invitation.refund_attention || 0),
      legacyConsent: Number(invitation.legacy_consent || 0),
      pendingDrafts: Number(drafts.pending_drafts || 0),
      awaitingReconciliation: Number(drafts.awaiting_reconciliation || 0)
    },
    business
  }, 200, { 'cache-control': 'private, no-store' });
}

async function adminGetBusinessSettings(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  return json({ business: await readBusinessSettings(env) }, 200, { 'cache-control': 'private, no-store' });
}

async function adminSaveBusinessSettings(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const body = await readJson(request, 8192);
  const value = body?.business || {};
  const business = {
    legalName: String(value.legalName || '').trim().slice(0, 160),
    address: String(value.address || '').trim().slice(0, 400),
    grievanceOfficer: String(value.grievanceOfficer || '').trim().slice(0, 160),
    supportEmail: String(value.supportEmail || '').trim().toLowerCase().slice(0, 254),
    supportPhone: String(value.supportPhone || '').trim().slice(0, 30)
  };
  if (!business.legalName || !business.address || !business.grievanceOfficer || !isEmail(business.supportEmail) || !/^\+?[0-9 ()-]{8,30}$/.test(business.supportPhone)) {
    return json({ error: 'Complete every legal profile field with a valid email and phone number.' }, 400);
  }
  await env.DB.prepare(`
    INSERT INTO admin_settings (key, value_json, updated_at) VALUES ('business', ?, unixepoch())
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = unixepoch()
  `).bind(JSON.stringify(business)).run();
  return json({ business });
}

async function adminReconcilePayments(request, env, ctx) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const result = await reconcilePendingPayments(env, ctx, 100);
  return json(result, 200, { 'cache-control': 'private, no-store' });
}

async function adminManageInvitation(request, env, ctx) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const slug = normaliseSlug(decodeURIComponent(new URL(request.url).pathname.slice('/api/admin/invitations/'.length)));
  if (!isValidSlug(slug)) return json({ error: 'Invitation not found.' }, 404);
  const body = await readJson(request, MAX_CONFIG_BYTES + 8192);
  const action = String(body?.action || 'update');
  const invitation = await env.DB.prepare('SELECT * FROM invitations WHERE slug = ?').bind(slug).first();
  if (!invitation) return json({ error: 'Invitation not found.' }, 404);

  if (action === 'archive' || action === 'restore') {
    const status = action === 'archive' ? 'archived' : 'active';
    await env.DB.prepare(`UPDATE invitations SET lifecycle_status = ?, archived_at = ${status === 'archived' ? 'unixepoch()' : 'NULL'} WHERE slug = ?`).bind(status, slug).run();
    return json({ updated: true, lifecycleStatus: status });
  }
  if (action === 'resend-receipt') {
    const config = JSON.parse(invitation.config_json);
    await sendPublishedEmail(env, invitation.email, guestUrl(env, slug), config, {
      paymentId: invitation.payment_id,
      orderId: invitation.paypal_order_id || invitation.razorpay_order_id,
      amountPaise: invitation.amount_paise,
      currency: invitation.currency
    });
    return json({ sent: true });
  }
  if (action === 'delete') {
    if (String(body?.confirmSlug || '') !== slug) return json({ error: 'Type the exact invitation address to confirm permanent deletion.' }, 400);
    const keys = [invitation.audio_key, invitation.og_image_key].filter(Boolean);
    if (keys.length) await env.MEDIA.delete(keys);
    await env.DB.prepare('DELETE FROM invitations WHERE slug = ?').bind(slug).run();
    return json({ deleted: true });
  }
  if (action === 'edit-live') {
    const newSlug = normaliseSlug(body?.slug);
    if (!isValidSlug(newSlug)) return json({ error: 'Choose a valid, non-reserved subdomain with 3–40 characters.' }, 400);
    const config = await sanitiseConfig(body?.config, env);
    if (!config) return json({ error: 'The invitation content is invalid.' }, 400);
    if (newSlug !== slug) {
      const collision = await env.DB.prepare(`SELECT 1 FROM ${publicInvitations(env)} WHERE slug = ?`).bind(newSlug).first();
      const reserved = await env.DB.prepare("SELECT 1 FROM drafts WHERE slug = ? AND status = 'pending' AND expires_at > unixepoch()").bind(newSlug).first();
      if (collision || reserved) return json({ error: 'That subdomain is already in use.' }, 409);
    }
    const addressChanged = newSlug !== slug;
    await env.DB.batch([
      env.DB.prepare('UPDATE invitations SET slug = ?, config_json = ?, og_image_key = NULL WHERE slug = ?').bind(newSlug, JSON.stringify(config), slug),
      ...(invitation.project_id ? [env.DB.prepare("UPDATE projects SET slug = ?, title = ?, config_json = ?, updated_at = unixepoch() WHERE id = ?")
        .bind(newSlug, `${config.couple.groom || 'Untitled'} & ${config.couple.bride || 'Invitation'}`.slice(0, 140), JSON.stringify(config), invitation.project_id)] : [])
    ]);
    if (invitation.og_image_key) await env.MEDIA.delete(invitation.og_image_key);
    if ((addressChanged || body?.notifyCustomer === true) && env.EMAIL && env.EMAIL_FROM) {
      ctx.waitUntil(sendAdminUpdateEmail(env, invitation.email, `https://${newSlug}.${env.PUBLIC_ROOT_DOMAIN}`, config, addressChanged));
    }
    return json({ updated: true, slug: newSlug, url: `https://${newSlug}.${env.PUBLIC_ROOT_DOMAIN}`, config });
  }
  const supportStatus = ['none', 'open', 'resolved'].includes(body?.supportStatus) ? body.supportStatus : invitation.support_status;
  const refundStatus = ['none', 'requested', 'approved', 'processed', 'denied'].includes(body?.refundStatus) ? body.refundStatus : invitation.refund_status;
  const adminNote = String(body?.adminNote ?? invitation.admin_note ?? '').trim().slice(0, 1000);
  await env.DB.prepare(`UPDATE invitations SET support_status = ?, refund_status = ?, admin_note = ?,
    refund_updated_at = CASE WHEN refund_status != ? THEN unixepoch() ELSE refund_updated_at END WHERE slug = ?`)
    .bind(supportStatus, refundStatus, adminNote, refundStatus, slug).run();
  const reversed = (status) => ['approved', 'processed'].includes(status);
  if (invitation.coupon_code && reversed(refundStatus) && !reversed(invitation.refund_status)) {
    ctx.waitUntil(sendPartnerRefundEmail(env, invitation.coupon_code, slug).catch((error) => {
      console.error(JSON.stringify({ event: 'partner_refund_email_failed', message: error?.message }));
    }));
  }
  return json({ updated: true, supportStatus, refundStatus, adminNote });
}

async function adminGetInvitation(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const slug = normaliseSlug(decodeURIComponent(new URL(request.url).pathname.slice('/api/admin/invitations/'.length)));
  const invitation = await env.DB.prepare('SELECT slug, config_json FROM invitations WHERE slug = ?').bind(slug).first();
  if (!invitation) return json({ error: 'Invitation not found.' }, 404);
  let config;
  try { config = JSON.parse(invitation.config_json); } catch { return json({ error: 'This invitation has invalid stored content.' }, 500); }
  return json({ slug: invitation.slug, rootDomain: env.PUBLIC_ROOT_DOMAIN || 'invitestory.in', config }, 200, { 'cache-control': 'private, no-store' });
}

async function adminUploadInvitationShareImage(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const parts = new URL(request.url).pathname.split('/');
  const slug = normaliseSlug(decodeURIComponent(parts[4] || ''));
  const invitation = await env.DB.prepare(`SELECT og_image_key FROM ${publicInvitations(env)} WHERE slug = ?`).bind(slug).first();
  if (!invitation) return json({ error: 'Invitation not found.' }, 404);
  const bytes = await readBodyBytes(request, MAX_SHARE_IMAGE_BYTES);
  if (!bytes || !isValidSharePng(bytes)) return json({ error: 'Upload a valid PNG social preview under 3 MB.' }, 422);
  const key = `admin-share/${slug}/${crypto.randomUUID()}.png`;
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: 'image/png' } });
  try { await env.DB.prepare('UPDATE invitations SET og_image_key = ? WHERE slug = ?').bind(key, slug).run(); }
  catch (error) { await env.MEDIA.delete(key); throw error; }
  if (invitation.og_image_key) await env.MEDIA.delete(invitation.og_image_key);
  return json({ updated: true });
}

async function adminListCoupons(request, env) {
  const currency = reportCurrency(request);
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const rows = await env.DB.prepare(`SELECT c.code, c.influencer_name, c.influencer_email, c.upi_id, c.instagram_id, c.discount_bps,
    c.commission_bps, c.active, c.notes, c.created_at, c.coupon_type, c.max_redemptions, COUNT(i.slug) AS sales,
    COALESCE(SUM(i.amount_paise), 0) AS revenue_paise,
    COALESCE(SUM(i.discount_paise), 0) AS discount_paise,
    COALESCE(SUM(i.commission_paise), 0) AS commission_paise,
    SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN 1 ELSE 0 END) AS refunds,
    COALESCE(SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN i.amount_paise ELSE 0 END), 0) AS refunded_paise,
    COALESCE(SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN i.commission_paise ELSE 0 END), 0) AS reversed_commission_paise,
    COALESCE((SELECT SUM(p.amount_paise) FROM influencer_payouts p WHERE p.coupon_code = c.code AND p.status = 'paid' AND p.currency = '${currency}'), 0) AS paid_paise
    FROM influencer_coupons c LEFT JOIN invitations i ON i.coupon_code = c.code AND COALESCE(i.currency, 'INR') = '${currency}'
    WHERE c.deleted_at IS NULL
    GROUP BY c.code ORDER BY c.created_at DESC`).all();
  return json({ coupons: rows.results.map((row) => ({
    ...row,
    net_commission_paise: Math.max(0, Number(row.commission_paise || 0) - Number(row.reversed_commission_paise || 0)),
    outstanding_paise: Math.max(0, Number(row.commission_paise || 0) - Number(row.reversed_commission_paise || 0) - Number(row.paid_paise || 0))
  })) });
}

function couponCodeFromAdminPath(request) {
  return normaliseCouponCode(decodeURIComponent(new URL(request.url).pathname.split('/')[4] || ''));
}

async function adminCouponDetails(request, env) {
  const currency = reportCurrency(request);
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const code = couponCodeFromAdminPath(request);
  const coupon = await env.DB.prepare('SELECT * FROM influencer_coupons WHERE code = ?').bind(code).first();
  if (!coupon) return json({ error: 'Coupon not found.' }, 404);
  const [transactions, reports, payouts] = await env.DB.batch([
    env.DB.prepare(`SELECT COALESCE(paypal_order_id, razorpay_order_id) AS razorpay_order_id, amount_paise, discount_paise, commission_paise, published_at,
      refund_status, refund_updated_at FROM invitations WHERE coupon_code = ? AND COALESCE(currency, 'INR') = '${currency}' ORDER BY published_at DESC LIMIT 250`).bind(code),
    env.DB.prepare('SELECT period, sent_at FROM influencer_monthly_reports WHERE coupon_code = ? AND sent_at > 0 ORDER BY period DESC LIMIT 24').bind(code),
    env.DB.prepare('SELECT period, amount_paise, status, reference, paid_at, updated_at FROM influencer_payouts WHERE coupon_code = ? AND currency = ? ORDER BY period DESC LIMIT 24').bind(code, currency)
  ]);
  return json({ coupon, transactions: transactions.results, reports: reports.results, payouts: payouts.results });
}

async function adminDeleteCoupon(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const code = couponCodeFromAdminPath(request);
  if (!code) return json({ error: 'Coupon not found.' }, 404);
  const coupon = await env.DB.prepare(`SELECT c.coupon_type,
    (SELECT COUNT(*) FROM invitations i WHERE i.coupon_code = c.code) AS sales
    FROM influencer_coupons c WHERE c.code = ? AND c.deleted_at IS NULL`).bind(code).first();
  if (!coupon) return json({ error: 'Coupon not found.' }, 404);

  const hasSales = Number(coupon.sales || 0) > 0;
  if (!hasSales && coupon.coupon_type === 'promotion') {
    await env.DB.prepare('DELETE FROM influencer_coupons WHERE code = ?').bind(code).run();
    return json({ deleted: true, archived: false });
  }

  await env.DB.prepare('UPDATE influencer_coupons SET active = 0, deleted_at = unixepoch(), updated_at = unixepoch() WHERE code = ?').bind(code).run();
  if (coupon.coupon_type === 'partner') await logManagerActivity(env, { actor: 'admin' }, 'partner_removed', code, 'Removed from the admin panel').run();
  return json({ deleted: true, archived: true });
}

async function adminSaveCoupon(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const body = await readJson(request, 4096);
  if (!body) return json({ error: 'Invalid request.' }, 400);
  const pathCode = request.method === 'PATCH' ? decodeURIComponent(new URL(request.url).pathname.split('/').pop()) : body.code;
  const code = normaliseCouponCode(pathCode);
  const existing = request.method === 'PATCH' ? await env.DB.prepare('SELECT coupon_type FROM influencer_coupons WHERE code = ?').bind(code).first() : null;
  const couponType = body.couponType === 'promotion' || existing?.coupon_type === 'promotion' ? 'promotion' : 'partner';
  const name = couponType === 'promotion' ? 'Vowvel promotion' : String(body.influencerName || '').trim().slice(0, 100);
  const email = couponType === 'promotion' ? '' : String(body.influencerEmail || '').trim().toLowerCase();
  const discountBps = Math.round(Number(body.discountPercent ?? 10) * 100);
  const commissionBps = couponType === 'promotion' ? 0 : Math.round(Number(body.commissionPercent ?? 10) * 100);
  const maxRedemptions = body.maxRedemptions === '' || body.maxRedemptions == null ? null : Math.round(Number(body.maxRedemptions));
  const active = body.active !== false ? 1 : 0;
  const notes = String(body.notes || '').trim().slice(0, 1000);
  const upiId = String(body.upiId || '').trim().toLowerCase().slice(0, 100);
  const instagramId = String(body.instagramId || '').trim().replace(/^@+/, '').toLowerCase().slice(0, 30);
  if (!code || (couponType === 'partner' && (!name || !isEmail(email)))) return json({ error: couponType === 'partner' ? 'Code, influencer name and a valid email are required.' : 'Enter a valid coupon code.' }, 400);
  if (upiId && !/^[a-z0-9._-]{2,64}@[a-z0-9.-]{2,32}$/.test(upiId)) return json({ error: 'Enter a valid UPI ID, such as name@bank.' }, 400);
  if (instagramId && !/^[a-z0-9._]{1,30}$/.test(instagramId)) return json({ error: 'Enter a valid Instagram username.' }, 400);
  if (!Number.isFinite(discountBps) || discountBps < 0 || discountBps > 9900 || !Number.isFinite(commissionBps) || commissionBps < 0 || commissionBps > 5000) return json({ error: 'Discount must be between 0% and 99%; commission must be between 0% and 50%.' }, 400);
  if (maxRedemptions != null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1 || maxRedemptions > 100000)) return json({ error: 'Usage limit must be between 1 and 100,000.' }, 400);
  await env.DB.prepare(`INSERT INTO influencer_coupons
    (code, influencer_name, influencer_email, discount_bps, commission_bps, active, notes, upi_id, instagram_id, coupon_type, max_redemptions)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET influencer_name = excluded.influencer_name,
      influencer_email = excluded.influencer_email, discount_bps = excluded.discount_bps,
      commission_bps = excluded.commission_bps, active = excluded.active, notes = excluded.notes,
      upi_id = excluded.upi_id, instagram_id = excluded.instagram_id, coupon_type = excluded.coupon_type,
      max_redemptions = excluded.max_redemptions, updated_at = unixepoch()`)
    .bind(code, name, email, discountBps, commissionBps, active, notes, upiId, instagramId, couponType, maxRedemptions).run();
  if (couponType === 'partner') {
    await logManagerActivity(env, { actor: 'admin' }, request.method === 'POST' && !existing ? 'partner_created' : 'partner_updated', code,
      `${name} · ${discountBps / 100}% off · ${commissionBps / 100}% commission${active ? '' : ' · paused'} (admin panel)`).run();
  }
  return json({ saved: true, code });
}

async function adminBulkCreateCoupons(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const body = await readJson(request, 8192);
  if (!body) return json({ error: 'Invalid request.' }, 400);
  const prefix = String(body.prefix || '').toUpperCase().trim().replace(/[^A-Z0-9_-]+/g, '').slice(0, 18);
  const count = Math.round(Number(body.count));
  const suffixLength = Math.round(Number(body.suffixLength ?? 8));
  const discountBps = Math.round(Number(body.discountPercent ?? 10) * 100);
  const maxRedemptions = body.maxRedemptions === '' || body.maxRedemptions == null ? null : Math.round(Number(body.maxRedemptions));
  const active = body.active !== false ? 1 : 0;
  const notes = String(body.notes || '').trim().slice(0, 1000);
  if (!/^[A-Z0-9][A-Z0-9_-]{0,17}$/.test(prefix) || !Number.isInteger(count) || count < 1 || count > 100) return json({ error: 'Enter a prefix and create between 1 and 100 coupons.' }, 400);
  if (!Number.isInteger(suffixLength) || suffixLength < 6 || suffixLength > 10 || prefix.length + suffixLength + 1 > 24) return json({ error: 'Use a random suffix between 6 and 10 characters and keep the full code within 24 characters.' }, 400);
  if (!Number.isFinite(discountBps) || discountBps < 0 || discountBps > 9900) return json({ error: 'Discount must be between 0% and 99%.' }, 400);
  if (maxRedemptions != null && (!Number.isInteger(maxRedemptions) || maxRedemptions < 1 || maxRedemptions > 100000)) return json({ error: 'Usage limit must be between 1 and 100,000.' }, 400);
  const codes = [];
  const uniqueCodes = new Set();
  while (codes.length < count) {
    const code = normaliseCouponCode(`${prefix}-${randomCouponSuffix(suffixLength)}`);
    if (code && !uniqueCodes.has(code)) {
      uniqueCodes.add(code);
      codes.push(code);
    }
  }
  if (codes.some((code) => !code)) return json({ error: 'The generated coupon codes are too long or invalid.' }, 400);
  const statements = codes.map((code) => env.DB.prepare(`INSERT OR IGNORE INTO influencer_coupons
    (code, influencer_name, influencer_email, discount_bps, commission_bps, active, notes, coupon_type, max_redemptions)
    VALUES (?, 'Vowvel promotion', '', ?, 0, ?, ?, 'promotion', ?)`).bind(code, discountBps, active, notes, maxRedemptions));
  const results = await env.DB.batch(statements);
  const createdCodes = codes.filter((_, index) => Number(results[index]?.meta?.changes || 0) > 0);
  return json({ created: createdCodes.length, skipped: codes.length - createdCodes.length, codes: createdCodes }, 201);
}

function randomCouponSuffix(length) {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

async function adminSaveCouponPayout(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const currency = reportCurrency(request);
  const url = new URL(request.url);
  const parts = url.pathname.split('/');
  const code = normaliseCouponCode(decodeURIComponent(parts[4] || ''));
  const period = parts[6] || '';
  const body = await readJson(request, 4096);
  const status = ['unpaid', 'scheduled', 'paid'].includes(body?.status) ? body.status : '';
  const amountPaise = Math.max(0, Math.round(Number(body?.amountPaise || 0)));
  const reference = String(body?.reference || '').trim().slice(0, 120);
  if (!code || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || !status) return json({ error: 'A valid coupon, month and payout status are required.' }, 400);
  const couponRow = await env.DB.prepare('SELECT coupon_type FROM influencer_coupons WHERE code = ?').bind(code).first();
  if (!couponRow) return json({ error: 'Coupon not found.' }, 404);
  const previous = await env.DB.prepare('SELECT amount_paise, status, reference FROM influencer_payouts WHERE coupon_code = ? AND period = ? AND currency = ?').bind(code, period, currency).first();
  await env.DB.prepare(`INSERT INTO influencer_payouts (coupon_code, period, currency, amount_paise, status, reference, paid_at)
    VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 'paid' THEN unixepoch() ELSE NULL END)
    ON CONFLICT(coupon_code, period, currency) DO UPDATE SET amount_paise = excluded.amount_paise, status = excluded.status,
      reference = excluded.reference, paid_at = CASE WHEN excluded.status = 'paid' THEN COALESCE(influencer_payouts.paid_at, unixepoch()) ELSE NULL END,
      updated_at = unixepoch()`)
    .bind(code, period, currency, amountPaise, status, reference, status).run();
  if (status === 'paid' && previous?.status !== 'paid') await sendPartnerPayoutEmail(env, code, period, currency, amountPaise, reference);
  const describe = (row) => (row ? `${row.status} ${formatInr(row.amount_paise, currency)}${row.reference ? ` (${row.reference})` : ''}` : 'none');
  await logManagerActivity(env, { actor: 'admin' }, 'payout_recorded', `${code} ${period}`, `${describe(previous)} → ${describe({ status, amount_paise: amountPaise, reference })} (admin panel)`).run();
  return json({ saved: true });
}

async function adminSendCouponStatement(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const code = couponCodeFromAdminPath(request);
  const body = await readJson(request, 4096);
  const period = String(body?.period || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return json({ error: 'Choose a valid statement month.' }, 400);
  const coupon = await env.DB.prepare('SELECT * FROM influencer_coupons WHERE code = ?').bind(code).first();
  if (!coupon) return json({ error: 'Coupon not found.' }, 404);
  await sendInfluencerStatement(env, coupon, period);
  await logManagerActivity(env, { actor: 'admin' }, 'statement_sent', `${code} ${period}`, `${coupon.influencer_email} (admin panel)`).run();
  return json({ sent: true });
}

/* --- Doors & media library --- */

function doorIdFromPath(url, suffix = '') {
  const match = url.pathname.match(/^\/api\/admin\/doors\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

function isValidDoorId(id) {
  return /^[a-z0-9][a-z0-9-]{0,30}$/.test(id);
}

function doorMediaUrl(key) {
  return `/door-media/${key.replace(/^doors\//, '')}`;
}

// Small preview for the switcher rail and gallery. Packaged doors ship a
// pre-generated WebP; uploaded posters get one from the admin panel. Without
// one, fall back to the full poster so the door still shows a picture.
function doorThumbUrl(row, posterUrl) {
  if (row.poster_key) return row.thumb_key ? doorMediaUrl(row.thumb_key) : posterUrl;
  return BUILTIN_DOOR_IDS.includes(row.id) ? `/assets/doors/${row.id}-thumb.webp` : posterUrl;
}

function doorRowToJson(row) {
  const posterUrl = row.poster_key ? doorMediaUrl(row.poster_key) : (BUILTIN_DOOR_IDS.includes(row.id) ? `/assets/doors/${row.id}.png` : null);
  return {
    id: row.id,
    builtin: BUILTIN_DOOR_IDS.includes(row.id),
    title: row.title,
    description: row.description,
    category: row.category ? normalizeRevealCategory(row.category) : 'door',
    enabled: Boolean(row.enabled),
    sortOrder: row.sort_order,
    posterUrl,
    thumbUrl: doorThumbUrl(row, posterUrl),
    videoUrl: row.video_key ? `/door-media/${row.video_key.replace(/^doors\//, '')}` : (BUILTIN_DOOR_IDS.includes(row.id) ? `/assets/doors/${row.id}.mp4` : null),
    hasCustomPoster: Boolean(row.poster_key),
    hasCustomVideo: Boolean(row.video_key),
    hasCustomThumb: Boolean(row.poster_key && row.thumb_key)
  };
}

async function adminListDoors(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const rows = await env.DB.prepare('SELECT * FROM admin_doors ORDER BY sort_order, created_at').all();
  const byId = new Map(rows.results.map((row) => [row.id, row]));
  const doors = [];
  for (const builtin of BUILTIN_DOORS) {
    const row = byId.get(builtin.id);
    doors.push(doorRowToJson(row
      ? { ...builtin, ...row, title: row.title || builtin.title, description: row.description || builtin.description, category: row.category || builtin.category || 'door' }
      : { id: builtin.id, title: builtin.title, description: builtin.description, category: builtin.category || 'door', poster_key: null, video_key: null, enabled: 1, sort_order: BUILTIN_DOOR_IDS.indexOf(builtin.id) }));
    byId.delete(builtin.id);
  }
  for (const row of byId.values()) doors.push(doorRowToJson(row));
  return json({ doors });
}

async function adminCreateDoor(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  try {
    const body = await readJson(request, 4096);
    const title = String(body?.title || '').trim().slice(0, 60);
    const description = String(body?.description || '').trim().slice(0, 140);
    const category = normalizeRevealCategory(body?.category);
    if (!title) return json({ error: 'Give the door a name.' }, 400);

    const id = `d${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const maxSort = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM admin_doors').first();
    await env.DB.prepare(`
      INSERT INTO admin_doors (id, title, description, category, sort_order, enabled) VALUES (?, ?, ?, ?, ?, 1)
    `).bind(id, title, description, category, (maxSort?.max_sort || 0) + 10).run();
    const row = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
    return json({ door: doorRowToJson(row) }, 201);
  } catch (err) {
    console.error('adminCreateDoor error:', err);
    return json({ error: `Failed to create opening style: ${err.message}` }, 500);
  }
}

async function adminUpdateDoor(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const id = doorIdFromPath(new URL(request.url));
  if (!isValidDoorId(id)) return json({ error: 'Invalid door id.' }, 400);
  const body = await readJson(request, 4096);

  const existing = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
  const builtin = BUILTIN_DOORS.find((door) => door.id === id);
  if (!existing && !builtin) return json({ error: 'Door not found.' }, 404);

  const title = body?.title !== undefined ? String(body.title).trim().slice(0, 60) : (existing?.title ?? builtin?.title ?? '');
  const description = body?.description !== undefined ? String(body.description).trim().slice(0, 140) : (existing?.description ?? builtin?.description ?? '');
  const category = body?.category !== undefined ? normalizeRevealCategory(body.category) : (existing?.category ?? builtin?.category ?? 'door');
  const enabled = body?.enabled === undefined ? (existing?.enabled ?? 1) : (body.enabled ? 1 : 0);
  const sortOrder = body?.sortOrder !== undefined ? Math.max(0, Math.min(9999, Number.parseInt(body.sortOrder, 10) || 0)) : (existing?.sort_order ?? BUILTIN_DOOR_IDS.indexOf(id) * 10);

  await env.DB.prepare(`
    INSERT INTO admin_doors (id, title, description, category, sort_order, enabled) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description,
      category = excluded.category, sort_order = excluded.sort_order, enabled = excluded.enabled, updated_at = unixepoch()
  `).bind(id, title, description, category, sortOrder, enabled).run();
  const row = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
  return json({ door: doorRowToJson(row) });
}

async function adminDeleteDoor(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const id = doorIdFromPath(new URL(request.url));
  const existing = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
  if (!existing) return json({ error: 'Door not found.' }, 404);

  // Safeguard: Check if this style is in use by any paid customer invitations
  const inUse = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM invitations WHERE json_extract(config_json, '$.doorStyleId') = ?"
  ).bind(id).first();

  if (inUse && inUse.count > 0) {
    // Soft-archive / unlist so it won't appear in the studio for new buyers, but active customer links never break!
    await env.DB.prepare('UPDATE admin_doors SET enabled = 0, updated_at = unixepoch() WHERE id = ?').bind(id).run();
    return json({
      deleted: false,
      archived: true,
      inUseCount: inUse.count,
      message: `This style is currently used by ${inUse.count} published invitation(s). It has been unlisted from the public studio while keeping all customer links working.`
    });
  }

  const keys = [existing.poster_key, existing.video_key, existing.thumb_key].filter(Boolean);
  if (keys.length) await env.MEDIA.delete(keys);
  await env.DB.prepare('DELETE FROM admin_doors WHERE id = ?').bind(id).run();
  // Deleting a row for a built-in id simply restores the packaged media.
  return json({ deleted: true, restoredBuiltin: BUILTIN_DOOR_IDS.includes(id) });
}

const POSTER_TYPES = {
  'image/png': { ext: 'png', check: (v) => [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => v.getUint8(i) === b) },
  'image/jpeg': { ext: 'jpg', check: (v) => v.getUint8(0) === 0xff && v.getUint8(1) === 0xd8 },
  'image/webp': { ext: 'webp', check: (v) => v.getUint32(0, false) === 0x52494646 && v.getUint32(8, false) === 0x57454250 }
};

async function adminUploadDoorPoster(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const id = doorIdFromPath(new URL(request.url));
  if (!isValidDoorId(id)) return json({ error: 'Invalid door id.' }, 400);
  const door = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
  if (!door) return json({ error: 'Create the door before uploading media.' }, 404);

  const contentType = (request.headers.get('content-type') || '').split(';')[0].toLowerCase();
  const type = POSTER_TYPES[contentType];
  if (!type) return json({ error: 'Poster must be a PNG, JPG or WebP image.' }, 415);
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (!request.body || contentLength > MAX_DOOR_POSTER_BYTES) return json({ error: 'Poster images must be under 6 MB.' }, 413);

  const bytes = await readBodyBytes(request, MAX_DOOR_POSTER_BYTES);
  if (!bytes) return json({ error: 'Poster images must be under 6 MB.' }, 413);
  if (bytes.byteLength < 67 || bytes.byteLength > MAX_DOOR_POSTER_BYTES || !type.check(new DataView(bytes))) {
    return json({ error: 'The poster image file is invalid.' }, 422);
  }

  const key = `doors/${id}.${type.ext}`;
  if (door.poster_key && door.poster_key !== key) await env.MEDIA.delete(door.poster_key);
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType, cacheControl: 'public, max-age=3600' } });
  await env.DB.prepare('UPDATE admin_doors SET poster_key = ?, updated_at = unixepoch() WHERE id = ?').bind(key, id).run();
  // The old thumbnail shows the previous poster; drop it until the admin panel uploads a new one.
  if (door.thumb_key) {
    await env.MEDIA.delete(door.thumb_key);
    await env.DB.prepare('UPDATE admin_doors SET thumb_key = NULL WHERE id = ?').bind(id).run();
  }
  return json({ door: doorRowToJson({ ...door, poster_key: key, thumb_key: null }) });
}

const THUMB_TYPES = { 'image/webp': POSTER_TYPES['image/webp'], 'image/jpeg': POSTER_TYPES['image/jpeg'] };

async function adminUploadDoorThumb(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const id = doorIdFromPath(new URL(request.url));
  if (!isValidDoorId(id)) return json({ error: 'Invalid door id.' }, 400);
  const door = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
  if (!door?.poster_key) return json({ error: 'Upload the poster before its thumbnail.' }, 404);

  const contentType = (request.headers.get('content-type') || '').split(';')[0].toLowerCase();
  const type = THUMB_TYPES[contentType];
  if (!type) return json({ error: 'Thumbnails must be WebP or JPG images.' }, 415);
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (!request.body || contentLength > MAX_DOOR_THUMB_BYTES) return json({ error: 'Thumbnails must be under 256 KB.' }, 413);

  const bytes = await readBodyBytes(request, MAX_DOOR_THUMB_BYTES);
  if (!bytes) return json({ error: 'Thumbnails must be under 256 KB.' }, 413);
  if (bytes.byteLength < 67 || bytes.byteLength > MAX_DOOR_THUMB_BYTES || !type.check(new DataView(bytes))) {
    return json({ error: 'The thumbnail image file is invalid.' }, 422);
  }

  const key = `doors/thumbs/${id}.${type.ext}`;
  if (door.thumb_key && door.thumb_key !== key) await env.MEDIA.delete(door.thumb_key);
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType, cacheControl: 'public, max-age=3600' } });
  await env.DB.prepare('UPDATE admin_doors SET thumb_key = ?, updated_at = unixepoch() WHERE id = ?').bind(key, id).run();
  return json({ door: doorRowToJson({ ...door, thumb_key: key }) });
}

async function adminUploadDoorVideo(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const id = doorIdFromPath(new URL(request.url));
  if (!isValidDoorId(id)) return json({ error: 'Invalid door id.' }, 400);
  const door = await env.DB.prepare('SELECT * FROM admin_doors WHERE id = ?').bind(id).first();
  if (!door) return json({ error: 'Create the door before uploading media.' }, 404);

  const contentType = (request.headers.get('content-type') || '').split(';')[0].toLowerCase();
  if (!['video/mp4', 'video/quicktime'].includes(contentType)) return json({ error: 'Door videos must be MP4 files.' }, 415);
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (!request.body || contentLength > MAX_DOOR_VIDEO_BYTES) return json({ error: 'Door videos must be under 30 MB.' }, 413);

  const bytes = await readBodyBytes(request, MAX_DOOR_VIDEO_BYTES);
  if (!bytes) return json({ error: 'Door videos must be under 30 MB.' }, 413);
  const isMp4 = bytes.byteLength > 12 && String.fromCharCode(...new Uint8Array(bytes, 4, 4)) === 'ftyp';
  if (!isMp4 || bytes.byteLength > MAX_DOOR_VIDEO_BYTES) return json({ error: 'The door video file is invalid.' }, 422);

  const key = `doors/${id}.mp4`;
  if (door.video_key && door.video_key !== key) await env.MEDIA.delete(door.video_key);
  await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: 'video/mp4', cacheControl: 'public, max-age=3600' } });
  await env.DB.prepare('UPDATE admin_doors SET video_key = ?, updated_at = unixepoch() WHERE id = ?').bind(key, id).run();
  return json({ door: doorRowToJson({ ...door, video_key: key }) });
}

/* --- Section visibility --- */

function defaultSections() {
  return Object.fromEntries(SECTION_DEFINITIONS.map(([key]) => [key, true]));
}

async function readSections(env) {
  const row = await env.DB.prepare("SELECT value_json FROM admin_settings WHERE key = 'sections'").first();
  let stored = {};
  try { stored = JSON.parse(row?.value_json || '{}'); } catch {}
  const sections = defaultSections();
  for (const [key] of SECTION_DEFINITIONS) {
    if (typeof stored[key] === 'boolean') sections[key] = stored[key];
  }
  return sections;
}

async function adminGetSections(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  return json({
    sections: await readSections(env),
    definitions: SECTION_DEFINITIONS.map(([key, label]) => ({ key, label }))
  });
}

async function adminSaveSections(request, env) {
  if (!(await requireAdmin(request, env))) return json({ error: 'Admin sign-in required.' }, 401);
  const body = await readJson(request, 4096);
  if (!body?.sections || typeof body.sections !== 'object') return json({ error: 'Invalid sections payload.' }, 400);
  const sections = await readSections(env);
  for (const [key] of SECTION_DEFINITIONS) {
    if (typeof body.sections[key] === 'boolean') sections[key] = body.sections[key];
  }
  await env.DB.prepare(`
    INSERT INTO admin_settings (key, value_json, updated_at) VALUES ('sections', ?, unixepoch())
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = unixepoch()
  `).bind(JSON.stringify(sections)).run();
  return json({ sections });
}

/* --- Public site config consumed by index/main.js --- */

async function getPublicSiteConfig(env) {
  const rows = env.DB ? await env.DB.prepare('SELECT * FROM admin_doors ORDER BY sort_order, created_at').all() : {results:[]};
  const byId = new Map(rows.results.map((row) => [row.id, row]));
  const doors = [];
  for (const builtin of BUILTIN_DOORS) {
    const row = byId.get(builtin.id);
    if (row && !row.enabled) { byId.delete(builtin.id); continue; }
    doors.push(doorRowToJson(row
      ? { ...builtin, ...row, title: row.title || builtin.title, description: row.description || builtin.description }
      : { id: builtin.id, title: builtin.title, description: builtin.description, category: builtin.category, poster_key: null, video_key: null, enabled: 1, sort_order: 0 }));
    byId.delete(builtin.id);
  }
  for (const row of byId.values()) {
    if (row.enabled && row.poster_key && row.video_key) doors.push(doorRowToJson(row));
  }
  const sections = env.DB ? await readSections(env) : defaultSections();
  return json({ doors, sections }, 200, { 'cache-control': 'public, max-age=60' });
}

async function serveDoorMedia(request, env) {
  const file = decodeURIComponent(new URL(request.url).pathname.slice('/door-media/'.length));
  if (!/^(?:thumbs\/)?[a-z0-9][a-z0-9-]{0,30}\.(png|jpg|webp|mp4)$/.test(file)) return new Response('Not found', { status: 404 });
  const object = await env.MEDIA.get(`doors/${file}`);
  if (!object?.body) return new Response('Not found', { status: 404 });
  const types = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4' };
  return new Response(object.body, {
    headers: {
      'content-type': types[file.split('.').pop()] || 'application/octet-stream',
      'content-length': String(object.size),
      'cache-control': 'public, max-age=3600',
      etag: object.httpEtag,
      'x-content-type-options': 'nosniff'
    }
  });
}

function isValidProcessedWav(buffer) {
  const view = new DataView(buffer);
  const text = (offset, length) => String.fromCharCode(...new Uint8Array(buffer, offset, length));
  if (text(0, 4) !== 'RIFF' || text(8, 4) !== 'WAVE') return false;

  let offset = 12;
  let format = null;
  let dataBytes = 0;
  while (offset + 8 <= buffer.byteLength) {
    const id = text(offset, 4);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > buffer.byteLength) return false;
    if (id === 'fmt ' && size >= 16) {
      format = {
        encoding: view.getUint16(start, true),
        channels: view.getUint16(start + 2, true),
        sampleRate: view.getUint32(start + 4, true),
        byteRate: view.getUint32(start + 8, true),
        bits: view.getUint16(start + 14, true)
      };
    } else if (id === 'data') {
      dataBytes = size;
    }
    offset = start + size + (size % 2);
  }
  if (!format || !dataBytes || format.encoding !== 1 || format.channels !== 1 || format.bits !== 16) return false;
  if (format.sampleRate < 8000 || format.sampleRate > 48000 || format.byteRate !== format.sampleRate * 2) return false;
  return dataBytes / format.byteRate <= 30.05;
}

async function publishedResponse(slug, env) {
  const invitation = await env.DB.prepare('SELECT slug, published_at, edit_until, hosted_until, validity_months FROM invitations WHERE slug = ?').bind(slug).first();
  if (!invitation) return json({ error: 'Publishing is still being completed.' }, 409);
  return json({ url: guestUrl(env, slug), validityMonths: invitation.validity_months, editUntil: editingDeadline(invitation), hostedUntil: invitation.hosted_until });
}

async function sendPublishedEmail(env, recipient, invitationUrl, config, payment = {}) {
  const couple = `${escapeHtml(config.couple?.groom || '')} &amp; ${escapeHtml(config.couple?.bride || '')}`;
  const occasion = resolveOccasion(config);
  const amount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: payment.currency || 'INR' }).format((payment.amountPaise ?? getPrice(env)) / 100);
  const supportUrl = 'https://wa.me/918281583882';
  const months = payment.validityMonths === 12 ? 12 : 6;
  const period = `${months} months of unlimited editing and guaranteed hosting from publication`;
  const endDate = payment.includedUntil ? new Date(payment.includedUntil * 1000).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '';
  const policy = `Your purchase includes ${period}${endDate ? `, until ${endDate}` : ''}. Your guest link stays available after the included period; further hosting is not guaranteed. Sign in with your delivery email to edit. Your address stays fixed.`;
  await env.EMAIL.send({
    to: recipient,
    from: { email: env.EMAIL_FROM, name: 'Vowvel' },
    subject: 'Your Vowvel invitation is live',
    text: `Thank you for choosing Vowvel!\n\nYour invitation link (open or copy to share):\n${invitationUrl}\n\nPayment receipt: ${amount}. Payment ID: ${payment.paymentId || 'recorded'}. Your invitation for ${config.couple?.groom || ''} & ${config.couple?.bride || ''} is live: ${invitationUrl}. ${policy} Support: +91 82815 83882.`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0;padding:16px;background:#f8f5ef"><div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:28px;background:#fffdf8;color:#171512;border:1px solid #e8dfcb;border-radius:12px"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1px;text-transform:uppercase">Vowvel · Payment receipt</p><h1 style="font-family:Georgia,serif">${couple} is live</h1><p>Thank you for choosing Vowvel to be part of your celebration.</p><p>Your cinematic ${escapeHtml(occasion.label.toLowerCase())} invitation is ready to share.</p><p><a href="${escapeAttribute(invitationUrl)}" style="display:inline-block;background:#171512;color:#fff3cf;padding:12px 18px;text-decoration:none;border-radius:6px">Open invitation</a></p><div style="padding:16px;background:#f3eddf;border-radius:8px;margin:20px 0"><p style="margin:0 0 8px;font-size:12px;color:#6c665d">YOUR INVITATION LINK · COPY &amp; SHARE</p><a href="${escapeAttribute(invitationUrl)}" style="font-size:16px;line-height:1.6;color:#624810;word-break:break-all;overflow-wrap:anywhere">${escapeHtml(invitationUrl)}</a><p style="font-size:12px;color:#6c665d;margin:8px 0 0">Select the link to copy it, or press and hold it on your phone.</p></div><table style="width:100%;border-collapse:collapse;margin:22px 0;font-size:14px"><tr><td style="padding:8px;border-bottom:1px solid #ddd">Amount paid</td><td style="padding:8px;border-bottom:1px solid #ddd;text-align:right"><strong>${escapeHtml(amount)}</strong></td></tr><tr><td style="padding:8px;border-bottom:1px solid #ddd">Payment ID</td><td style="padding:8px;border-bottom:1px solid #ddd;text-align:right">${escapeHtml(payment.paymentId || 'Recorded')}</td></tr><tr><td style="padding:8px;border-bottom:1px solid #ddd">Order ID</td><td style="padding:8px;border-bottom:1px solid #ddd;text-align:right">${escapeHtml(payment.orderId || 'Recorded')}</td></tr></table><p style="font-size:13px;color:#6c665d">${escapeHtml(policy)} Keep this email for your records.</p><p style="font-size:13px;color:#6c665d">Support: <a href="${supportUrl}">WhatsApp +91 82815 83882</a> · <a href="https://www.vowvel.com/legal">Policies</a></p></div></body></html>`
  });
}

async function sendAdminUpdateEmail(env, recipient, invitationUrl, config, addressChanged) {
  const names = [config.couple?.groom, config.couple?.bride].filter(Boolean).join(' & ') || 'Your invitation';
  const subject = addressChanged ? 'Your Vowvel invitation has a new link' : 'Your Vowvel invitation was updated';
  const lead = addressChanged
    ? 'We updated your invitation address. Please use and share the new link below; the previous link will no longer open.'
    : 'The requested changes to your invitation are now live.';
  try {
    await env.EMAIL.send({
      to: recipient,
      from: { email: env.EMAIL_FROM, name: 'Vowvel' },
      subject,
      text: `${lead} ${names}: ${invitationUrl}. Support: +91 82815 83882.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1px;text-transform:uppercase">Vowvel · Invitation update</p><h1 style="font-family:Georgia,serif;font-weight:500">${escapeHtml(names)}</h1><p>${escapeHtml(lead)}</p><p><a href="${escapeAttribute(invitationUrl)}" style="display:inline-block;background:#171512;color:#fff3cf;padding:12px 18px;text-decoration:none;border-radius:6px">Open updated invitation</a></p><p style="font-size:13px;color:#6c665d">New link: ${escapeHtml(invitationUrl)}<br>Support: +91 82815 83882</p></div>`
    });
  } catch (error) {
    console.error(JSON.stringify({ event: 'admin_update_email_failed', message: error?.message }));
  }
}

async function sendInfluencerSaleEmail(env, draft) {
  const coupon = await env.DB.prepare("SELECT influencer_name, influencer_email FROM influencer_coupons WHERE code = ? AND coupon_type = 'partner'").bind(draft.coupon_code).first();
  if (!coupon || !isEmail(coupon.influencer_email)) return;
  const amount = formatInr(draft.amount_paise || 0, draft.currency);
  const commission = formatInr(draft.commission_paise || 0, draft.currency);
  const reference = String(draft.paypal_order_id || draft.razorpay_order_id || draft.id).slice(-12);
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: 'Vowvel' },
    to: [{ email: coupon.influencer_email, name: coupon.influencer_name }],
    subject: `New sale with ${draft.coupon_code} · ${commission} commission`,
    text: `A customer completed an Vowvel purchase using ${draft.coupon_code}. Sale: ${amount}. Commission earned: ${commission}. Anonymous order reference: ${reference}. This sale will appear in your month-end statement.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1px;text-transform:uppercase">Vowvel partner update</p><h1 style="font-family:Georgia,serif">You made a sale</h1><p>A customer purchased an invitation using <strong>${escapeHtml(draft.coupon_code)}</strong>.</p><table style="width:100%;border-collapse:collapse;margin:22px 0"><tr><td style="padding:9px;border-bottom:1px solid #ddd">Sale</td><td style="padding:9px;border-bottom:1px solid #ddd;text-align:right">${escapeHtml(amount)}</td></tr><tr><td style="padding:9px;border-bottom:1px solid #ddd">Commission earned</td><td style="padding:9px;border-bottom:1px solid #ddd;text-align:right"><strong>${escapeHtml(commission)}</strong></td></tr><tr><td style="padding:9px;border-bottom:1px solid #ddd">Order reference</td><td style="padding:9px;border-bottom:1px solid #ddd;text-align:right">${escapeHtml(reference)}</td></tr></table><p style="font-size:13px;color:#6c665d">No customer identity is shared. This sale will appear in your month-end statement.</p></div>`
  });
}

async function partnerContact(env, code) {
  const coupon = await env.DB.prepare("SELECT influencer_name, influencer_email FROM influencer_coupons WHERE code = ? AND coupon_type = 'partner'").bind(code).first();
  return coupon && isEmail(coupon.influencer_email) ? coupon : null;
}

// Tells the partner a refunded sale reversed its commission.
async function sendPartnerRefundEmail(env, code, slug) {
  if (!env.EMAIL || !env.EMAIL_FROM) return;
  const partner = await partnerContact(env, code);
  if (!partner) return;
  const sale = await env.DB.prepare('SELECT COALESCE(paypal_order_id, razorpay_order_id) AS order_id, amount_paise, commission_paise, currency FROM invitations WHERE slug = ?').bind(slug).first();
  if (!sale || !Number(sale.commission_paise)) return;
  const reference = String(sale.order_id || '').slice(-12) || 'Recorded';
  await sendDisputeEmail(env, partner.influencer_email, `A sale with ${code} was refunded`, [
    `Hi ${partner.influencer_name || 'there'},`,
    `A customer who used your code ${code} was refunded, so the commission for that sale has been reversed.`,
    `Sale: ${formatInr(sale.amount_paise || 0, sale.currency)}\nCommission reversed: ${formatInr(sale.commission_paise || 0, sale.currency)}\nOrder reference: ${reference}`,
    'If this commission was already paid out, it is deducted from your next payout. You can see it in your partner dashboard, and reply there under "Report a problem" if something looks wrong.'
  ]);
}

// Tells the partner a monthly payout was sent.
async function sendPartnerPayoutEmail(env, code, period, currency, amountPaise, reference) {
  if (!env.EMAIL || !env.EMAIL_FROM) return;
  const partner = await partnerContact(env, code);
  if (!partner) return;
  const [year, month] = period.split('-').map(Number);
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  await sendDisputeEmail(env, partner.influencer_email, `Your Vowvel payout for ${monthName} was sent`, [
    `Hi ${partner.influencer_name || 'there'},`,
    `We sent your partner payout for ${monthName}.`,
    `Amount: ${formatInr(amountPaise, currency)}${reference ? `\nPayment reference: ${reference}` : ''}`,
    'It can take a little while to show in your account. If it has not arrived within 2 days, use "Report a problem" in your partner dashboard.'
  ]);
}

async function sendMonthlyInfluencerReports(env) {
  if (!env.EMAIL || !env.EMAIL_FROM) return;
  const now = new Date();
  const indiaNow = new Date(now.getTime() + 330 * 60 * 1000);
  const year = indiaNow.getUTCFullYear();
  const month = indiaNow.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  if (indiaNow.getUTCDate() !== lastDay || indiaNow.getUTCHours() < 23) return;
  const period = `${year}-${String(month + 1).padStart(2, '0')}`;
  const coupons = await env.DB.prepare(`SELECT c.* FROM influencer_coupons c WHERE c.coupon_type = 'partner' AND EXISTS (
    SELECT 1 FROM invitations i WHERE i.coupon_code = c.code AND (
      strftime('%Y-%m', i.published_at + 19800, 'unixepoch') = ? OR
      strftime('%Y-%m', i.refund_updated_at + 19800, 'unixepoch') = ?
    ))`).bind(period, period).all();
  for (const coupon of coupons.results) {
    const reserved = await env.DB.prepare('INSERT OR IGNORE INTO influencer_monthly_reports (coupon_code, period, sent_at) VALUES (?, ?, 0)').bind(coupon.code, period).run();
    if (!reserved.meta.changes) continue;
    try {
      await sendInfluencerStatement(env, coupon, period);
    } catch (error) {
      await env.DB.prepare('DELETE FROM influencer_monthly_reports WHERE coupon_code = ? AND period = ? AND sent_at = 0').bind(coupon.code, period).run();
      console.error(JSON.stringify({ event: 'influencer_report_failed', couponCode: coupon.code, period, message: error?.message }));
    }
  }
}

function indiaMonthBounds(period) {
  const [year, monthNumber] = period.split('-').map(Number);
  const month = monthNumber - 1;
  return {
    start: Math.floor(Date.UTC(year, month, 1) / 1000) - 330 * 60,
    end: Math.floor(Date.UTC(year, month + 1, 1) / 1000) - 330 * 60
  };
}

async function sendInfluencerStatement(env, coupon, period) {
  if (!env.EMAIL || !env.EMAIL_FROM || !isEmail(coupon.influencer_email)) throw new Error('Influencer email service is not configured.');
  const { start, end } = indiaMonthBounds(period);
  const [sales, refunds] = await Promise.all([
    env.DB.prepare(`SELECT currency, COALESCE(paypal_order_id, razorpay_order_id) AS razorpay_order_id, amount_paise, commission_paise, published_at FROM invitations
      WHERE coupon_code = ? AND published_at >= ? AND published_at < ? ORDER BY published_at`).bind(coupon.code, start, end).all(),
    env.DB.prepare(`SELECT currency, COALESCE(paypal_order_id, razorpay_order_id) AS razorpay_order_id, amount_paise, commission_paise, refund_status, refund_updated_at FROM invitations
      WHERE coupon_code = ? AND refund_updated_at >= ? AND refund_updated_at < ? AND refund_status IN ('approved','processed') ORDER BY refund_updated_at`).bind(coupon.code, start, end).all()
  ]);
  const totals = ['INR', 'USD'].map(currency => {
    const sum = rows => rows.filter(row => (row.currency || 'INR') === currency).reduce((total, row) => total + Number(row.commission_paise || 0), 0);
    return { currency, sales: sum(sales.results), refunds: sum(refunds.results) };
  });
  const saleCommission = totals.map(t => formatInr(t.sales, t.currency)).join(' + ');
  const reversedCommission = totals.map(t => formatInr(t.refunds, t.currency)).join(' + ');
  const netCommission = totals.map(t => formatInr(Math.max(0, t.sales - t.refunds), t.currency)).join(' + ');
  const saleRows = sales.results.length ? sales.results.map((row) => `<tr><td>${formatIndiaDate(row.published_at)}</td><td>${escapeHtml(String(row.razorpay_order_id || '').slice(-12))}</td><td>${formatInr(row.amount_paise, row.currency)}</td><td>${formatInr(row.commission_paise, row.currency)}</td></tr>`).join('') : '<tr><td colspan="4">No successful sales this month</td></tr>';
  const refundRows = refunds.results.length ? refunds.results.map((row) => `<tr><td>${formatIndiaDate(row.refund_updated_at)}</td><td>${escapeHtml(String(row.razorpay_order_id || '').slice(-12))}</td><td>${formatInr(row.amount_paise, row.currency)}</td><td>${escapeHtml(row.refund_status)}</td></tr>`).join('') : '<tr><td colspan="4">No refunds this month</td></tr>';
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: 'Vowvel' },
    to: [{ email: coupon.influencer_email, name: coupon.influencer_name }],
    subject: `Vowvel ${period} statement · ${netCommission}`,
    text: `Coupon ${coupon.code}. Successful sales: ${sales.results.length}. Refunds: ${refunds.results.length}. Commission from sales: ${saleCommission}. Commission reversed for refunds: ${reversedCommission}. Net commission: ${netCommission}. Commission is calculated on the amount paid after the customer discount.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:680px;margin:auto;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1px;text-transform:uppercase">Vowvel partner statement</p><h1 style="font-family:Georgia,serif">${period} statement</h1><p>Coupon: <strong>${escapeHtml(coupon.code)}</strong></p><p>Net commission: <strong>${netCommission}</strong></p><h2>Successful sales</h2><table style="width:100%;border-collapse:collapse"><tr><th>Date</th><th>Reference</th><th>Sale</th><th>Commission</th></tr>${saleRows}</table><h2>Refunds</h2><table style="width:100%;border-collapse:collapse"><tr><th>Date</th><th>Reference</th><th>Amount</th><th>Status</th></tr>${refundRows}</table><p style="font-size:13px;color:#6c665d">Commission from sales: ${saleCommission} · Reversed for refunds: ${reversedCommission}</p><p style="font-size:12px;color:#6c665d">Commission is calculated on the amount paid after the customer discount.</p></div>`
  });
  await env.DB.prepare(`INSERT INTO influencer_monthly_reports (coupon_code, period, sent_at) VALUES (?, ?, unixepoch())
    ON CONFLICT(coupon_code, period) DO UPDATE SET sent_at = unixepoch()`).bind(coupon.code, period).run();
  return { sales: sales.results.length, refunds: refunds.results.length, netCommission };
}

function formatInr(amountPaise, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: currency || 'INR' }).format(Number(amountPaise || 0) / 100);
}

function formatIndiaDate(timestamp) {
  return new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }).format(new Date(Number(timestamp) * 1000));
}

async function requestLoginCode(request, env) {
  if (!env.AUTH_PEPPER || !env.EMAIL || !env.EMAIL_FROM) {
    return json({ error: 'Email sign-in is being activated. You can still save on this device.' }, 503);
  }
  if (!(await enforceAbuseLimit(request, env, 'customer-otp', 10, 60 * 60))) return json({ error: 'Too many sign-in requests from this connection. Try again later.' }, 429);
  const body = await readJson(request, 2048);
  const email = String(body?.email || '').trim().toLowerCase();
  if (!isEmail(email)) return json({ error: 'Enter a valid email address.' }, 400);

  const recent = await env.DB.prepare(`
    SELECT created_at FROM login_codes WHERE email = ? AND created_at > unixepoch() - 3600
    ORDER BY created_at DESC LIMIT 6
  `).bind(email).all();
  if (recent.results[0]?.created_at > Math.floor(Date.now() / 1000) - 60) {
    return json({ error: 'Please wait one minute before requesting another code.' }, 429);
  }
  if (recent.results.length >= 5) return json({ error: 'Too many codes requested. Try again in an hour.' }, 429);

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const codeHash = await sha256(`${env.AUTH_PEPPER}:${email}:${code}`);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare('UPDATE login_codes SET consumed_at = unixepoch() WHERE email = ? AND consumed_at IS NULL').bind(email),
    env.DB.prepare('INSERT INTO login_codes (id, email, code_hash, expires_at) VALUES (?, ?, ?, unixepoch() + ?)')
      .bind(id, email, codeHash, OTP_TTL_SECONDS)
  ]);

  try {
    await env.EMAIL.send({
      to: email,
      from: { email: env.EMAIL_FROM, name: 'Vowvel' },
      subject: `${code} is your Vowvel sign-in code`,
      text: `Your Vowvel sign-in code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.`,
      html: otpEmailHtml(code)
    });
  } catch (error) {
    await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(id).run();
    console.error(JSON.stringify({ event: 'otp_email_failed', message: error?.message }));
    return json({ error: 'The sign-in email could not be sent. Please try again shortly.' }, 503);
  }
  return json({ sent: true, expiresIn: OTP_TTL_SECONDS });
}

async function verifyLoginCode(request, env) {
  if (!env.AUTH_PEPPER) return json({ error: 'Email sign-in is not configured yet.' }, 503);
  const body = await readJson(request, 2048);
  const email = String(body?.email || '').trim().toLowerCase();
  const code = String(body?.code || '').trim();
  if (!isEmail(email) || !/^\d{6}$/.test(code)) return json({ error: 'Enter the 6-digit code from your email.' }, 400);

  const record = await env.DB.prepare(`
    SELECT id, code_hash, attempts, expires_at FROM login_codes
    WHERE email = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1
  `).bind(email).first();
  if (!record || record.expires_at <= Math.floor(Date.now() / 1000) || record.attempts >= 5) {
    return json({ error: 'That code has expired. Request a new one.' }, 401);
  }
  const suppliedHash = await sha256(`${env.AUTH_PEPPER}:${email}:${code}`);
  if (!(await safeEqual(suppliedHash, record.code_hash))) {
    await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?').bind(record.id).run();
    return json({ error: 'That code is not correct.' }, 401);
  }

  const consumed = await env.DB.prepare(`UPDATE login_codes SET consumed_at = unixepoch()
    WHERE id = ? AND consumed_at IS NULL AND attempts < 5 AND expires_at > unixepoch() RETURNING id`).bind(record.id).first();
  if (!consumed) return json({ error: 'Request a new sign-in code.' }, 401);
  const { client, token } = await startClientSession(env, email);
  return json({ client: { email: client.email } }, 200, { 'set-cookie': sessionCookie(token) });
}

// Finds or creates the customer for an email and opens a session. Same account whichever sign-in method is used.
async function startClientSession(env, email, extraStatements = []) {
  let client = await env.DB.prepare('SELECT id, email FROM clients WHERE email = ?').bind(email).first();
  if (!client) {
    client = { id: crypto.randomUUID(), email };
    await env.DB.prepare('INSERT INTO clients (id, email, last_login_at) VALUES (?, ?, unixepoch())').bind(client.id, email).run();
  } else {
    await env.DB.prepare('UPDATE clients SET last_login_at = unixepoch() WHERE id = ?').bind(client.id).run();
  }
  const token = randomToken();
  await env.DB.batch([
    ...extraStatements,
    env.DB.prepare('INSERT INTO client_sessions (token_hash, client_id, expires_at) VALUES (?, ?, unixepoch() + ?)').bind(await sha256(token), client.id, SESSION_TTL_SECONDS)
  ]);
  return { client, token };
}

async function logout(request, env) {
  const token = readCookie(request, '__Host-invitestory_session');
  if (token) await env.DB.prepare('DELETE FROM client_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ loggedOut: true }, 200, { 'set-cookie': sessionCookie('', 0) });
}

async function getCurrentClient(request, env) {
  const client = await resolveSession(request, env);
  return client ? json({ client: { email: client.email } }) : json({ client: null }, 401);
}

async function getLatestProject(request, env) {
  const client = await resolveSession(request, env);
  if (!client) return json({ error: 'Sign in to load cloud projects.' }, 401);
  const project = await env.DB.prepare(`
    SELECT id, title, slug, config_json, status, updated_at FROM projects
    WHERE client_id = ? ORDER BY updated_at DESC LIMIT 1
  `).bind(client.id).first();
  if (!project) return json({ project: null });
  return json({ project: { id: project.id, title: project.title, slug: project.slug, config: JSON.parse(project.config_json), status: project.status, updatedAt: project.updated_at } });
}

async function saveProject(request, env) {
  const client = await resolveSession(request, env);
  if (!client) return json({ error: 'Sign in to save this project to your account.' }, 401);
  const body = await readJson(request, MAX_CONFIG_BYTES + 2048);
  const config = await sanitiseConfig(body?.config, env);
  if (!config) return json({ error: 'The invitation details are invalid.' }, 400);
  const requestedId = String(body?.projectId || '').trim();
  const title = `${config.couple.groom || 'Untitled'} & ${config.couple.bride || 'Invitation'}`.slice(0, 140);
  const slug = body?.slug ? normaliseSlug(body.slug) : null;

  if (requestedId) {
    const existing = await env.DB.prepare('SELECT status FROM projects WHERE id = ? AND client_id = ?').bind(requestedId, client.id).first();
    if (existing?.status === 'published') return json({ error: 'Use Update live invitation to save corrections to a published invitation.' }, 409);
    const result = await env.DB.prepare(`
      UPDATE projects SET title = ?, slug = ?, config_json = ?, updated_at = unixepoch()
      WHERE id = ? AND client_id = ?
    `).bind(title, slug, JSON.stringify(config), requestedId, client.id).run();
    if (!result.meta.changes) return json({ error: 'Project not found.' }, 404);
    return json({ project: { id: requestedId, title, slug, config, status: 'draft' } });
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(`
    INSERT INTO projects (id, client_id, title, slug, config_json) VALUES (?, ?, ?, ?, ?)
  `).bind(id, client.id, title, slug, JSON.stringify(config)).run();
  return json({ project: { id, title, slug, config, status: 'draft' } }, 201);
}

async function resolveSession(request, env) {
  const token = readCookie(request, '__Host-invitestory_session');
  if (!token) return null;
  return env.DB.prepare(`
    SELECT clients.id, clients.email FROM client_sessions
    JOIN clients ON clients.id = client_sessions.client_id
    WHERE client_sessions.token_hash = ? AND client_sessions.expires_at > unixepoch()
  `).bind(await sha256(token)).first();
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return '';
}

function sessionCookie(token, maxAge = SESSION_TTL_SECONDS) {
  return `__Host-invitestory_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function otpEmailHtml(code) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:32px;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1.5px;text-transform:uppercase">Vowvel</p><h1 style="font-family:Georgia,serif;font-weight:500">Your sign-in code</h1><p>Enter this code to save and continue editing your invitation on any device.</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:28px 0">${code}</p><p style="font-size:13px;color:#6c665d">The code expires in 10 minutes. If you did not request it, you can safely ignore this email.</p></div>`;
}

function adminOtpEmailHtml(code) {
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:32px;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1.5px;text-transform:uppercase">Vowvel Admin</p><h1 style="font-family:Georgia,serif;font-weight:500">Your secure admin code</h1><p>Enter this code on the Vowvel admin sign-in screen.</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:28px 0">${code}</p><p style="font-size:13px;color:#6c665d">The code expires in 10 minutes and works once. If you did not request it, you can safely ignore this email.</p></div>`;
}

function maskEmail(email) {
  const [local, domain] = String(email).split('@');
  if (!local || !domain) return 'your administrator email';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'•'.repeat(Math.max(3, local.length - visible.length))}@${domain}`;
}

async function cleanExpiredDrafts(env) {
  let cleanedDrafts = 0;
  for (let batch = 0; batch < EXPIRED_DRAFT_CLEANUP_MAX_BATCHES; batch++) {
    const expired = await env.DB.prepare(`
      SELECT id, audio_key, og_image_key FROM drafts
      WHERE status = 'pending' AND expires_at <= unixepoch()
        AND payment_provider = 'razorpay' AND (razorpay_order_id IS NULL OR reconciliation_status = 'not_paid')
      ORDER BY expires_at ASC LIMIT ?
    `).bind(EXPIRED_DRAFT_CLEANUP_BATCH_SIZE).all();
    if (!expired.results.length) break;

    const keys = expired.results.flatMap((row) => [row.audio_key, row.og_image_key]).filter(Boolean);
    // Delete media first. If R2 fails, keep the D1 rows so the next cron run can retry.
    if (keys.length) await env.MEDIA.delete(keys);

    const ids = expired.results.map((row) => row.id);
    const placeholders = ids.map(() => '?').join(',');
    await env.DB.prepare(`
      DELETE FROM drafts
      WHERE id IN (${placeholders}) AND status = 'pending' AND expires_at <= unixepoch()
        AND payment_provider = 'razorpay' AND (razorpay_order_id IS NULL OR reconciliation_status = 'not_paid')
    `).bind(...ids).run();
    cleanedDrafts += ids.length;
    if (ids.length < EXPIRED_DRAFT_CLEANUP_BATCH_SIZE) break;
  }
  if (cleanedDrafts) console.log(JSON.stringify({ event: 'expired_drafts_cleaned', count: cleanedDrafts }));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM admin_login_codes WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM influencer_registrations WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM influencer_login_codes WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM client_sessions WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM influencer_sessions WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM manager_login_codes WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM manager_sessions WHERE expires_at <= unixepoch()'),
    env.DB.prepare('DELETE FROM preview_links WHERE expires_at < unixepoch() AND og_image_key IS NULL'),
    env.DB.prepare('DELETE FROM abuse_counters WHERE window_start < unixepoch() - 172800')
  ]);
}

// Expired previews can no longer be approved. Keep images used by active or paused links.
export async function cleanPreviewCards(env) {
  const { results } = await env.DB.prepare(`
    SELECT token, og_image_key, EXISTS (
      SELECT 1 FROM managed_invitations m WHERE m.og_image_key = p.og_image_key
    ) AS retained FROM preview_links p
    WHERE expires_at < unixepoch() AND og_image_key IS NOT NULL LIMIT 100
  `).all();
  if (!results?.length) return;
  const unused = results.filter(row => !row.retained).map(row => row.og_image_key);
  if (unused.length) await env.MEDIA.delete(unused);
  await env.DB.batch(results.map(row => env.DB.prepare('DELETE FROM preview_links WHERE token = ? AND expires_at < unixepoch()').bind(row.token)));
}

async function runScheduledMaintenance(env, ctx) {
  await reconcilePayPal(env, ctx);
  await reconcilePendingPayments(env, ctx, 100);
  if (amplitudeSalesAvailable(env)) {
    try {
      const recovery = await env.DB.prepare(`SELECT d.* FROM drafts d JOIN amplitude_checkout_context c ON c.draft_id = d.id
        WHERE d.status = 'paid' AND d.payment_provider = 'razorpay' AND c.expires_at > ?
        AND NOT EXISTS (SELECT 1 FROM amplitude_sales_outbox o WHERE o.draft_id = d.id) LIMIT 10`).bind(Date.now()).all();
      for (const draft of recovery.results || []) await verifyRazorpayAnalytics(env, draft, draft.payment_id);
    } catch { console.warn(JSON.stringify({event: 'amplitude_sales_failed', category: 'recovery'})); }
    await drainAmplitudeSales(env);
  }
  if (accountReady(env)) await retryReceipts(env, sendPublishedEmail);
  await cleanExpiredDrafts(env);
  await cleanPreviewCards(env);
  await sendMonthlyInfluencerReports(env);
}

async function reconcilePendingPayments(env, ctx, limit = 50) {
  if ((env.PROJECT_MODE === 'publishing' && !env.RAZORPAY_KEY_ID?.startsWith('rzp_live_')) || !env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) return { checked: 0, recovered: 0, unavailable: true };
  const pending = await env.DB.prepare(`
    SELECT * FROM drafts
    WHERE status = 'pending' AND razorpay_order_id IS NOT NULL AND (
      expires_at <= unixepoch() OR (created_at < unixepoch() - 300 AND last_reconciled_at IS NULL))
    ORDER BY expires_at ASC LIMIT ?
  `).bind(limit).all();
  let recovered = 0;
  let notPaid = 0;
  let errors = 0;
  for (const draft of pending.results || []) {
    try {
      const response = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(draft.razorpay_order_id)}/payments`, {
        headers: { Authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`)}` },
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) throw new Error(`Razorpay reconciliation returned ${response.status}`);
      const payments = await response.json();
      const captured = (payments.items || []).find((payment) => matchesCapture(draft, payment));
      if (captured) {
        await queueAmplitudePurchase(env, draft, {status: captured.status, orderId: captured.order_id,
          amount: captured.amount, currency: captured.currency, time: Date.now()});
        ctx.waitUntil(drainAmplitudeSales(env));
        const result = await publishDraft(draft, captured.id, env, ctx);
        if (result.ok) recovered += 1;
        else errors += 1;
      } else if (Array.isArray(payments.items) && !payments.items.some(p => ['authorized', 'captured'].includes(p.status))) {
        if (draft.expires_at > Math.floor(Date.now() / 1000)) {
          await env.DB.prepare("UPDATE drafts SET last_reconciled_at = unixepoch() WHERE id = ? AND status = 'pending'").bind(draft.id).run();
          continue;
        }
        await env.DB.prepare("UPDATE drafts SET last_reconciled_at = unixepoch(), reconciliation_status = 'not_paid' WHERE id = ? AND status = 'pending'").bind(draft.id).run();
        notPaid += 1;
      }
    } catch (error) {
      errors += 1;
      console.error(JSON.stringify({ event: 'payment_reconciliation_failed', orderId: draft.razorpay_order_id, message: error?.message }));
    }
  }
  if (pending.results?.length) console.log(JSON.stringify({ event: 'payment_reconciliation_complete', checked: pending.results.length, recovered, notPaid, errors }));
  return { checked: pending.results?.length || 0, recovered, notPaid, errors };
}

async function deleteExpiredSlug(slug, env) {
  const draft = await env.DB.prepare(`
    SELECT id, audio_key, og_image_key FROM drafts
    WHERE slug = ? AND status = 'pending' AND expires_at <= unixepoch()
      AND payment_provider = 'razorpay' AND (razorpay_order_id IS NULL OR reconciliation_status = 'not_paid')
  `).bind(slug).first();
  if (!draft) return;
  const keys = [draft.audio_key, draft.og_image_key].filter(Boolean);
  if (keys.length) await env.MEDIA.delete(keys);
  await env.DB.prepare('DELETE FROM drafts WHERE id = ?').bind(draft.id).run();
}

async function getSelectableDoorIds(env) {
  const rows = await env.DB.prepare('SELECT id, enabled, poster_key, video_key FROM admin_doors').all();
  const overrides = new Map(rows.results.map((row) => [row.id, row]));
  const ids = [];
  for (const door of BUILTIN_DOORS) {
    const override = overrides.get(door.id);
    if (!override || override.enabled) ids.push(door.id);
    overrides.delete(door.id);
  }
  for (const row of overrides.values()) {
    if (row.enabled && row.poster_key && row.video_key) ids.push(row.id);
  }
  return ids;
}

async function sanitiseConfig(input, env) {
  if (!input || typeof input !== 'object') return null;
  const text = (value, max = 120) => String(value || '').trim().slice(0, max);
  const venuePhoto = validVenuePhoto(input.event?.venuePhoto);
  if (input.event?.venuePhoto && !venuePhoto) return null;
  const selectableDoors = await getSelectableDoorIds(env);
  const requestedDoor = String(input.doorStyleId || '');
  const door = selectableDoors.includes(requestedDoor) ? requestedDoor : (selectableDoors[0] || '1');
  const theme = ['champagne', 'rosegold', 'emerald', 'sapphire', 'ruby'].includes(input.theme) ? input.theme : 'champagne';
  const itinerary = Array.isArray(input.event?.itinerary) ? input.event.itinerary.slice(0, MAX_ITINERARY_EVENTS) : [];
  return {
    doorStyleId: door,
    theme,
    // Invitations saved before styles existed have no layout and stay 'classic'.
    layout: savedLayout(input.layout),
    opening: { tapTitle: text(input.opening?.tapTitle, 30), tapSubtitle: text(input.opening?.tapSubtitle, 60) },
    couple: { groom: text(input.couple?.groom, 60), bride: text(input.couple?.bride, 60), connector: text(input.couple?.connector, 8) },
    headerInvocation: text(input.headerInvocation),
    greetingSubtitle: text(input.greetingSubtitle),
    invitationTagline: text(input.invitationTagline, 240),
    event: {
      occasionType: OCCASION_LABELS[String(input.event?.occasionType || '').toLowerCase()] ? String(input.event.occasionType).toLowerCase() : resolveOccasion(input).type,
      occasionLabel: text(input.event?.occasionLabel || resolveOccasion(input).label, 40),
      dateNum: text(input.event?.dateNum, 2), month: text(input.event?.month, 14), year: text(input.event?.year, 4),
      dayOfWeek: text(input.event?.dayOfWeek, 12), time: text(input.event?.time, 60), venueName: text(input.event?.venueName),
      ...(venuePhoto && { venuePhoto }),
      locationAddress: text(input.event?.locationAddress, 240), mapUrl: sanitiseGoogleMapsUrl(input.event?.mapUrl),
      valetGate: text(input.event?.valetGate, 160),
      revealButtonLabel: text(input.event?.revealButtonLabel, 60),
      itineraryTitle: text(input.event?.itineraryTitle, 60),
      itinerary: itinerary.map((event) => ({
        ...(eventIconKey(event?.icon) && { icon: event.icon }),
        time: text(event?.time, 20), title: text(event?.title, 80), description: text(event?.description, 140)
      })),
      dressCode: text(input.event?.dressCode, 80),
      dietaryNotes: text(input.event?.dietaryNotes, 240),
      guestNotes: guestNotes(input.event),
      showGuestNote: input.event?.showGuestNote === true,
      rsvpPhone: text(input.event?.rsvpPhone, 24)
    },
    closing: { quote: text(input.closing?.quote, 280), attribution: text(input.closing?.attribution, 100) },
    actions: {
      calendarLabel: text(input.actions?.calendarLabel, 30), locationLabel: text(input.actions?.locationLabel, 30),
      replyStyle: savedReplyStyle(input.actions?.replyStyle),
      rsvpLabel: text(input.actions?.rsvpLabel, 30), replayLabel: text(input.actions?.replayLabel, 40)
    },
    media: { audioTrackId: findWeddingTrack(input.media?.audioTrackId)?.id || null, hasCustomAudio: !findWeddingTrack(input.media?.audioTrackId) && Boolean(input.media?.hasCustomAudio) },
    sections: input.sections && typeof input.sections === 'object'
      ? Object.fromEntries(
          SECTION_DEFINITIONS.map(([key]) => [key, typeof input.sections[key] === 'boolean' ? input.sections[key] : true])
        )
      : undefined
  };
}

function sanitiseGoogleMapsUrl(value) {
  const raw = String(value || '').trim().slice(0, 500);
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

function resolveSlug(url, env) {
  const explicit = env.PROJECT_MODE !== 'publishing' && url.searchParams.get('invite');
  if (explicit) return normaliseSlug(explicit);
  const root = String(env.PUBLIC_ROOT_DOMAIN || '').toLowerCase();
  const host = url.hostname.toLowerCase();
  if (!root || !host.endsWith(`.${root}`)) return '';
  const prefix = host.slice(0, -(root.length + 1));
  return prefix.includes('.') ? '' : normaliseSlug(prefix);
}

function normaliseSlug(value) {
  return String(value || '').toLowerCase().trim().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, 40);
}

function normaliseCouponCode(value) {
  const code = String(value || '').toUpperCase().trim().replace(/[^A-Z0-9_-]+/g, '').slice(0, 24);
  return /^[A-Z0-9][A-Z0-9_-]{2,23}$/.test(code) ? code : '';
}



function isEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function getPrice(env) {
  const amount = Number.parseInt(env.INVITATION_PRICE_PAISE || '199900', 10);
  return Number.isFinite(amount) && amount >= 100 ? amount : 199900;
}

async function readJson(request, maxBytes) {
  try {
    const text = await readBodyText(request, maxBytes);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

async function readBodyText(request, maxBytes) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > maxBytes || !request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function readBodyBytes(request, maxBytes) {
  if (!request.body) return null;
  const declaredLength = request.headers.get('content-length');
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (!Number.isFinite(parsedLength) || parsedLength < 0 || parsedLength > maxBytes) return null;
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel('Upload exceeds the allowed size.').catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes.buffer;
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function hashClientIp(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  return hmacHex(env.AUTH_PEPPER || 'invitestory-unconfigured-pepper', `ip:${ip}`);
}

async function enforceAbuseLimit(request, env, scope, limit, windowSeconds) {
  const actorHash = await hashClientIp(request, env);
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / windowSeconds) * windowSeconds;
  const row = await env.DB.prepare(`
    INSERT INTO abuse_counters (scope, actor_hash, window_start, request_count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(scope, actor_hash, window_start)
    DO UPDATE SET request_count = request_count + 1
    RETURNING request_count
  `).bind(scope, actorHash, windowStart).first();
  return Number(row?.request_count || 0) <= limit;
}

async function hmacHex(secret, value) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function safeEqual(left, right) {
  const a = new TextEncoder().encode(String(left));
  const b = new TextEncoder().encode(String(right));
  if (a.byteLength !== b.byteLength) return false;
  const key = await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const [aMac, bMac] = await Promise.all([crypto.subtle.sign('HMAC', key, a), crypto.subtle.sign('HMAC', key, b)]);
  const av = new Uint8Array(aMac);
  const bv = new Uint8Array(bMac);
  let diff = 0;
  for (let i = 0; i < av.length; i += 1) diff |= av[i] ^ bv[i];
  return diff === 0;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function escapeAttribute(value) {
  return escapeHtml(value);
}


async function listOwnedInvitations(request, env) {
  const client = await resolveSession(request, env);
  if (!client) return json({ error: 'Sign in using your delivery email to make corrections.' }, 401);
  const rows = await env.DB.prepare(`SELECT slug, config_json, audio_key, published_at, edit_until, hosted_until, validity_months
    FROM invitations WHERE (client_id = ? OR email = ?) AND lifecycle_status = 'active'
    ORDER BY published_at DESC LIMIT 100`).bind(client.id, client.email).all();
  return json({ invitations: rows.results.map((row) => {
    const config = JSON.parse(row.config_json);
    if (row.audio_key) config.media = { ...config.media, audioUrl: `/media/${row.slug}/soundtrack` };
    return { slug: row.slug, config, editUntil: editingDeadline(row), hostedUntil: row.hosted_until, validityMonths: row.validity_months };
  }) }, 200, { 'cache-control': 'no-store' });
}

async function correctInvitation(request, env) {
  const client = await resolveSession(request, env);
  if (!client) return json({ error: 'Sign in using your delivery email to make corrections.' }, 401);
  const slug = new URL(request.url).pathname.split('/').pop();
  const invitation = await env.DB.prepare(`SELECT * FROM invitations
    WHERE slug = ? AND (client_id = ? OR email = ?) AND lifecycle_status = 'active'`)
    .bind(slug, client.id, client.email).first();
  if (!invitation) return json({ error: 'Invitation not found.' }, 404);
  const deadline = editingDeadline(invitation);
  if (deadline <= Math.floor(Date.now() / 1000)) return json({ error: 'Your included editing period has ended. Your guest link still works.' }, 403);
  // Bound the complete multipart body before parsing it.
  const bytes = await readBodyBytes(request, MAX_AUDIO_BYTES + MAX_SHARE_IMAGE_BYTES + MAX_CONFIG_BYTES + 8192);
  if (!bytes) return json({ error: 'The correction upload is too large.' }, 413);
  let form;
  try { form = await new Response(bytes, { headers: { 'content-type': request.headers.get('content-type') || '' } }).formData(); }
  catch { return json({ error: 'Invalid correction upload.' }, 400); }
  let input;
  try { input = JSON.parse(String(form.get('config'))); } catch { return json({ error: 'Invalid invitation details.' }, 400); }
  const config = await sanitiseConfig(input, env);
  if (!config) return json({ error: 'Invalid invitation details.' }, 400);
  const audio = form.get('audio');
  const image = form.get('image');
  let audioBytes = null;
  let imageBytes = null;
  if (audio) {
    if (typeof audio === 'string' || audio.size > MAX_AUDIO_BYTES) return json({ error: 'Invalid audio upload.' }, 422);
    audioBytes = await audio.arrayBuffer();
    if (!isValidProcessedWav(audioBytes)) return json({ error: 'Audio must be a processed clip of up to 30 seconds.' }, 422);
    if (!config.media.hasCustomAudio) return json({ error: 'Audio selection does not match the upload.' }, 400);
  }
  if (config.media.hasCustomAudio && !audioBytes && !invitation.audio_key) return json({ error: 'Upload your selected music before saving.' }, 400);
  if (image) {
    if (typeof image === 'string' || image.size > MAX_SHARE_IMAGE_BYTES) return json({ error: 'Invalid preview image.' }, 422);
    imageBytes = await image.arrayBuffer();
    if (!isValidSharePng(imageBytes)) return json({ error: 'Invalid preview image.' }, 422);
  }
  const prefix = `corrections/${slug}/${crypto.randomUUID()}`;
  const newKeys = [];
  const audioKey = audioBytes ? `${prefix}.wav` : config.media.hasCustomAudio ? invitation.audio_key : null;
  const imageKey = imageBytes ? `${prefix}.png` : null;
  try {
    if (audioBytes) { newKeys.push(audioKey); await env.MEDIA.put(audioKey, audioBytes, { httpMetadata: { contentType: 'audio/wav' } }); }
    if (imageBytes) { newKeys.push(imageKey); await env.MEDIA.put(imageKey, imageBytes, { httpMetadata: { contentType: 'image/png' } }); }
    // Recheck the deadline in the write itself, so an upload cannot extend the correction window.
    const result = await env.DB.prepare(`UPDATE invitations SET config_json = ?, audio_key = ?, og_image_key = ?
      WHERE slug = ? AND (client_id = ? OR email = ?) AND lifecycle_status = 'active'
      AND ? > unixepoch()`)
      .bind(JSON.stringify(config), audioKey, imageKey, slug, client.id, client.email, deadline).run();
    if (!result.meta.changes) {
      if (newKeys.length) await env.MEDIA.delete(newKeys);
      return json({ error: 'The correction window ended. Your live invitation was not changed.' }, 403);
    }
  } catch (error) {
    if (newKeys.length) await env.MEDIA.delete(newKeys);
    throw error;
  }
  return json({ updated: true, url: guestUrl(env, slug), editUntil: deadline }, 200, { 'cache-control': 'no-store' });
}

async function authorisedPayPalDraft(request, env) {
  const body = await readJson(request, 4096);
  const draft = body?.draftId ? await env.DB.prepare('SELECT * FROM drafts WHERE id = ?').bind(String(body.draftId)).first() : null;
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
  if (!draft || draft.payment_provider !== 'paypal' || !token || !(await safeEqual(await sha256(token), draft.upload_token_hash))) return null;
  return draft;
}

async function startPayPal(request, env) {
  if (!paypalConfigured(env)) return json({ error: 'PayPal is temporarily unavailable.' }, 503);
  if (!(await enforceAbuseLimit(request, env, 'paypal-start', 15, 3600))) return json({ error: 'Too many checkout attempts. Try again later.' }, 429);
  const draft = await authorisedPayPalDraft(request, env);
  if (!draft) return json({ error: 'Checkout is not authorised.' }, 401);
  if (draft.status !== 'pending' || draft.expires_at <= Math.floor(Date.now() / 1000)) return json({ error: 'This checkout has expired. Contact support if you already paid.' }, 410);
  const config = JSON.parse(draft.config_json);
  if (config.media?.hasCustomAudio && !draft.audio_key) return json({ error: 'Please finish uploading your music before paying.' }, 409);
  // URLs use a configured origin, never a caller-provided redirect URL.
  const origin = env.PAYPAL_ENVIRONMENT === 'sandbox' && env.PAYPAL_RETURN_ORIGIN
    ? env.PAYPAL_RETURN_ORIGIN : `https://${env.STUDIO_HOST || `diy.${env.PUBLIC_ROOT_DOMAIN}`}`;
  const order = draft.paypal_order_id ? await getPayPalOrder(env, draft.paypal_order_id) : await paypalApi(env, '/v2/checkout/orders', {
    method: 'POST', requestId: `order-${draft.id}`, body: {
      intent: 'CAPTURE', purchase_units: [{ reference_id: draft.id, custom_id: draft.id,
        description: 'Vowvel hosted digital invitation', amount: { currency_code: 'USD', value: (draft.amount_paise / 100).toFixed(2) } }],
      payment_source: { paypal: { experience_context: { brand_name: 'Vowvel', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW',
        return_url: `${origin}/?paypal=return&draft=${encodeURIComponent(draft.id)}`,
        cancel_url: `${origin}/?paypal=cancel&draft=${encodeURIComponent(draft.id)}` } } }
    }
  });
  if (!order.id) throw new Error('PayPal did not return an order.');
  await env.DB.prepare('UPDATE drafts SET paypal_order_id = ? WHERE id = ?').bind(order.id, draft.id).run();
  const approval = order.links?.find(link => ['payer-action', 'approve'].includes(link.rel))?.href;
  const approvalUrl = approval ? new URL(approval) : null;
  if (!approvalUrl || approvalUrl.protocol !== 'https:' || !['www.paypal.com', 'www.sandbox.paypal.com'].includes(approvalUrl.hostname)) return json({ error: 'PayPal approval is unavailable. Retry verification if you already approved payment.' }, 409);
  return json({ approvalUrl: approvalUrl.href, orderId: order.id });
}

async function publishCapturedPayPal(draft, order, env, ctx) {
  const capture = completedCapture(order, draft);
  if (!capture) return json({ error: 'PayPal has not confirmed the expected payment. No invitation has been published. Retry verification or contact support.' }, 409);
  // A verified order can publish only its own stored draft and price snapshot.
  const existing = await env.DB.prepare('SELECT payment_id FROM invitations WHERE slug = ?').bind(draft.slug).first();
  if (existing && existing.payment_id !== capture.id) return json({ error: 'This invitation address needs support review. Please keep your PayPal payment reference.' }, 409);
  await queueAmplitudePurchase(env, draft, {status: 'captured', orderId: order.id,
    amount: draft.amount_paise, currency: capture.amount.currency_code, time: Date.now()});
  ctx.waitUntil(drainAmplitudeSales(env));
  return publishDraft(draft, capture.id, env, ctx);
}

async function finishPayPal(request, env, ctx) {
  if (!paypalConfigured(env)) return json({ error: 'PayPal is temporarily unavailable.' }, 503);
  if (!(await enforceAbuseLimit(request, env, 'paypal-capture', 30, 3600))) return json({ error: 'Too many verification attempts. Try again later.' }, 429);
  const draft = await authorisedPayPalDraft(request, env);
  if (!draft || !draft.paypal_order_id) return json({ error: 'Checkout is not authorised.' }, 401);
  if (draft.status === 'paid') return publishedResponse(draft.slug, env);
  return publishCapturedPayPal(draft, await capturePayPalOrder(env, draft), env, ctx);
}

async function paypalWebhook(request, env, ctx) {
  if (!paypalConfigured(env)) return json({ error: 'PayPal webhook is not configured.' }, 503);
  const event = await readJson(request, 128 * 1024);
  if (!event || !(await verifyPayPalWebhook(request, env, event))) return json({ error: 'Invalid PayPal webhook signature.' }, 401);
  if (!['CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.COMPLETED'].includes(event.event_type)) return json({ received: true });
  const orderId = event.event_type === 'CHECKOUT.ORDER.APPROVED' ? event.resource?.id : event.resource?.supplementary_data?.related_ids?.order_id;
  if (!orderId) return json({ received: true });
  const draft = await env.DB.prepare("SELECT * FROM drafts WHERE paypal_order_id = ? AND payment_provider = 'paypal'").bind(orderId).first();
  if (!draft || draft.status === 'paid') return json({ received: true });
  const result = await publishCapturedPayPal(draft, await capturePayPalOrder(env, draft), env, ctx);
  return result.ok ? json({ received: true }) : result;
}

async function reconcilePayPal(env, ctx) {
  if (!paypalConfigured(env)) return;
  const rows = await env.DB.prepare("SELECT * FROM drafts WHERE payment_provider = 'paypal' AND status = 'pending' AND paypal_order_id IS NOT NULL ORDER BY COALESCE(last_reconciled_at, 0), created_at LIMIT 50").all();
  for (const draft of rows.results) {
    try {
      const order = await capturePayPalOrder(env, draft);
      if (completedCapture(order, draft)) await publishCapturedPayPal(draft, order, env, ctx);
      await env.DB.prepare('UPDATE drafts SET last_reconciled_at = unixepoch() WHERE id = ?').bind(draft.id).run();
    } catch (error) {
      console.error(JSON.stringify({ event: 'paypal_reconciliation_failed', draftId: draft.id, message: error?.message }));
    }
  }
}

function reportCurrency(request) {
  return new URL(request.url).searchParams.get('currency') === 'USD' ? 'USD' : 'INR';
}

/* ================= Partner manager portal (/manager) ================= */
// The partner manager signs in with MANAGER_EMAIL and manages partner coupons, payouts and
// partner issues only. Promotions, sales and site settings stay admin-only. An admin session
// is also accepted here, so the admin can do everything the manager can.

const MANAGER_COOKIE = '__Host-invitestory_manager';
const MANAGER_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const NO_STORE = { 'cache-control': 'private, no-store' };
const DISPUTE_CATEGORIES = ['missing_sale', 'commission', 'payout', 'refund', 'account', 'other'];
const DISPUTE_STATUSES = ['open', 'in_review', 'resolved', 'rejected'];
const DISPUTE_CATEGORY_LABELS = { missing_sale: 'Missing sale', commission: 'Commission amount', payout: 'Payout', refund: 'Refund reversal', account: 'Account or code', other: 'Something else' };
const DISPUTE_STATUS_LABELS = { open: 'Open', in_review: 'In review', resolved: 'Resolved', rejected: 'Closed without change' };
const MAX_ACTIVE_DISPUTES_PER_PARTNER = 5;
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

function managerEmail(env) {
  return String(env.MANAGER_EMAIL || '').trim().toLowerCase();
}

function managerCookie(token, maxAge = MANAGER_SESSION_TTL_SECONDS) {
  return `${MANAGER_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

const managerDenied = () => json({ error: 'Manager sign-in required.' }, 401, NO_STORE);

// Returns { role, actor } for the signed-in manager (or admin), otherwise null.
// A manager session stops working as soon as MANAGER_EMAIL changes.
async function requireManager(request, env) {
  const token = readCookie(request, MANAGER_COOKIE);
  const configured = managerEmail(env);
  if (token && isEmail(configured)) {
    const session = await env.DB.prepare('SELECT email FROM manager_sessions WHERE token_hash = ? AND expires_at > unixepoch()')
      .bind(await sha256(token)).first();
    if (session && (await safeEqual(String(session.email).toLowerCase(), configured))) return { role: 'manager', actor: configured };
  }
  if (await resolveAdminSession(request, env)) return { role: 'admin', actor: 'admin' };
  return null;
}

function logManagerActivity(env, who, action, target = '', detail = '') {
  return env.DB.prepare('INSERT INTO manager_activity (actor, action, target, detail) VALUES (?, ?, ?, ?)')
    .bind(String(who?.actor || 'system').slice(0, 254), action, String(target).slice(0, 120), String(detail).slice(0, 500));
}

async function startManagerSession(env, email, extraStatements = []) {
  const token = randomToken();
  await env.DB.batch([
    ...extraStatements,
    env.DB.prepare('INSERT INTO manager_sessions (token_hash, email, expires_at) VALUES (?, ?, unixepoch() + ?)')
      .bind(await sha256(token), email, MANAGER_SESSION_TTL_SECONDS)
  ]);
  return token;
}

async function requestManagerLoginCode(request, env) {
  const email = managerEmail(env);
  if (!isEmail(email) || !env.AUTH_PEPPER || !env.EMAIL || !env.EMAIL_FROM) {
    return json({ error: 'Manager email sign-in is not configured yet.' }, 503);
  }
  if (!(await enforceAbuseLimit(request, env, 'manager-otp', 5, 60 * 60))) return json({ error: 'Too many sign-in requests. Try again later.' }, 429);
  const body = await readJson(request, 2048);
  const suppliedEmail = String(body?.email || '').trim().toLowerCase();
  const accepted = () => json({ sent: true, expiresIn: OTP_TTL_SECONDS });
  // Never disclose the configured address or whether an address is the manager.
  if (!isEmail(suppliedEmail) || !(await safeEqual(suppliedEmail, email))) return accepted();
  const recent = await env.DB.prepare(`SELECT created_at FROM manager_login_codes
    WHERE email = ? AND created_at > unixepoch() - 3600 ORDER BY created_at DESC LIMIT 6`).bind(email).all();
  const now = Math.floor(Date.now() / 1000);
  if (recent.results[0]?.created_at > now - 60) return json({ error: 'Please wait one minute before requesting another code.' }, 429);
  if (recent.results.length >= 5) return json({ error: 'Too many codes requested. Try again in an hour.' }, 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO manager_login_codes (id, email, code_hash, expires_at) VALUES (?, ?, ?, unixepoch() + ?)')
    .bind(id, email, await sha256(`${env.AUTH_PEPPER}:manager:${email}:${code}`), OTP_TTL_SECONDS).run();
  try {
    await env.EMAIL.send({
      to: email,
      from: { email: env.EMAIL_FROM, name: 'Vowvel' },
      subject: `${code} is your Vowvel partner manager code`,
      text: `Your Vowvel partner manager sign-in code is ${code}. It expires in 10 minutes. If you did not request it, ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;padding:32px;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1.5px;text-transform:uppercase">Vowvel Partner manager</p><h1 style="font-family:Georgia,serif;font-weight:500">Your sign-in code</h1><p>Enter this code on the partner manager sign-in screen.</p><p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:28px 0">${code}</p><p style="font-size:13px;color:#6c665d">The code expires in 10 minutes and works once. If you did not request it, you can safely ignore this email.</p></div>`
    });
  } catch (error) {
    await env.DB.prepare('DELETE FROM manager_login_codes WHERE id = ?').bind(id).run();
    console.error(JSON.stringify({ event: 'manager_otp_email_failed', message: error?.message }));
    return json({ error: 'The sign-in email could not be sent. Please try again shortly.' }, 503);
  }
  return accepted();
}

async function verifyManagerLoginCode(request, env) {
  const email = managerEmail(env);
  if (!isEmail(email) || !env.AUTH_PEPPER) return json({ error: 'Manager email sign-in is not configured yet.' }, 503);
  if (!(await enforceAbuseLimit(request, env, 'manager-verify', 20, 60 * 60))) return json({ error: 'Too many sign-in attempts. Try again later.' }, 429);
  const body = await readJson(request, 2048);
  const suppliedEmail = String(body?.email || '').trim().toLowerCase();
  if (!isEmail(suppliedEmail) || !(await safeEqual(suppliedEmail, email))) return json({ error: 'Unable to verify these sign-in details.' }, 401);
  const code = String(body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) return json({ error: 'Enter the 6-digit code from your email.' }, 400);
  const record = await env.DB.prepare(`SELECT id, code_hash, attempts, expires_at FROM manager_login_codes
    WHERE email = ? AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1`).bind(email).first();
  if (!record || record.expires_at <= Math.floor(Date.now() / 1000) || record.attempts >= 5) return json({ error: 'That code has expired. Request a new one.' }, 401);
  if (!(await safeEqual(await sha256(`${env.AUTH_PEPPER}:manager:${email}:${code}`), record.code_hash))) {
    await env.DB.prepare('UPDATE manager_login_codes SET attempts = attempts + 1 WHERE id = ?').bind(record.id).run();
    return json({ error: 'That code is not correct.' }, 401);
  }
  const token = await startManagerSession(env, email, [env.DB.prepare('UPDATE manager_login_codes SET consumed_at = unixepoch() WHERE id = ?').bind(record.id)]);
  return json({ signedIn: true }, 200, { 'set-cookie': managerCookie(token) });
}

async function managerGoogleSignIn(request, env) {
  const email = managerEmail(env);
  if (!isEmail(email)) return json({ error: 'Manager sign-in is not configured yet.' }, 503);
  const { identity, response } = await readGoogleCredential(request, env, 'google-manager');
  if (response) return response;
  if (!(await safeEqual(identity.email, email))) {
    console.warn(JSON.stringify({ event: 'manager_google_denied' }));
    return json({ error: 'This Google account is not the Vowvel partner manager.' }, 403);
  }
  const token = await startManagerSession(env, email);
  return json({ signedIn: true }, 200, { 'set-cookie': managerCookie(token) });
}

async function managerLogout(request, env) {
  const token = readCookie(request, MANAGER_COOKIE);
  if (token) await env.DB.prepare('DELETE FROM manager_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return json({ loggedOut: true }, 200, { 'set-cookie': managerCookie('', 0) });
}

async function managerMe(request, env) {
  const who = await requireManager(request, env);
  return json({ signedIn: Boolean(who), role: who?.role || null, email: who?.role === 'manager' ? who.actor : null }, 200, NO_STORE);
}

/* --- Partners --- */

function currentIndiaPeriod() {
  return new Date(Date.now() + 19800 * 1000).toISOString().slice(0, 7);
}

function percentToBps(value, fallbackBps) {
  if (value === undefined || value === null || value === '') return fallbackBps;
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number * 100) : NaN;
}

function partnerCodeFromManagerPath(request) {
  return normaliseCouponCode(decodeURIComponent(new URL(request.url).pathname.split('/')[4] || ''));
}

async function findManagedPartner(env, code) {
  if (!code) return null;
  return env.DB.prepare("SELECT * FROM influencer_coupons WHERE code = ? AND coupon_type = 'partner' AND deleted_at IS NULL").bind(code).first();
}

async function managerListPartners(request, env) {
  if (!(await requireManager(request, env))) return managerDenied();
  const currency = reportCurrency(request);
  const rows = await env.DB.prepare(`SELECT c.code, c.influencer_name, c.influencer_email, c.upi_id, c.instagram_id, c.discount_bps,
    c.commission_bps, c.active, c.notes, c.created_at, c.updated_at,
    a.code_chosen, a.last_login_at, CASE WHEN a.email IS NULL THEN 0 ELSE 1 END AS has_account,
    (SELECT COUNT(*) FROM partner_disputes d WHERE d.partner_email = c.influencer_email AND d.status IN ('open','in_review')) AS open_disputes,
    COUNT(i.slug) AS sales, MAX(i.published_at) AS last_sale_at,
    COALESCE(SUM(i.amount_paise), 0) AS revenue_paise,
    COALESCE(SUM(i.commission_paise), 0) AS commission_paise,
    SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN 1 ELSE 0 END) AS refunds,
    COALESCE(SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN i.commission_paise ELSE 0 END), 0) AS reversed_commission_paise,
    COALESCE((SELECT SUM(p.amount_paise) FROM influencer_payouts p WHERE p.coupon_code = c.code AND p.status = 'paid' AND p.currency = ?), 0) AS paid_paise
    FROM influencer_coupons c
    LEFT JOIN influencer_accounts a ON a.coupon_code = c.code
    LEFT JOIN invitations i ON i.coupon_code = c.code AND COALESCE(i.currency, 'INR') = ?
    WHERE c.deleted_at IS NULL AND c.coupon_type = 'partner'
    GROUP BY c.code ORDER BY c.created_at DESC`).bind(currency, currency).all();
  return json({
    currency,
    partners: rows.results.map((row) => {
      const net = Math.max(0, Number(row.commission_paise || 0) - Number(row.reversed_commission_paise || 0));
      return { ...row, code_chosen: row.code_chosen == null ? 1 : Number(row.code_chosen), net_commission_paise: net, outstanding_paise: Math.max(0, net - Number(row.paid_paise || 0)) };
    })
  }, 200, NO_STORE);
}

async function managerPartnerDetails(request, env) {
  if (!(await requireManager(request, env))) return managerDenied();
  const currency = reportCurrency(request);
  const partner = await findManagedPartner(env, partnerCodeFromManagerPath(request));
  if (!partner) return json({ error: 'Partner not found.' }, 404, NO_STORE);
  const [account, transactions, reports, payouts, disputes] = await env.DB.batch([
    env.DB.prepare('SELECT email, code_chosen, created_at, last_login_at, terms_accepted_at FROM influencer_accounts WHERE coupon_code = ?').bind(partner.code),
    env.DB.prepare(`SELECT COALESCE(paypal_order_id, razorpay_order_id) AS reference, amount_paise, discount_paise, commission_paise, published_at,
      refund_status, refund_updated_at FROM invitations WHERE coupon_code = ? AND COALESCE(currency, 'INR') = ? ORDER BY published_at DESC LIMIT 250`).bind(partner.code, currency),
    env.DB.prepare('SELECT period, sent_at FROM influencer_monthly_reports WHERE coupon_code = ? AND sent_at > 0 ORDER BY period DESC LIMIT 24').bind(partner.code),
    env.DB.prepare('SELECT period, amount_paise, status, reference, paid_at, updated_at FROM influencer_payouts WHERE coupon_code = ? AND currency = ? ORDER BY period DESC LIMIT 36').bind(partner.code, currency),
    env.DB.prepare(`SELECT id, category, subject, status, created_at, updated_at FROM partner_disputes WHERE partner_email = ? ORDER BY created_at DESC LIMIT 20`).bind(partner.influencer_email)
  ]);
  const months = await payoutRows(env, currency, partner.code);
  return json({
    currency,
    partner,
    account: account.results[0] || null,
    transactions: transactions.results.map((row) => ({ ...row, reference: String(row.reference || '').slice(-12) })),
    reports: reports.results,
    payouts: payouts.results,
    months,
    disputes: disputes.results
  }, 200, NO_STORE);
}

function readPartnerFields(body, existing = null) {
  const pick = (key, fallback) => (body && Object.prototype.hasOwnProperty.call(body, key) ? body[key] : fallback);
  const name = String(pick('influencerName', existing?.influencer_name || '')).trim().slice(0, 100);
  const upiId = normaliseUpiId(pick('upiId', existing?.upi_id || ''));
  const instagramId = normaliseInstagramId(pick('instagramId', existing?.instagram_id || ''));
  const notes = String(pick('notes', existing?.notes || '')).trim().slice(0, 1000);
  const discountBps = percentToBps(pick('discountPercent', undefined), existing ? Number(existing.discount_bps) : 2500);
  const commissionBps = percentToBps(pick('commissionPercent', undefined), existing ? Number(existing.commission_bps) : 2500);
  const active = pick('active', existing ? Boolean(existing.active) : true) === false ? 0 : 1;
  if (!name) return { error: 'Enter the partner’s name.' };
  if (!isValidUpiId(upiId)) return { error: 'Enter a valid UPI ID, such as name@bank.' };
  if (!isValidInstagramId(instagramId)) return { error: 'Enter a valid Instagram username.' };
  // The manager can set rates up to 50%. Higher discounts remain an admin decision.
  if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps > 5000 || !Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 5000) {
    return { error: 'Customer discount and commission must each be between 0% and 50%.' };
  }
  return { name, upiId, instagramId, notes, discountBps, commissionBps, active };
}

async function managerCreatePartner(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const body = await readJson(request, 4096);
  if (!body) return json({ error: 'Invalid request.' }, 400);
  const code = normalisePartnerCode(body.code);
  const email = String(body.influencerEmail || '').trim().toLowerCase();
  if (!code) return json({ error: 'Coupon codes use 4–12 letters or numbers, like PRIYA25.' }, 400);
  if (!isEmail(email)) return json({ error: 'Enter the partner’s email address.' }, 400);
  const fields = readPartnerFields(body);
  if (fields.error) return json({ error: fields.error }, 400);
  if (await partnerCodeTaken(env, code, email)) return json({ error: `${code} is already taken. Choose another code.` }, 409);
  const emailInUse = await env.DB.prepare(`SELECT 1 FROM influencer_accounts WHERE email = ?
    UNION SELECT 1 FROM influencer_coupons WHERE influencer_email = ? AND coupon_type = 'partner' AND deleted_at IS NULL LIMIT 1`).bind(email, email).first();
  if (emailInUse) return json({ error: 'A partner with this email already exists.' }, 409);
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO influencer_coupons (code, influencer_name, influencer_email, discount_bps, commission_bps, active, notes, upi_id, instagram_id, coupon_type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'partner')`).bind(code, fields.name, email, fields.discountBps, fields.commissionBps, fields.active, fields.notes, fields.upiId, fields.instagramId),
      logManagerActivity(env, who, 'partner_created', code, `${fields.name} · ${fields.discountBps / 100}% off · ${fields.commissionBps / 100}% commission`)
    ]);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return json({ error: `${code} is already taken. Choose another code.` }, 409);
  }
  return json({ saved: true, code }, 201);
}

async function managerUpdatePartner(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const partner = await findManagedPartner(env, partnerCodeFromManagerPath(request));
  if (!partner) return json({ error: 'Partner not found.' }, 404);
  const body = await readJson(request, 4096);
  if (!body) return json({ error: 'Invalid request.' }, 400);
  const fields = readPartnerFields(body, partner);
  if (fields.error) return json({ error: fields.error }, 400);
  const changes = [];
  if (fields.name !== partner.influencer_name) changes.push('name');
  if (fields.upiId !== partner.upi_id) changes.push(`UPI ${partner.upi_id || '—'} → ${fields.upiId || '—'}`);
  if (fields.instagramId !== partner.instagram_id) changes.push('Instagram');
  if (fields.notes !== partner.notes) changes.push('notes');
  if (fields.discountBps !== Number(partner.discount_bps)) changes.push(`discount ${partner.discount_bps / 100}% → ${fields.discountBps / 100}%`);
  if (fields.commissionBps !== Number(partner.commission_bps)) changes.push(`commission ${partner.commission_bps / 100}% → ${fields.commissionBps / 100}%`);
  if (fields.active !== Number(partner.active)) changes.push(fields.active ? 'resumed' : 'paused');
  if (!changes.length) return json({ saved: true, changed: false });
  await env.DB.batch([
    env.DB.prepare(`UPDATE influencer_coupons SET influencer_name = ?, upi_id = ?, instagram_id = ?, notes = ?, discount_bps = ?, commission_bps = ?, active = ?, updated_at = unixepoch()
      WHERE code = ? AND coupon_type = 'partner'`).bind(fields.name, fields.upiId, fields.instagramId, fields.notes, fields.discountBps, fields.commissionBps, fields.active, partner.code),
    logManagerActivity(env, who, 'partner_updated', partner.code, changes.join(', '))
  ]);
  return json({ saved: true, changed: true });
}

async function managerRemovePartner(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const partner = await findManagedPartner(env, partnerCodeFromManagerPath(request));
  if (!partner) return json({ error: 'Partner not found.' }, 404);
  // Partners are archived, never deleted, so their sales and payout history stay intact.
  await env.DB.batch([
    env.DB.prepare('UPDATE influencer_coupons SET active = 0, deleted_at = unixepoch(), updated_at = unixepoch() WHERE code = ?').bind(partner.code),
    logManagerActivity(env, who, 'partner_removed', partner.code, partner.influencer_name)
  ]);
  return json({ removed: true });
}

async function managerSavePayout(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const currency = reportCurrency(request);
  const parts = new URL(request.url).pathname.split('/');
  const partner = await findManagedPartner(env, normaliseCouponCode(decodeURIComponent(parts[4] || '')));
  const period = parts[6] || '';
  if (!partner) return json({ error: 'Partner not found.' }, 404);
  if (!PERIOD_PATTERN.test(period) || period > currentIndiaPeriod()) return json({ error: 'Choose a month that has started.' }, 400);
  const body = await readJson(request, 4096);
  const status = ['unpaid', 'scheduled', 'paid'].includes(body?.status) ? body.status : '';
  const amountPaise = Math.round(Number(body?.amountPaise));
  const reference = String(body?.reference || '').trim().slice(0, 120);
  if (!status) return json({ error: 'Choose a payout status.' }, 400);
  if (!Number.isInteger(amountPaise) || amountPaise < 0 || amountPaise > 1e9) return json({ error: 'Enter a valid amount.' }, 400);
  if (status === 'paid' && (!amountPaise || !reference)) return json({ error: 'A paid payout needs the amount and the UPI or bank reference.' }, 400);
  const previous = await env.DB.prepare('SELECT amount_paise, status, reference FROM influencer_payouts WHERE coupon_code = ? AND period = ? AND currency = ?')
    .bind(partner.code, period, currency).first();
  const describe = (row) => (row ? `${row.status} ${formatInr(row.amount_paise, currency)}${row.reference ? ` (${row.reference})` : ''}` : 'none');
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO influencer_payouts (coupon_code, period, currency, amount_paise, status, reference, paid_at)
      VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? = 'paid' THEN unixepoch() ELSE NULL END)
      ON CONFLICT(coupon_code, period, currency) DO UPDATE SET amount_paise = excluded.amount_paise, status = excluded.status,
        reference = excluded.reference, paid_at = CASE WHEN excluded.status = 'paid' THEN COALESCE(influencer_payouts.paid_at, unixepoch()) ELSE NULL END,
        updated_at = unixepoch()`).bind(partner.code, period, currency, amountPaise, status, reference, status),
    logManagerActivity(env, who, 'payout_recorded', `${partner.code} ${period}`, `${describe(previous)} → ${describe({ status, amount_paise: amountPaise, reference })}`)
  ]);
  if (status === 'paid' && previous?.status !== 'paid') await sendPartnerPayoutEmail(env, partner.code, period, currency, amountPaise, reference);
  return json({ saved: true, previous: previous || null });
}

async function managerSendStatement(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const partner = await findManagedPartner(env, partnerCodeFromManagerPath(request));
  if (!partner) return json({ error: 'Partner not found.' }, 404);
  const body = await readJson(request, 2048);
  const period = String(body?.period || '');
  if (!PERIOD_PATTERN.test(period)) return json({ error: 'Choose a valid statement month.' }, 400);
  try {
    await sendInfluencerStatement(env, partner, period);
  } catch (error) {
    console.error(JSON.stringify({ event: 'manager_statement_failed', message: error?.message }));
    return json({ error: 'The statement email could not be sent. Check the email set-up and try again.' }, 503);
  }
  await logManagerActivity(env, who, 'statement_sent', `${partner.code} ${period}`, partner.influencer_email).run();
  return json({ sent: true });
}

/* --- Payouts: what each partner earned per month (India time) against what was recorded --- */

async function payoutRows(env, currency, code = '') {
  const filter = code ? 'AND c.code = ?' : '';
  const binds = code ? [currency, code] : [currency];
  const [earned, recorded] = await env.DB.batch([
    env.DB.prepare(`SELECT c.code, strftime('%Y-%m', i.published_at + 19800, 'unixepoch') AS period, COUNT(*) AS sales,
      COALESCE(SUM(i.commission_paise), 0) AS commission_paise,
      COALESCE(SUM(CASE WHEN i.refund_status IN ('approved','processed') THEN i.commission_paise ELSE 0 END), 0) AS reversed_paise
      FROM invitations i JOIN influencer_coupons c ON c.code = i.coupon_code
      WHERE c.coupon_type = 'partner' AND c.deleted_at IS NULL AND COALESCE(i.currency, 'INR') = ? AND i.commission_paise > 0 ${filter}
      GROUP BY c.code, period`).bind(...binds),
    env.DB.prepare(`SELECT p.coupon_code AS code, p.period, p.amount_paise, p.status, p.reference, p.paid_at, p.updated_at
      FROM influencer_payouts p JOIN influencer_coupons c ON c.code = p.coupon_code
      WHERE c.coupon_type = 'partner' AND c.deleted_at IS NULL AND p.currency = ? ${filter}`).bind(...binds)
  ]);
  const current = currentIndiaPeriod();
  const byKey = new Map();
  const row = (code, period) => {
    const key = `${code}|${period}`;
    if (!byKey.has(key)) byKey.set(key, { code, period, sales: 0, commissionPaise: 0, reversedPaise: 0, payout: null });
    return byKey.get(key);
  };
  for (const item of earned.results) Object.assign(row(item.code, item.period), { sales: Number(item.sales), commissionPaise: Number(item.commission_paise), reversedPaise: Number(item.reversed_paise) });
  for (const item of recorded.results) row(item.code, item.period).payout = { status: item.status, amountPaise: Number(item.amount_paise || 0), reference: item.reference, paidAt: item.paid_at, updatedAt: item.updated_at };
  // A payout is often recorded under one month but covers several (the admin records the whole
  // outstanding amount at once), so each partner's paid total is applied to their oldest months
  // first. A partner's due balances then always add up to what they earned minus what they were paid.
  const byPartner = new Map();
  for (const item of byKey.values()) {
    if (!byPartner.has(item.code)) byPartner.set(item.code, []);
    byPartner.get(item.code).push(item);
  }
  const rows = [];
  for (const months of byPartner.values()) {
    months.sort((a, b) => a.period.localeCompare(b.period));
    let pool = months.reduce((sum, item) => sum + (item.payout?.status === 'paid' ? item.payout.amountPaise : 0), 0);
    for (const item of months) {
      const netPaise = Math.max(0, item.commissionPaise - item.reversedPaise);
      const paidPaise = Math.min(netPaise, pool);
      pool -= paidPaise;
      rows.push({ ...item, netPaise, paidPaise, balancePaise: netPaise - paidPaise });
    }
    // Paid more than earned (usually a refund after payout): show the credit on the latest paid month.
    if (pool > 0) {
      const latestPaid = [...months].reverse().find((item) => item.payout?.status === 'paid');
      const row = rows.find((candidate) => candidate.code === latestPaid?.code && candidate.period === latestPaid?.period);
      if (row) row.balancePaise -= pool;
    }
  }
  return rows.map((item) => {
    const inProgress = item.period >= current;
    const state = inProgress ? 'in_progress' : item.balancePaise > 0 ? (item.payout?.status === 'scheduled' ? 'scheduled' : 'due') : item.balancePaise < 0 ? 'overpaid' : 'settled';
    return { ...item, state };
  }).sort((a, b) => (a.period === b.period ? a.code.localeCompare(b.code) : b.period.localeCompare(a.period)));
}

const PAYOUT_STATE_FILTERS = {
  due: (row) => row.state === 'due' || row.state === 'scheduled',
  in_progress: (row) => row.state === 'in_progress',
  settled: (row) => row.state === 'settled' || row.state === 'overpaid',
  all: () => true
};

async function managerPayouts(request, env) {
  if (!(await requireManager(request, env))) return managerDenied();
  const currency = reportCurrency(request);
  const url = new URL(request.url);
  const filterKey = Object.hasOwn(PAYOUT_STATE_FILTERS, url.searchParams.get('status')) ? url.searchParams.get('status') : 'due';
  const [rows, partners] = await Promise.all([
    payoutRows(env, currency),
    env.DB.prepare("SELECT code, influencer_name, influencer_email, upi_id, active FROM influencer_coupons WHERE coupon_type = 'partner' AND deleted_at IS NULL").all()
  ]);
  const byCode = new Map(partners.results.map((partner) => [partner.code, partner]));
  const withPartner = rows.map((row) => {
    const partner = byCode.get(row.code) || {};
    return { ...row, name: partner.influencer_name || row.code, email: partner.influencer_email || '', upiId: partner.upi_id || '', active: Boolean(partner.active) };
  });
  const due = withPartner.filter(PAYOUT_STATE_FILTERS.due);
  return json({
    currency,
    filter: filterKey,
    rows: withPartner.filter(PAYOUT_STATE_FILTERS[filterKey]),
    totals: {
      duePaise: due.reduce((sum, row) => sum + row.balancePaise, 0),
      dueRows: due.length,
      duePartners: new Set(due.map((row) => row.code)).size,
      dueMissingUpi: new Set(due.filter((row) => !row.upiId).map((row) => row.code)).size,
      inProgressPaise: withPartner.filter(PAYOUT_STATE_FILTERS.in_progress).reduce((sum, row) => sum + Math.max(0, row.balancePaise), 0)
    }
  }, 200, NO_STORE);
}

/* --- Overview & activity --- */

async function managerOverview(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const current = currentIndiaPeriod();
  const [counts, disputes, paid, top, activity, recentDisputes] = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS partners, SUM(CASE WHEN c.active = 1 THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN c.upi_id = '' THEN 1 ELSE 0 END) AS missing_upi,
      SUM(CASE WHEN a.code_chosen = 0 THEN 1 ELSE 0 END) AS code_not_chosen,
      SUM(CASE WHEN c.created_at > unixepoch() - 30 * 86400 THEN 1 ELSE 0 END) AS new_partners
      FROM influencer_coupons c LEFT JOIN influencer_accounts a ON a.coupon_code = c.code
      WHERE c.coupon_type = 'partner' AND c.deleted_at IS NULL`),
    env.DB.prepare(`SELECT SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open, SUM(CASE WHEN status = 'in_review' THEN 1 ELSE 0 END) AS in_review,
      MIN(CASE WHEN status IN ('open','in_review') THEN created_at END) AS oldest_active_at,
      SUM(CASE WHEN status IN ('resolved','rejected') AND resolved_at > unixepoch() - 30 * 86400 THEN 1 ELSE 0 END) AS closed_30d
      FROM partner_disputes`),
    env.DB.prepare(`SELECT p.currency, COUNT(*) AS payouts, COALESCE(SUM(p.amount_paise), 0) AS amount_paise FROM influencer_payouts p
      WHERE p.status = 'paid' AND p.paid_at > unixepoch() - 30 * 86400 GROUP BY p.currency`),
    env.DB.prepare(`SELECT c.code, c.influencer_name, COALESCE(i.currency, 'INR') AS currency, COUNT(*) AS sales, COALESCE(SUM(i.commission_paise), 0) AS commission_paise
      FROM invitations i JOIN influencer_coupons c ON c.code = i.coupon_code
      WHERE c.coupon_type = 'partner' AND c.deleted_at IS NULL AND strftime('%Y-%m', i.published_at + 19800, 'unixepoch') = ?
      GROUP BY c.code, COALESCE(i.currency, 'INR') ORDER BY sales DESC, commission_paise DESC LIMIT 6`).bind(current),
    env.DB.prepare('SELECT actor, action, target, detail, created_at FROM manager_activity ORDER BY id DESC LIMIT 8'),
    env.DB.prepare(`SELECT d.id, d.subject, d.category, d.status, d.updated_at, COALESCE(c.influencer_name, d.partner_email) AS partner_name
      FROM partner_disputes d LEFT JOIN influencer_accounts a ON a.email = d.partner_email LEFT JOIN influencer_coupons c ON c.code = a.coupon_code
      WHERE d.status IN ('open','in_review') ORDER BY d.created_at ASC LIMIT 5`)
  ]);
  const owed = [];
  for (const currency of ['INR', 'USD']) {
    const rows = (await payoutRows(env, currency)).filter(PAYOUT_STATE_FILTERS.due);
    owed.push({ currency, partners: new Set(rows.map((row) => row.code)).size, duePaise: rows.reduce((sum, row) => sum + row.balancePaise, 0) });
  }
  const count = counts.results[0] || {};
  const dispute = disputes.results[0] || {};
  return json({
    viewer: { role: who.role, email: who.role === 'manager' ? who.actor : null },
    period: current,
    partners: { total: Number(count.partners || 0), active: Number(count.active || 0), missingUpi: Number(count.missing_upi || 0), codeNotChosen: Number(count.code_not_chosen || 0), newPartners: Number(count.new_partners || 0) },
    disputes: { open: Number(dispute.open || 0), inReview: Number(dispute.in_review || 0), oldestActiveAt: dispute.oldest_active_at || null, closed30d: Number(dispute.closed_30d || 0) },
    owed,
    paidLast30Days: paid.results.map((row) => ({ currency: row.currency, payouts: Number(row.payouts), amountPaise: Number(row.amount_paise) })),
    topThisMonth: top.results,
    activity: activity.results,
    activeDisputes: recentDisputes.results
  }, 200, NO_STORE);
}

async function managerActivity(request, env) {
  if (!(await requireManager(request, env))) return managerDenied();
  const url = new URL(request.url);
  const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '25', 10) || 25));
  const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const where = q ? "WHERE target LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\'" : '';
  const like = `%${escapeLike(q)}%`;
  const binds = q ? [like, like, like] : [];
  const [rows, total] = await env.DB.batch([
    env.DB.prepare(`SELECT id, actor, action, target, detail, created_at FROM manager_activity ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).bind(...binds, limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM manager_activity ${where}`).bind(...binds)
  ]);
  return json({ activity: rows.results, pagination: { total: Number(total.results[0]?.total || 0), limit, offset } }, 200, NO_STORE);
}

/* --- Partner issues ("disputes") --- */

async function sendDisputeEmail(env, to, subject, lines) {
  if (!env.EMAIL || !env.EMAIL_FROM || !isEmail(to)) return false;
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;padding:28px;color:#171512"><p style="color:#8b6b1f;font-size:12px;letter-spacing:1.5px;text-transform:uppercase">Vowvel partner programme</p>${lines.map((line) => `<p style="line-height:1.55">${escapeHtml(line).replace(/\n/g, '<br>')}</p>`).join('')}</div>`;
  try {
    await env.EMAIL.send({ from: { email: env.EMAIL_FROM, name: 'Vowvel' }, to, subject, text: lines.join('\n\n'), html });
    return true;
  } catch (error) {
    console.error(JSON.stringify({ event: 'dispute_email_failed', message: error?.message }));
    return false;
  }
}

function disputeRef(id) {
  return String(id || '').slice(0, 8).toUpperCase();
}

function disputeIdFromPath(request, index) {
  const id = decodeURIComponent(new URL(request.url).pathname.split('/')[index] || '');
  return /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : '';
}

async function disputeMessages(env, ids) {
  if (!ids.length) return new Map();
  const rows = await env.DB.prepare(`SELECT dispute_id, author, body, created_at FROM partner_dispute_messages
    WHERE dispute_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).bind(...ids).all();
  const byId = new Map(ids.map((id) => [id, []]));
  for (const row of rows.results) byId.get(row.dispute_id)?.push({ author: row.author, body: row.body, createdAt: row.created_at });
  return byId;
}

async function partnerDisputesFor(env, email) {
  const rows = await env.DB.prepare(`SELECT id, category, subject, period, reference, status, resolution, created_at, updated_at, resolved_at
    FROM partner_disputes WHERE partner_email = ? ORDER BY created_at DESC LIMIT 20`).bind(email).all();
  const messages = await disputeMessages(env, rows.results.map((row) => row.id));
  return rows.results.map((row) => ({ ...row, ref: disputeRef(row.id), messages: messages.get(row.id) || [] }));
}

function readDisputeMessage(body) {
  const message = String(body?.message || '').trim().slice(0, 2000);
  return message.length >= 2 ? message : '';
}

async function partnerCreateDispute(request, env) {
  const account = await resolveInfluencerSession(request, env);
  if (!account) return json({ error: 'Partner sign-in required.' }, 401);
  if (!(await enforceAbuseLimit(request, env, 'partner-dispute', 10, 60 * 60))) return json({ error: 'Too many requests. Try again later.' }, 429);
  const body = await readJson(request, 8192);
  const category = DISPUTE_CATEGORIES.includes(body?.category) ? body.category : '';
  const subject = String(body?.subject || '').trim().slice(0, 120);
  const message = readDisputeMessage(body);
  const period = String(body?.period || '').trim();
  const reference = String(body?.reference || '').trim().slice(0, 80);
  if (!category) return json({ error: 'Choose what the issue is about.' }, 400);
  if (subject.length < 4) return json({ error: 'Add a short title for the issue.' }, 400);
  if (message.length < 10) return json({ error: 'Describe the issue in a sentence or two.' }, 400);
  if (period && !PERIOD_PATTERN.test(period)) return json({ error: 'Choose a valid month.' }, 400);
  const active = await env.DB.prepare("SELECT COUNT(*) AS total FROM partner_disputes WHERE partner_email = ? AND status IN ('open','in_review')").bind(account.email).first();
  if (Number(active?.total || 0) >= MAX_ACTIVE_DISPUTES_PER_PARTNER) return json({ error: 'You already have 5 open issues. Reply on one of those, or wait for them to be resolved.' }, 409);
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO partner_disputes (id, partner_email, coupon_code, category, subject, period, reference) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .bind(id, account.email, account.coupon_code, category, subject, period, reference),
    env.DB.prepare("INSERT INTO partner_dispute_messages (dispute_id, author, body) VALUES (?, 'partner', ?)").bind(id, message)
  ]);
  await sendDisputeEmail(env, managerEmail(env), `New partner issue ${disputeRef(id)}: ${subject}`, [
    `${account.email} (coupon ${account.coupon_code}) raised an issue: ${DISPUTE_CATEGORY_LABELS[category]}.`,
    `${subject}\n\n${message}`,
    'Open the partner manager to reply.'
  ]);
  return json({ created: true, id, ref: disputeRef(id) }, 201);
}

async function partnerReplyDispute(request, env) {
  const account = await resolveInfluencerSession(request, env);
  if (!account) return json({ error: 'Partner sign-in required.' }, 401);
  if (!(await enforceAbuseLimit(request, env, 'partner-dispute-reply', 30, 60 * 60))) return json({ error: 'Too many requests. Try again later.' }, 429);
  const id = disputeIdFromPath(request, 4);
  const dispute = id ? await env.DB.prepare('SELECT id, status, subject FROM partner_disputes WHERE id = ? AND partner_email = ?').bind(id, account.email).first() : null;
  if (!dispute) return json({ error: 'Issue not found.' }, 404);
  const message = readDisputeMessage(await readJson(request, 8192));
  if (!message) return json({ error: 'Write a reply first.' }, 400);
  // Replying to a closed issue reopens it for the manager.
  await env.DB.batch([
    env.DB.prepare("INSERT INTO partner_dispute_messages (dispute_id, author, body) VALUES (?, 'partner', ?)").bind(id, message),
    env.DB.prepare(`UPDATE partner_disputes SET updated_at = unixepoch(),
      status = CASE WHEN status IN ('resolved','rejected') THEN 'open' ELSE status END,
      resolved_at = CASE WHEN status IN ('resolved','rejected') THEN NULL ELSE resolved_at END WHERE id = ?`).bind(id)
  ]);
  await sendDisputeEmail(env, managerEmail(env), `Partner replied on issue ${disputeRef(id)}: ${dispute.subject}`, [`${account.email} replied:`, message]);
  return json({ saved: true, reopened: ['resolved', 'rejected'].includes(dispute.status) });
}

const DISPUTE_LIST_FILTERS = {
  active: "d.status IN ('open','in_review')",
  open: "d.status = 'open'",
  in_review: "d.status = 'in_review'",
  resolved: "d.status = 'resolved'",
  rejected: "d.status = 'rejected'",
  closed: "d.status IN ('resolved','rejected')",
  all: '1 = 1'
};
const DISPUTE_SORTS = { recent: 'd.updated_at DESC', oldest: 'd.created_at ASC', newest: 'd.created_at DESC' };

async function managerListDisputes(request, env) {
  if (!(await requireManager(request, env))) return managerDenied();
  const url = new URL(request.url);
  const status = Object.hasOwn(DISPUTE_LIST_FILTERS, url.searchParams.get('status')) ? url.searchParams.get('status') : 'active';
  const sort = Object.hasOwn(DISPUTE_SORTS, url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'recent';
  const category = DISPUTE_CATEGORIES.includes(url.searchParams.get('category')) ? url.searchParams.get('category') : '';
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '25', 10) || 25));
  const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0);
  const conditions = [DISPUTE_LIST_FILTERS[status]];
  const binds = [];
  if (category) { conditions.push('d.category = ?'); binds.push(category); }
  if (q) {
    conditions.push("(d.subject LIKE ? ESCAPE '\\' OR d.partner_email LIKE ? ESCAPE '\\' OR d.reference LIKE ? ESCAPE '\\' OR c.code LIKE ? ESCAPE '\\' OR c.influencer_name LIKE ? ESCAPE '\\' OR upper(substr(d.id, 1, 8)) = ?)");
    const like = `%${escapeLike(q)}%`;
    binds.push(like, like, like, like, like, q.toUpperCase());
  }
  const from = `FROM partner_disputes d LEFT JOIN influencer_accounts a ON a.email = d.partner_email LEFT JOIN influencer_coupons c ON c.code = a.coupon_code
    WHERE ${conditions.join(' AND ')}`;
  const [rows, total, counts] = await env.DB.batch([
    env.DB.prepare(`SELECT d.id, d.partner_email, d.category, d.subject, d.period, d.reference, d.status, d.created_at, d.updated_at, d.resolved_at,
      COALESCE(c.code, d.coupon_code) AS coupon_code, COALESCE(c.influencer_name, d.partner_email) AS partner_name,
      (SELECT COUNT(*) FROM partner_dispute_messages m WHERE m.dispute_id = d.id) AS messages,
      (SELECT m.author FROM partner_dispute_messages m WHERE m.dispute_id = d.id ORDER BY m.id DESC LIMIT 1) AS last_author
      ${from} ORDER BY ${DISPUTE_SORTS[sort]} LIMIT ? OFFSET ?`).bind(...binds, limit, offset),
    env.DB.prepare(`SELECT COUNT(*) AS total ${from}`).bind(...binds),
    env.DB.prepare('SELECT status, COUNT(*) AS total FROM partner_disputes GROUP BY status')
  ]);
  return json({
    disputes: rows.results.map((row) => ({ ...row, ref: disputeRef(row.id) })),
    counts: Object.fromEntries(counts.results.map((row) => [row.status, Number(row.total)])),
    filters: { status, sort, category, q },
    pagination: { total: Number(total.results[0]?.total || 0), limit, offset }
  }, 200, NO_STORE);
}

async function managerDisputeDetails(request, env) {
  if (!(await requireManager(request, env))) return managerDenied();
  const id = disputeIdFromPath(request, 4);
  const dispute = id ? await env.DB.prepare('SELECT * FROM partner_disputes WHERE id = ?').bind(id).first() : null;
  if (!dispute) return json({ error: 'Issue not found.' }, 404, NO_STORE);
  const partner = await env.DB.prepare(`SELECT c.code, c.influencer_name, c.influencer_email, c.upi_id, c.active, c.deleted_at FROM influencer_accounts a
    JOIN influencer_coupons c ON c.code = a.coupon_code WHERE a.email = ?`).bind(dispute.partner_email).first();
  const messages = await disputeMessages(env, [id]);
  return json({ dispute: { ...dispute, ref: disputeRef(id) }, partner: partner || null, messages: messages.get(id) || [] }, 200, NO_STORE);
}

async function managerUpdateDispute(request, env) {
  const who = await requireManager(request, env);
  if (!who) return managerDenied();
  const id = disputeIdFromPath(request, 4);
  const dispute = id ? await env.DB.prepare('SELECT * FROM partner_disputes WHERE id = ?').bind(id).first() : null;
  if (!dispute) return json({ error: 'Issue not found.' }, 404);
  const body = await readJson(request, 8192);
  const message = readDisputeMessage(body);
  const requestedStatus = body?.status === undefined || body?.status === '' ? dispute.status : body.status;
  if (!DISPUTE_STATUSES.includes(requestedStatus)) return json({ error: 'Choose a valid status.' }, 400);
  const closing = ['resolved', 'rejected'].includes(requestedStatus);
  const resolution = closing ? String(body?.resolution ?? dispute.resolution ?? '').trim().slice(0, 1000) : dispute.resolution;
  if (closing && resolution.length < 4) return json({ error: 'Explain the outcome so the partner knows what was decided.' }, 400);
  const statusChanged = requestedStatus !== dispute.status;
  if (!message && !statusChanged && resolution === dispute.resolution) return json({ error: 'Write a reply or change the status.' }, 400);
  const statements = [];
  if (message) statements.push(env.DB.prepare("INSERT INTO partner_dispute_messages (dispute_id, author, body) VALUES (?, 'manager', ?)").bind(id, message));
  statements.push(env.DB.prepare(`UPDATE partner_disputes SET status = ?, resolution = ?, updated_at = unixepoch(),
    resolved_at = CASE WHEN ? THEN COALESCE(resolved_at, unixepoch()) ELSE NULL END WHERE id = ?`).bind(requestedStatus, resolution, closing ? 1 : 0, id));
  const summary = [statusChanged ? `${DISPUTE_STATUS_LABELS[dispute.status]} → ${DISPUTE_STATUS_LABELS[requestedStatus]}` : '', message ? 'replied' : ''].filter(Boolean).join(', ');
  statements.push(logManagerActivity(env, who, statusChanged ? 'issue_status' : 'issue_reply', `Issue ${disputeRef(id)}`, `${summary} · ${dispute.subject}`));
  await env.DB.batch(statements);
  const lines = [`An update on your issue “${dispute.subject}” (${disputeRef(id)}).`];
  if (statusChanged) lines.push(`Status: ${DISPUTE_STATUS_LABELS[requestedStatus]}.`);
  if (closing && resolution) lines.push(`Outcome: ${resolution}`);
  if (message) lines.push(`Message from the Vowvel partner team:\n${message}`);
  lines.push('You can reply from your partner dashboard.');
  const emailed = await sendDisputeEmail(env, dispute.partner_email, `Update on your Vowvel issue ${disputeRef(id)}`, lines);
  return json({ saved: true, status: requestedStatus, emailed });
}
