import { WEDDING_TRACKS } from './music-catalog.js';
import { buildDesignAdLink } from './design-entry.js';
import { mountGoogleSignIn, postGoogleCredential } from './google-signin.js';
import {
  $, ApiError, createApi, jsonBody, toast, setMessage, withBusy, createConfirmDialog, copyWithFeedback,
  createPager, skeletonRows, el, makeButton, pill, relativeTime, formatCount, downloadCsv
} from './console-kit.js';

/* InviteStory Admin — overview, sales, customers, promotions, partners, designs, sections, operations */

let reportingCurrency = 'INR';
let signedIn = false;

const AUTH_PATHS = ['/api/admin/me', '/api/admin/request-code', '/api/admin/verify-code', '/api/admin/google', '/api/admin/logout'];
const request = createApi({ authPaths: AUTH_PATHS, isSignedIn: () => signedIn, onExpired: () => handleSessionExpired(), expiredMessage: 'Your admin session ended. Sign in again to continue.' });

function api(path, options = {}) {
  if (path.startsWith('/api/admin/coupons')) path += `${path.includes('?') ? '&' : '?'}currency=${reportingCurrency}`;
  return request(path, options);
}

const confirmDialog = createConfirmDialog();

function formatPurchaseDate(timestamp, includeTime = false) {
  if (!timestamp) return 'Not recorded';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', ...(includeTime ? { timeStyle: 'short' } : {}) }).format(new Date(timestamp * 1000));
}

function formatMoney(amountPaise, currency = reportingCurrency, { compact = false } = {}) {
  if (amountPaise == null) return 'Not recorded';
  return new Intl.NumberFormat(currency === 'USD' ? 'en-US' : 'en-IN', { style: 'currency', currency: currency || 'INR', ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : {}) }).format(amountPaise / 100);
}

/* ======================================================================
   Auth
   ====================================================================== */

const loginView = $('loginView');
const panelView = $('panelView');
const logoutBtn = $('logoutBtn');
const requestCodeForm = $('requestCodeForm');
const verifyCodeForm = $('verifyCodeForm');
const loginMessage = $('loginMessage');
const LOGIN_HELP = 'Sign in with Google, or request a one-time code by email.';

function showPanel(isSignedIn) {
  signedIn = isSignedIn;
  loginView.classList.toggle('hidden', isSignedIn);
  panelView.classList.toggle('hidden', !isSignedIn);
  logoutBtn.classList.toggle('hidden', !isSignedIn);
  $('adminTabs').classList.toggle('hidden', !isSignedIn);
  $('adminAvatar').classList.toggle('hidden', !isSignedIn);
}

function resetLoginForms() {
  requestCodeForm.classList.remove('hidden');
  verifyCodeForm.classList.add('hidden');
  $('adminCode').value = '';
  $('loginHelp').textContent = LOGIN_HELP;
}

function handleSessionExpired() {
  closeAllOverlays(true);
  showPanel(false);
  resetLoginForms();
  setMessage(loginMessage, 'Your admin session ended. Sign in again to continue.', 'error');
  loaded.clear();
}

async function enterPanel(email = '') {
  setMessage(loginMessage, '');
  showPanel(true);
  if (email) $('adminAvatar').textContent = email.trim()[0]?.toUpperCase() || 'A';
  loaded.clear();
  activateTab(tabFromHash(), { replace: true });
  if (currentTab !== 'overview') loadOverview();
}

async function requestAdminCode() {
  const button = $('requestCodeBtn');
  $('requestAnotherCodeBtn').disabled = true;
  setMessage(loginMessage, 'Sending your secure code…');
  await withBusy(button, async () => {
    await api('/api/admin/request-code', jsonBody('POST', { email: $('adminEmail').value.trim() }));
    requestCodeForm.classList.add('hidden');
    verifyCodeForm.classList.remove('hidden');
    $('loginHelp').textContent = 'If this email is authorized, a sign-in code will arrive shortly.';
    setMessage(loginMessage, 'Check your inbox. Sign-in codes expire in 10 minutes.', 'success');
    $('adminCode').focus();
  }, { errorTarget: loginMessage });
  $('requestAnotherCodeBtn').disabled = false;
}

requestCodeForm.addEventListener('submit', (event) => { event.preventDefault(); requestAdminCode(); });
$('requestAnotherCodeBtn').addEventListener('click', requestAdminCode);

verifyCodeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  setMessage(loginMessage, 'Verifying…');
  withBusy($('verifyCodeBtn'), async () => {
    await api('/api/admin/verify-code', jsonBody('POST', { email: $('adminEmail').value.trim(), code: $('adminCode').value }));
    $('adminCode').value = '';
    await enterPanel($('adminEmail').value);
    toast('Signed in.');
  }, { errorTarget: loginMessage });
});

async function handleAdminGoogle(credential) {
  setMessage(loginMessage, 'Checking your Google account…');
  try {
    const result = await postGoogleCredential('/api/admin/google', credential);
    await enterPanel(result?.email || 'A');
    toast('Signed in with Google.');
  } catch (error) {
    setMessage(loginMessage, error.message, 'error');
  }
}
mountGoogleSignIn($('adminGoogleBtn'), handleAdminGoogle, { theme: 'outline', text: 'signin_with', width: 340 });

$('changeAdminEmailBtn').addEventListener('click', () => {
  resetLoginForms();
  setMessage(loginMessage, '');
  $('adminEmail').focus();
});

logoutBtn.addEventListener('click', async () => {
  if (editorDirty && !(await confirmDialog({ title: 'Sign out with unsaved changes?', body: 'Your edits to the open invitation will be lost.', confirmLabel: 'Sign out', danger: true }))) return;
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  closeAllOverlays(true);
  showPanel(false);
  resetLoginForms();
  setMessage(loginMessage, 'You have signed out.', 'success');
});

/* ======================================================================
   Tabs, routing and shortcuts
   ====================================================================== */

const TABS = {
  overview: { section: 'tabOverview', hash: 'overview', load: () => loadOverview() },
  purchases: { section: 'tabPurchases', hash: 'sales', load: () => loadPurchases() },
  customers: { section: 'tabCustomers', hash: 'customers', load: () => loadCustomers() },
  coupons: { section: 'tabCoupons', hash: 'promotions', load: () => loadCoupons() },
  influencers: { section: 'tabInfluencers', hash: 'partners', load: () => loadCoupons() },
  doors: { section: 'tabDoors', hash: 'designs', load: () => loadDoors() },
  sections: { section: 'tabSections', hash: 'sections', load: () => loadSections() },
  operations: { section: 'tabOperations', hash: 'operations', load: () => loadOperations() }
};
const loaded = new Set();
let currentTab = 'overview';

function tabFromHash() {
  const hash = location.hash.replace('#', '');
  return Object.keys(TABS).find((key) => TABS[key].hash === hash) || 'overview';
}

function activateTab(tab, { replace = false, reload = false } = {}) {
  if (!TABS[tab]) tab = 'overview';
  currentTab = tab;
  document.querySelectorAll('#adminTabs button').forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  Object.entries(TABS).forEach(([key, value]) => $(value.section).classList.toggle('hidden', key !== tab));
  const url = `#${TABS[tab].hash}`;
  if (location.hash !== url) history[replace ? 'replaceState' : 'pushState'](null, '', url);
  if (signedIn && (reload || !loaded.has(tab))) { loaded.add(tab); TABS[tab].load(); }
  document.querySelector('#adminTabs button.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

document.querySelectorAll('#adminTabs button').forEach((button) => button.addEventListener('click', () => activateTab(button.dataset.tab)));
window.addEventListener('popstate', () => { if (signedIn) activateTab(tabFromHash(), { replace: true }); });
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-goto]');
  if (target) { activateTab(target.dataset.goto); window.scrollTo({ top: 0, behavior: 'smooth' }); }
});
document.querySelectorAll('.kpi.clickable').forEach((card) => card.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); card.click(); }
}));

const SEARCH_FOR_TAB = { purchases: 'purchaseSearch', customers: 'customerSearch', coupons: 'promotionSearch', influencers: 'partnerSearch', doors: 'doorSearch' };
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if ($('confirmDialog').open) return;
    // preventDefault stops this same keypress from also cancelling a confirm dialog we open in response.
    if (!$('invitationPreviewOverlay').classList.contains('hidden')) { event.preventDefault(); closeInvitationPreview(); return; }
    if (openDrawerEl) { event.preventDefault(); requestCloseDrawer(); return; }
  }
  if (event.key === '/' && signedIn && !event.target.closest('input, textarea, select, [contenteditable]')) {
    const id = SEARCH_FOR_TAB[currentTab];
    if (id) { event.preventDefault(); $(id).focus(); }
  }
});

/* ======================================================================
   Drawers
   ====================================================================== */

let openDrawerEl = null;
let drawerOpener = null;

function openDrawer(drawer) {
  if (openDrawerEl && openDrawerEl !== drawer) closeDrawer(openDrawerEl);
  drawerOpener = drawerOpener || document.activeElement;
  openDrawerEl = drawer;
  $('drawerBackdrop').classList.remove('hidden');
  drawer.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => { $('drawerBackdrop').classList.add('open'); drawer.classList.add('open'); });
  drawer.focus({ preventScroll: true });
}

function closeDrawer(drawer = openDrawerEl) {
  if (!drawer) return;
  drawer.classList.remove('open');
  $('drawerBackdrop').classList.remove('open');
  setTimeout(() => { if (!drawer.classList.contains('open')) drawer.classList.add('hidden'); if (!openDrawerEl) $('drawerBackdrop').classList.add('hidden'); }, 250);
  if (openDrawerEl === drawer) openDrawerEl = null;
  document.body.style.overflow = '';
  if (drawer.id === 'purchaseDetail') { selectedPurchase = null; markSelectedRow(); }
  drawerOpener?.focus?.({ preventScroll: true });
  drawerOpener = null;
}

async function requestCloseDrawer() {
  if (openDrawerEl?.id === 'purchaseDetail' && editorDirty) {
    const discard = await confirmDialog({ title: 'Discard unsaved changes?', body: 'You have edited this invitation but not published the changes.', confirmLabel: 'Discard changes', danger: true });
    if (!discard) return;
    editorDirty = false;
  }
  closeDrawer();
}

function closeAllOverlays(force = false) {
  if (force) editorDirty = false;
  closeInvitationPreview();
  if (openDrawerEl) closeDrawer();
}

$('drawerBackdrop').addEventListener('click', requestCloseDrawer);
$('closePurchaseDetailBtn').addEventListener('click', requestCloseDrawer);
$('closePartnerDrawerBtn').addEventListener('click', requestCloseDrawer);

/* ======================================================================
   Overview
   ====================================================================== */

const overviewState = { days: 30, metric: 'inrPaise', data: null };

function deltaPill(target, current, previous, { suffix = 'vs previous' } = {}) {
  target.className = 'pill';
  if (!previous && !current) { target.textContent = 'No change'; return; }
  if (!previous) { target.textContent = 'New'; target.classList.add('good'); target.title = `Nothing in the previous period ${suffix}`; return; }
  const change = ((current - previous) / previous) * 100;
  const rounded = Math.abs(change) >= 10 ? Math.round(change) : Math.round(change * 10) / 10;
  target.textContent = `${change > 0 ? '↑' : change < 0 ? '↓' : ''} ${Math.abs(rounded)}%`;
  if (change) target.classList.add(change > 0 ? 'good' : 'bad');
  target.title = `${suffix}: ${formatCount(previous)}`;
}

function renderHeroAmount(paise) {
  const target = $('overviewRevenue');
  const text = formatMoney(paise, 'INR');
  const split = text.lastIndexOf('.');
  target.replaceChildren();
  if (split > 0) { target.append(document.createTextNode(text.slice(0, split)), el('span', 'cents', text.slice(split))); } else target.textContent = text;
}

function istDayKey(date) {
  return new Date(date.getTime() + 330 * 60000).toISOString().slice(0, 10);
}

function buildBuckets(series, days) {
  const byDay = new Map(series.map((item) => [item.day, item]));
  const today = new Date();
  const daily = [];
  for (let i = days; i >= 0; i -= 1) {
    const key = istDayKey(new Date(today.getTime() - i * 86400000));
    const item = byDay.get(key) || {};
    daily.push({ day: key, label: key, sales: item.sales || 0, inrPaise: item.inrPaise || 0, usdCents: item.usdCents || 0 });
  }
  if (days <= 90) return daily;
  const weekly = [];
  for (let end = daily.length; end > 0; end -= 7) {
    const chunk = daily.slice(Math.max(0, end - 7), end);
    weekly.unshift({ day: chunk[0].day, label: `${chunk[0].day} – ${chunk[chunk.length - 1].day}`, sales: chunk.reduce((s, d) => s + d.sales, 0), inrPaise: chunk.reduce((s, d) => s + d.inrPaise, 0), usdCents: chunk.reduce((s, d) => s + d.usdCents, 0) });
  }
  return weekly;
}

const shortDate = (key) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(new Date(`${key}T00:00:00`));

function renderChart() {
  const data = overviewState.data;
  const wrap = $('overviewChart');
  const axis = $('overviewChartAxis');
  wrap.replaceChildren(); axis.replaceChildren();
  if (!data) return;
  const buckets = buildBuckets(data.series, data.days);
  const metric = overviewState.metric;
  const values = buckets.map((b) => b[metric]);
  const max = Math.max(...values, 0);
  const total = values.reduce((sum, value) => sum + value, 0);
  const average = total / (values.length || 1);
  $('chartCaption').textContent = `${data.days > 90 ? 'Weekly' : 'Daily'} ${metric === 'sales' ? 'orders' : 'India revenue'} · last ${data.days} days`;
  const fmt = (value) => (metric === 'sales' ? `${formatCount(value)} order${value === 1 ? '' : 's'}` : formatMoney(value, 'INR'));
  if (!max) {
    $('chartPeak').textContent = '';
    wrap.appendChild(el('div', 'chart-empty', `No ${metric === 'sales' ? 'orders' : 'India revenue'} in this period yet.`));
  } else {
    const peakIndex = values.indexOf(max);
    $('chartPeak').textContent = `Peak ${fmt(max)} · ${shortDate(buckets[peakIndex].day)}`;
    const width = 1000; const height = 240; const gap = buckets.length > 60 ? 2 : 4;
    const barWidth = (width - gap * (buckets.length - 1)) / buckets.length;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`); svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', `${$('chartCaption').textContent}. Total ${fmt(total)}. Peak ${fmt(max)}.`);
    const avgY = height - (average / max) * (height - 12);
    buckets.forEach((bucket, index) => {
      const value = values[index];
      const barHeight = value ? Math.max(4, (value / max) * (height - 12)) : 3;
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(index * (barWidth + gap))); rect.setAttribute('y', String(height - barHeight));
      rect.setAttribute('width', String(Math.max(1, barWidth))); rect.setAttribute('height', String(barHeight));
      rect.setAttribute('rx', String(Math.min(4, barWidth / 2)));
      rect.setAttribute('fill', !value ? '#e4e5ea' : value > average ? '#7be38a' : '#c9ccd3');
      rect.dataset.index = index;
      svg.appendChild(rect);
    });
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '0'); line.setAttribute('x2', String(width)); line.setAttribute('y1', String(avgY)); line.setAttribute('y2', String(avgY));
    line.setAttribute('stroke', '#16181d'); line.setAttribute('stroke-opacity', '.25'); line.setAttribute('stroke-dasharray', '6 6'); line.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.appendChild(line);
    wrap.appendChild(svg);
    const tip = el('div', 'chart-tip hidden'); wrap.appendChild(tip);
    const showTip = (clientX) => {
      const box = svg.getBoundingClientRect();
      const index = Math.min(buckets.length - 1, Math.max(0, Math.floor(((clientX - box.left) / box.width) * buckets.length)));
      const bucket = buckets[index];
      tip.replaceChildren(el('strong', '', fmt(values[index])), document.createTextNode(`${data.days > 90 ? 'Week of ' : ''}${shortDate(bucket.day)}${metric !== 'sales' ? ` · ${formatCount(bucket.sales)} orders` : ''}${bucket.usdCents ? ` · +${formatMoney(bucket.usdCents, 'USD')}` : ''}`));
      tip.classList.remove('hidden');
      const x = ((index + 0.5) / buckets.length) * box.width;
      const barTop = box.height - (values[index] / max) * (box.height - 12);
      tip.style.left = `${Math.min(box.width - 70, Math.max(70, x))}px`;
      tip.style.top = `${Math.max(40, barTop)}px`;
      svg.querySelectorAll('rect').forEach((rect) => rect.setAttribute('opacity', Number(rect.dataset.index) === index ? '1' : '.55'));
    };
    svg.addEventListener('pointermove', (event) => showTip(event.clientX));
    svg.addEventListener('pointerleave', () => { tip.classList.add('hidden'); svg.querySelectorAll('rect').forEach((rect) => rect.setAttribute('opacity', '1')); });
  }
  const labels = 6;
  for (let i = 0; i < labels; i += 1) {
    const index = Math.round((i / (labels - 1)) * (buckets.length - 1));
    axis.appendChild(el('span', '', shortDate(buckets[index].day)));
  }
}

function attentionButton(label, note, count, tone, onClick) {
  const button = el('button', `attention-item ${tone}`); button.type = 'button';
  const text = el('span', '', label); text.appendChild(el('small', '', note));
  button.append(text, el('b', 'num', typeof count === 'number' ? formatCount(count) : count));
  button.addEventListener('click', onClick);
  return button;
}

function goToSales(status, extra = {}) {
  purchaseState.status = status; purchaseState.email = extra.email || '';
  if (extra.email !== undefined) purchaseState.email = extra.email;
  syncPurchaseControls();
  purchasePager.reset();
  loaded.add('purchases');
  activateTab('purchases');
  loadPurchases();
}

function goToPartners(status) {
  partnerFilter.status = status; partnerPager.reset();
  setActiveChip('partnerStatusChips', status);
  activateTab('influencers');
  renderPartners();
}

function renderAttention(data) {
  const a = data.attention;
  const list = $('attentionList');
  list.replaceChildren();
  const owedInr = data.partners.outstanding.find((item) => item.currency === 'INR');
  const owedUsd = data.partners.outstanding.find((item) => item.currency === 'USD');
  const items = [];
  if (a.open_support) items.push(attentionButton('Open support cases', 'Customers waiting for a reply', a.open_support, 'alert', () => goToSales('support')));
  if (a.refund_attention) items.push(attentionButton('Refunds to process', 'Requested or approved, not yet processed', a.refund_attention, 'alert', () => goToSales('refund')));
  if (a.awaiting_reconciliation) items.push(attentionButton('Payments to check', 'Expired checkouts that may have been paid', a.awaiting_reconciliation, 'alert', () => { activateTab('operations'); $('paymentRecoveryCard').scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
  if (!a.paymentsReady) items.push(attentionButton('Payments not fully set up', 'Razorpay keys or webhook secret missing', '!', 'alert', () => activateTab('operations')));
  if (!a.legalProfileComplete) items.push(attentionButton('Legal details incomplete', 'Required on the public legal page', '!', 'alert', () => { activateTab('operations'); $('businessSettingsForm').scrollIntoView({ behavior: 'smooth', block: 'center' }); }));
  // A partner can be owed in both currencies, so show the larger per-currency count instead of adding them.
  if (owedInr || owedUsd) items.push(attentionButton('Partner payouts owed', [owedInr && formatMoney(owedInr.owedPaise, 'INR'), owedUsd && formatMoney(owedUsd.owedPaise, 'USD')].filter(Boolean).join(' · '), Math.max(owedInr?.partners || 0, owedUsd?.partners || 0), '', () => goToPartners('owed')));
  if (a.missingUpi) items.push(attentionButton('Partners without a UPI ID', 'They can’t be paid until they add one', a.missingUpi, '', () => goToPartners('noupi')));
  const alerts = items.filter((item) => item.classList.contains('alert')).length;
  if (!items.length) items.push(attentionButton('All clear', 'Nothing needs your attention right now', '✓', 'ok', () => activateTab('operations')));
  list.append(...items);
  $('attentionTotal').textContent = alerts ? `${alerts} to fix` : 'All clear';
  const salesCount = (a.open_support || 0) + (a.refund_attention || 0);
  $('salesAttentionCount').textContent = salesCount; $('salesAttentionCount').classList.toggle('hidden', !salesCount);
  const opsCount = (a.awaiting_reconciliation ? 1 : 0) + (a.paymentsReady ? 0 : 1) + (a.legalProfileComplete ? 0 : 1);
  $('opsAttentionCount').textContent = opsCount; $('opsAttentionCount').classList.toggle('hidden', !opsCount);
}

function miniRow(primary, secondary, right, onClick) {
  const row = el(onClick ? 'button' : 'div', 'mini-row');
  if (onClick) { row.type = 'button'; row.style.cssText = 'width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent;padding:10px 0;min-height:0;white-space:normal;font-weight:400'; row.addEventListener('click', onClick); }
  const left = el('div'); left.append(el('div', 'primary-line', primary), el('div', 'secondary-line', secondary));
  row.append(left, right);
  return row;
}

function renderOverview(data) {
  overviewState.data = data;
  const periodLabel = data.days === 365 ? 'last 12 months' : `last ${data.days} days`;
  $('overviewPeriodLabel').textContent = periodLabel;
  renderHeroAmount(data.current.inr_paise);
  deltaPill($('overviewRevenueDelta'), data.current.inr_paise, data.previous.inr_paise);
  $('overviewRevenueSub').textContent = `India revenue${data.current.usd_cents ? ` · plus ${formatMoney(data.current.usd_cents, 'USD')} international` : ''} · previous period ${formatMoney(data.previous.inr_paise, 'INR')}`;
  $('kpiSales').textContent = formatCount(data.current.sales);
  deltaPill($('kpiSalesDelta'), data.current.sales, data.previous.sales);
  $('kpiCustomers').textContent = formatCount(data.current.customers);
  deltaPill($('kpiCustomersDelta'), data.current.customers, data.previous.customers);
  $('kpiAverage').textContent = data.current.inr_sales ? formatMoney(Math.round(data.current.inr_paise / data.current.inr_sales), 'INR') : '—';
  $('kpiCouponShare').textContent = data.current.sales ? `${Math.round((data.current.coupon_sales / data.current.sales) * 100)}%` : '—';
  $('kpiCouponCount').textContent = `${formatCount(data.current.coupon_sales)} sales`;
  renderChart();
  renderAttention(data);

  const top = $('overviewTopCoupons'); top.replaceChildren();
  if (!data.topCoupons.length) top.appendChild(el('p', 'mini-empty', 'No coupon sales in this period.'));
  data.topCoupons.forEach((coupon) => {
    const right = el('div', 'amount', `${formatCount(coupon.sales)} sale${coupon.sales === 1 ? '' : 's'}`); right.style.fontWeight = '700';
    top.appendChild(miniRow(coupon.code, `${coupon.couponType === 'promotion' ? 'Promotion' : coupon.name || 'Partner'} · ${formatMoney(coupon.inrPaise, 'INR')}`, right, () => {
      if (coupon.couponType === 'promotion') { promotionFilter.query = coupon.code; $('promotionSearch').value = coupon.code; activateTab('coupons'); renderPromotionCoupons(); }
      else { partnerFilter.query = coupon.code; $('partnerSearch').value = coupon.code; activateTab('influencers'); renderPartners(); }
    }));
  });

  const recent = $('overviewRecent'); recent.replaceChildren();
  if (!data.recent.length) recent.appendChild(el('p', 'mini-empty', 'No purchases yet.'));
  data.recent.forEach((item) => {
    const right = el('div', 'amount', formatMoney(item.amountPaise, item.currency)); right.style.fontWeight = '700';
    recent.appendChild(miniRow(item.couple.displayName, `${item.email} · ${relativeTime(item.publishedAt)}`, right, () => {
      purchaseState.query = item.slug; $('purchaseSearch').value = item.slug; goToSales('all', { email: '' });
    }));
  });

  $('lifetimeSales').textContent = formatCount(data.lifetime.sales);
  $('lifetimeCustomers').textContent = formatCount(data.lifetime.customers);
  $('lifetimeInr').textContent = formatMoney(data.lifetime.inr_paise, 'INR', { compact: data.lifetime.inr_paise > 10000000 });
  $('lifetimeUsd').textContent = formatMoney(data.lifetime.usd_cents, 'USD');
  $('partnerActive').textContent = formatCount(data.partners.active_partners);
  $('partnerNew').textContent = formatCount(data.partners.new_partners);
  $('partnerOwedInr').textContent = formatMoney(data.partners.outstanding.find((x) => x.currency === 'INR')?.owedPaise || 0, 'INR');
  $('partnerOwedUsd').textContent = formatMoney(data.partners.outstanding.find((x) => x.currency === 'USD')?.owedPaise || 0, 'USD');
}

async function loadOverview() {
  const button = $('refreshOverviewBtn');
  button.setAttribute('aria-busy', 'true');
  try {
    renderOverview(await api(`/api/admin/overview?days=${overviewState.days}`));
  } catch (error) {
    if (error.status !== 401) {
      $('overviewRevenueSub').textContent = `Could not load the overview: ${error.message}`;
      toast(error.message, 'error');
    }
  } finally { button.removeAttribute('aria-busy'); }
}

$('overviewRange').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-days]'); if (!button) return;
  overviewState.days = Number(button.dataset.days);
  setActiveChip('overviewRange', button.dataset.days, 'days');
  loadOverview();
});
$('chartMetric').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-metric]'); if (!button) return;
  overviewState.metric = button.dataset.metric;
  setActiveChip('chartMetric', button.dataset.metric, 'metric');
  renderChart();
});
$('refreshOverviewBtn').addEventListener('click', () => loadOverview());
window.addEventListener('resize', () => { if (currentTab === 'overview' && overviewState.data) renderChart(); });

function setActiveChip(containerId, value, key = 'status') {
  document.querySelectorAll(`#${containerId} button[data-${key}]`).forEach((button) => {
    const active = button.dataset[key] === String(value);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

/* ======================================================================
   Sales (purchases)
   ====================================================================== */

const purchaseState = { query: '', range: 'all', status: 'all', currency: '', sort: 'newest', email: '', total: 0, rows: [] };
const purchaseRows = $('purchaseRows');
const purchasesMessage = $('purchasesMessage');
const purchaseDetail = $('purchaseDetail');
const purchasePager = createPager($('purchasePager'), () => loadPurchases(), { label: 'sales' });
let selectedPurchase = null;
let loadedInvitationConfig = null;
let previewPayload = null;
let adminDoors = [];
let editorDirty = false;
let purchaseRequest = 0;

WEDDING_TRACKS.forEach((track) => {
  const option = document.createElement('option'); option.value = track.id; option.textContent = `${track.title} — ${track.artist}`;
  $('adminMusic').appendChild(option);
});

function syncPurchaseControls() {
  $('purchaseSearch').value = purchaseState.query;
  $('purchaseRange').value = purchaseState.range;
  $('purchaseCurrency').value = purchaseState.currency;
  $('purchaseSort').value = purchaseState.sort;
  setActiveChip('purchaseStatusChips', purchaseState.status);
  $('purchaseEmailTag').classList.toggle('hidden', !purchaseState.email);
  $('purchaseEmailTagText').textContent = purchaseState.email ? `Customer: ${purchaseState.email}` : '';
}

function purchaseParams(limit, offset) {
  const params = new URLSearchParams({ q: purchaseState.query, range: purchaseState.range, status: purchaseState.status, sort: purchaseState.sort, limit: String(limit), offset: String(offset) });
  if (purchaseState.currency) params.set('currency', purchaseState.currency);
  if (purchaseState.email) params.set('email', purchaseState.email);
  return params;
}

function statusPills(purchase) {
  const pills = [];
  if (purchase.lifecycleStatus === 'archived') pills.push(pill('Archived', 'warn'));
  if (purchase.supportStatus === 'open') pills.push(pill('Support open', 'bad'));
  else if (purchase.supportStatus === 'resolved') pills.push(pill('Support resolved', 'good'));
  if (purchase.refundStatus && purchase.refundStatus !== 'none') pills.push(pill(`Refund ${purchase.refundStatus}`, ['requested', 'approved'].includes(purchase.refundStatus) ? 'bad' : purchase.refundStatus === 'processed' ? 'warn' : ''));
  return pills;
}

function markSelectedRow() {
  purchaseRows.querySelectorAll('tr').forEach((row) => row.classList.toggle('selected', Boolean(selectedPurchase) && row.dataset.slug === selectedPurchase.slug));
}

function renderPurchaseRows() {
  purchaseRows.replaceChildren();
  const empty = purchaseState.rows.length === 0;
  $('purchaseTableWrap').classList.toggle('hidden', empty);
  $('purchasesEmpty').classList.toggle('hidden', !empty);
  purchaseState.rows.forEach((purchase) => {
    const row = el('tr', 'clickable'); row.dataset.slug = purchase.slug; row.tabIndex = 0;
    const customer = el('td'); customer.append(el('div', 'primary-line', purchase.couple.displayName), el('div', 'secondary-line', purchase.email));
    const invitation = el('td');
    const link = el('a', 'primary-line', purchase.slug); link.href = purchase.invitationUrl; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.addEventListener('click', (event) => event.stopPropagation());
    const meta = el('div', 'door-row'); meta.style.marginTop = '4px';
    meta.append(...statusPills(purchase));
    if (!meta.children.length) meta.appendChild(el('span', 'secondary-line', purchase.hasMusic ? 'Music included' : 'No music'));
    invitation.append(link, meta);
    const event = el('td'); event.append(el('div', 'primary-line', purchase.event.date || 'Date not provided'), el('div', 'secondary-line', purchase.event.venue || 'Venue not provided'));
    const amount = el('td', 'right'); amount.append(el('div', 'primary-line amount', formatMoney(purchase.amountPaise, purchase.currency)), el('div', 'secondary-line', purchase.paymentProvider === 'paypal' ? 'PayPal' : purchase.currency === 'USD' ? 'International' : 'India'));
    const published = el('td'); published.append(el('div', 'primary-line', formatPurchaseDate(purchase.publishedAt)), el('div', 'secondary-line', `${relativeTime(purchase.publishedAt)} · ${purchase.signedInPurchase ? 'Account' : 'Guest'}`));
    const action = el('td', 'right'); action.appendChild(el('div', 'row-actions'));
    action.firstChild.append(makeButton('Copy link', (_, button) => copyWithFeedback(button, purchase.invitationUrl, 'Invitation link copied.')), makeButton('Open', () => showPurchaseDetail(purchase)));
    row.append(customer, invitation, event, amount, published, action);
    row.addEventListener('click', () => showPurchaseDetail(purchase));
    row.addEventListener('keydown', (keyEvent) => { if (keyEvent.key === 'Enter') showPurchaseDetail(purchase); });
    purchaseRows.appendChild(row);
  });
  purchasePager.render(purchaseState.total);
  markSelectedRow();
}

function renderPurchaseStats(stats) {
  $('metricTotalSales').textContent = formatCount(stats.totalSales);
  $('metricCustomers').textContent = formatCount(stats.uniqueCustomers);
  $('metricRevenue').textContent = `${formatMoney(stats.recordedRevenuePaise, 'INR')} · ${formatMoney(stats.recordedRevenueUsdCents || 0, 'USD')}`;
  $('metricRevenueNote').textContent = stats.legacySales ? `Recorded revenue · ${stats.legacySales} early sale${stats.legacySales === 1 ? '' : 's'} had no amount` : 'Recorded revenue · India · International';
  $('metricLast30').textContent = formatCount(stats.last30Days);
  $('metricMusicUsage').textContent = `Sales in the last 30 days · ${formatCount(stats.withMusic)} with music`;
}

async function loadPurchases() {
  const request = ++purchaseRequest;
  setMessage(purchasesMessage, '');
  if (!purchaseState.rows.length) skeletonRows(purchaseRows, 6);
  else purchaseRows.style.opacity = '.5';
  $('refreshPurchasesBtn').setAttribute('aria-busy', 'true');
  try {
    const result = await api(`/api/admin/purchases?${purchaseParams(purchasePager.state.pageSize, purchasePager.offset)}`);
    if (request !== purchaseRequest) return false;
    purchaseState.rows = result.purchases;
    purchaseState.total = result.pagination.total;
    if (!purchaseState.rows.length && purchaseState.total && purchasePager.state.page > 1) { purchasePager.reset(); return loadPurchases(); }
    renderPurchaseStats(result.stats);
    renderPurchaseRows();
    $('purchasesSyncedAt').textContent = `Updated ${new Intl.DateTimeFormat('en-IN', { timeStyle: 'short' }).format(new Date())}`;
    return true;
  } catch (error) {
    if (request !== purchaseRequest) return false;
    purchaseState.rows = []; purchaseState.total = 0;
    renderPurchaseRows();
    $('purchasesEmpty').classList.add('hidden');
    if (error.status !== 401) setMessage(purchasesMessage, `Could not load sales: ${error.message}`, 'error');
    return false;
  } finally {
    if (request === purchaseRequest) { purchaseRows.style.opacity = ''; $('refreshPurchasesBtn').removeAttribute('aria-busy'); }
  }
}

$('purchaseFilters').addEventListener('submit', (event) => {
  event.preventDefault();
  purchaseState.query = $('purchaseSearch').value.trim();
  purchaseState.range = $('purchaseRange').value;
  purchaseState.currency = $('purchaseCurrency').value;
  purchaseState.sort = $('purchaseSort').value;
  purchasePager.reset();
  loadPurchases();
});
['purchaseRange', 'purchaseCurrency', 'purchaseSort'].forEach((id) => $(id).addEventListener('change', () => $('purchaseFilters').requestSubmit()));
let purchaseSearchTimer;
$('purchaseSearch').addEventListener('input', () => { clearTimeout(purchaseSearchTimer); purchaseSearchTimer = setTimeout(() => $('purchaseFilters').requestSubmit(), 400); });
$('purchaseStatusChips').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]'); if (!button) return;
  purchaseState.status = button.dataset.status;
  setActiveChip('purchaseStatusChips', purchaseState.status);
  purchasePager.reset();
  loadPurchases();
});
$('clearPurchaseEmailBtn').addEventListener('click', () => { purchaseState.email = ''; syncPurchaseControls(); purchasePager.reset(); loadPurchases(); });
$('refreshPurchasesBtn').addEventListener('click', () => loadPurchases().then((ok) => { if (ok) toast('Sales refreshed.', 'info', { timeout: 1800 }); }));

$('exportPurchasesBtn').addEventListener('click', (event) => withBusy(event.currentTarget, async () => {
  const rows = [];
  const pageSize = 100;
  let total = Infinity;
  for (let offset = 0; offset < total && offset < 5000; offset += pageSize) {
    const result = await api(`/api/admin/purchases?${purchaseParams(pageSize, offset)}`);
    total = result.pagination.total;
    rows.push(...result.purchases);
    if (!result.purchases.length) break;
  }
  if (!rows.length) { toast('There are no matching sales to export.', 'info'); return; }
  downloadCsv(`invitestory-sales-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Published', 'Customer email', 'Groom', 'Bride', 'Invitation slug', 'Invitation URL', 'Event date', 'Venue', 'Amount', 'Currency', 'Payment ID', 'Order ID', 'Support', 'Refund', 'Status', 'Music', 'Meta email matching consent'],
    rows.map((p) => [formatPurchaseDate(p.publishedAt, true), p.email, p.couple.groom, p.couple.bride, p.slug, p.invitationUrl, p.event.date, p.event.venue,
      p.amountPaise == null ? '' : (p.amountPaise / 100).toFixed(2), p.currency, p.paymentId, p.orderId, p.supportStatus, p.refundStatus, p.lifecycleStatus, p.hasMusic ? 'Yes' : 'No', p.marketingEmailConsent ? 'Yes' : 'No']));
  toast(`Exported ${formatCount(rows.length)} sale${rows.length === 1 ? '' : 's'}${total > rows.length ? ` (first ${formatCount(rows.length)} of ${formatCount(total)})` : ''}.`);
}, { busyLabel: 'Exporting…' }));

/* ---------- Sale drawer ---------- */

function renderPurchaseMeta(purchase) {
  $('detailCouple').textContent = purchase.couple.displayName;
  $('detailEmail').textContent = purchase.email;
  $('detailBadges').replaceChildren(pill(formatMoney(purchase.amountPaise, purchase.currency), 'dark'), ...statusPills(purchase));
  const invitationLink = $('detailInvitationLink');
  invitationLink.href = purchase.invitationUrl; invitationLink.textContent = purchase.invitationUrl.replace('https://', '');
  $('detailOpenLink').href = purchase.invitationUrl;
  $('detailDate').textContent = [purchase.event.date, purchase.event.time].filter(Boolean).join(' · ') || 'Not provided';
  $('detailVenue').textContent = [purchase.event.venue, purchase.event.address].filter(Boolean).join(' — ') || 'Not provided';
  $('detailPaymentId').textContent = purchase.paymentId || 'Not recorded';
  $('detailOrderId').textContent = purchase.orderId || 'Not recorded';
  $('detailAmount').textContent = formatMoney(purchase.amountPaise, purchase.currency);
  $('detailPublished').textContent = formatPurchaseDate(purchase.publishedAt, true);
  $('detailMedia').textContent = `${purchase.hasMusic ? 'Music included' : 'No music'} · ${purchase.hasShareImage ? 'Share image ready' : 'No share image'}`;
  $('detailDesign').textContent = `${purchase.theme || 'Default theme'} · Door ${purchase.doorStyleId || 'default'}`;
  $('detailConsent').textContent = purchase.termsVersion ? `${purchase.termsVersion} · ${formatPurchaseDate(purchase.termsAcceptedAt, true)}` : 'Legacy purchase — not recorded';
  $('detailMarketingConsent').textContent = purchase.marketingEmailConsent ? `Opted in · ${formatPurchaseDate(purchase.marketingConsentAt, true)}` : 'Not opted in';
  $('detailSupportStatus').textContent = purchase.supportStatus || 'none';
  $('detailRefundStatus').textContent = purchase.refundStatus || 'none';
  $('detailSupportSelect').value = purchase.supportStatus || 'none';
  $('detailRefundSelect').value = purchase.refundStatus || 'none';
  $('detailAdminNote').value = purchase.adminNote || '';
  $('archiveInvitationBtn').textContent = purchase.lifecycleStatus === 'archived' ? 'Restore invitation' : 'Archive invitation';
  const mapLink = $('detailMapLink');
  mapLink.classList.toggle('hidden', !purchase.event.mapUrl);
  mapLink.href = purchase.event.mapUrl || '#';
  setMessage($('purchaseOpsMessage'), '');
}

async function showPurchaseDetail(purchase, { reloadEditor = true } = {}) {
  if (reloadEditor && editorDirty && selectedPurchase && selectedPurchase.slug !== purchase.slug) {
    const discard = await confirmDialog({ title: 'Discard unsaved changes?', body: `You have unpublished edits to ${selectedPurchase.slug}. Opening another sale will discard them.`, confirmLabel: 'Discard and open', danger: true });
    if (!discard) return;
  }
  selectedPurchase = purchase;
  renderPurchaseMeta(purchase);
  markSelectedRow();
  if (openDrawerEl !== purchaseDetail) { drawerOpener = document.activeElement; openDrawer(purchaseDetail); }
  if (reloadEditor) {
    purchaseDetail.querySelector('.drawer-body').scrollTop = 0;
    if (!loaded.has('doors')) { loaded.add('doors'); loadDoors(); }
    loadInvitationEditor();
  }
}

function setEditorDirty(value) {
  editorDirty = value;
  $('editorDirtyDot').classList.toggle('hidden', !value);
}

function setInvitationEditorFields(slug, rootDomain, config) {
  loadedInvitationConfig = config;
  $('adminInvitationSlug').value = slug;
  $('adminDomainSuffix').textContent = `.${rootDomain}`;
  $('adminGroom').value = config.couple?.groom || '';
  $('adminBride').value = config.couple?.bride || '';
  $('adminTagline').value = config.invitationTagline || '';
  $('adminConnector').value = config.couple?.connector || '&';
  $('adminOccasion').value = config.event?.occasionType || 'wedding';
  $('adminOccasionLabel').value = config.event?.occasionLabel || '';
  $('adminInvocation').value = config.headerInvocation || '';
  $('adminGreeting').value = config.greetingSubtitle || '';
  $('adminDay').value = config.event?.dayOfWeek || '';
  $('adminDateNum').value = config.event?.dateNum || '';
  $('adminMonth').value = config.event?.month || '';
  $('adminYear').value = config.event?.year || '';
  $('adminEventTime').value = config.event?.time || '';
  $('adminVenue').value = config.event?.venueName || '';
  $('adminAddress').value = config.event?.locationAddress || '';
  $('adminMapUrl').value = config.event?.mapUrl || '';
  $('adminRsvp').value = config.event?.rsvpPhone || '';
  $('adminRevealLabel').value = config.event?.revealButtonLabel || '';
  $('adminDressCode').value = config.event?.dressCode || '';
  $('adminItineraryTitle').value = config.event?.itineraryTitle || '';
  $('adminItinerary').value = (config.event?.itinerary || []).map((item) => [item.time, item.title, item.description].join(' | ')).join('\n');
  $('adminQuote').value = config.closing?.quote || '';
  $('adminAttribution').value = config.closing?.attribution || '';
  $('adminCalendarLabel').value = config.actions?.calendarLabel || '';
  $('adminLocationLabel').value = config.actions?.locationLabel || '';
  $('adminRsvpLabel').value = config.actions?.rsvpLabel || '';
  $('adminReplayLabel').value = config.actions?.replayLabel || '';
  $('adminTheme').value = config.theme || 'champagne';
  ensureDoorOption(config.doorStyleId);
  $('adminDoor').value = config.doorStyleId || '1';
  $('adminMusic').value = config.media?.audioTrackId || '';
  $('notifyCustomerCheck').checked = false;
  $('notifyCustomerCheck').disabled = false;
  $('addressChangeWarning').textContent = 'The public address has not changed.';
  setMessage($('adminSlugMessage'), 'Current public address', 'success');
  $('adminConfigJson').value = JSON.stringify(config, null, 2);
  setMessage($('invitationEditorMessage'), '');
  setEditorDirty(false);
}

async function loadInvitationEditor() {
  if (!selectedPurchase) return;
  const slug = selectedPurchase.slug;
  const message = $('invitationEditorMessage');
  const form = $('invitationEditorForm');
  form.style.opacity = '.5'; form.inert = true;
  setMessage(message, 'Loading live content…');
  try {
    const result = await api(`/api/admin/invitations/${encodeURIComponent(slug)}`);
    if (selectedPurchase?.slug !== slug) return;
    setInvitationEditorFields(result.slug, result.rootDomain, result.config);
  } catch (error) {
    if (error.status !== 401) setMessage(message, `Could not load the invitation content: ${error.message}`, 'error');
  } finally { form.style.opacity = ''; form.inert = false; }
}

$('invitationEditorForm').addEventListener('input', () => setEditorDirty(true));
$('invitationEditorForm').addEventListener('change', (event) => { if (event.target.id !== 'notifyCustomerCheck') setEditorDirty(true); });

$('reloadInvitationEditorBtn').addEventListener('click', async () => {
  if (editorDirty && !(await confirmDialog({ title: 'Discard your edits?', body: 'The form will go back to the live invitation content.', confirmLabel: 'Discard edits', danger: true }))) return;
  await loadInvitationEditor();
  toast('Edits discarded.', 'info');
});

/** Applies an action to the open sale, refreshes the table, and keeps the drawer (and any editor changes) in place. */
async function updateSelectedInvitation(payload) {
  const slug = selectedPurchase.slug;
  const result = await api(`/api/admin/invitations/${encodeURIComponent(slug)}`, jsonBody('PATCH', payload));
  await loadPurchases();
  const refreshed = purchaseState.rows.find((item) => item.slug === slug);
  if (refreshed && selectedPurchase?.slug === slug) {
    selectedPurchase = refreshed;
    renderPurchaseMeta(refreshed);
  } else if (selectedPurchase?.slug === slug) {
    if (payload.action === 'update') Object.assign(selectedPurchase, { supportStatus: result.supportStatus, refundStatus: result.refundStatus, adminNote: result.adminNote });
    if (result.lifecycleStatus) selectedPurchase.lifecycleStatus = result.lifecycleStatus;
    renderPurchaseMeta(selectedPurchase);
  }
  if (overviewState.data) loadOverview();
  if (loaded.has('operations')) loadOperations();
  return result;
}

$('copyInvitationLinkBtn').addEventListener('click', (event) => {
  if (selectedPurchase) copyWithFeedback(event.currentTarget, selectedPurchase.invitationUrl, 'Invitation link copied.');
});

$('savePurchaseOpsBtn').addEventListener('click', (event) => withBusy(event.currentTarget, async () => {
  await updateSelectedInvitation({ action: 'update', supportStatus: $('detailSupportSelect').value, refundStatus: $('detailRefundSelect').value, adminNote: $('detailAdminNote').value });
  setMessage($('purchaseOpsMessage'), `Saved ${new Intl.DateTimeFormat('en-IN', { timeStyle: 'short' }).format(new Date())}.`, 'success');
  toast('Support details saved.');
}, { busyLabel: 'Saving…', errorTarget: $('purchaseOpsMessage') }));

$('resendReceiptBtn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (!selectedPurchase) return;
  if (!(await confirmDialog({ title: 'Resend the receipt?', body: `The purchase receipt will be emailed again to ${selectedPurchase.email}.`, confirmLabel: 'Send receipt' }))) return;
  withBusy(button, async () => {
    await updateSelectedInvitation({ action: 'resend-receipt' });
    toast(`Receipt sent to ${selectedPurchase.email}.`);
  }, { busyLabel: 'Sending…' });
});

$('archiveInvitationBtn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (!selectedPurchase) return;
  const action = selectedPurchase.lifecycleStatus === 'archived' ? 'restore' : 'archive';
  if (action === 'archive' && !(await confirmDialog({ title: 'Archive this invitation?', body: 'The invitation and its media go offline for guests. You can restore it later.', confirmLabel: 'Archive', danger: true }))) return;
  withBusy(button, async () => {
    await updateSelectedInvitation({ action });
    toast(action === 'archive' ? 'Invitation archived. Guests can no longer open it.' : 'Invitation restored and live again.');
  }, { busyLabel: action === 'archive' ? 'Archiving…' : 'Restoring…' });
});

$('deleteInvitationBtn').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  if (!selectedPurchase) return;
  const slug = selectedPurchase.slug;
  const confirmed = await confirmDialog({ title: 'Permanently delete this invitation?', body: 'The invitation, its custom media and its sale record are deleted, so it will no longer count in sales totals or exports. This cannot be undone. Consider archiving instead.', confirmLabel: 'Delete forever', danger: true, requireText: slug });
  if (!confirmed) return;
  withBusy(button, async () => {
    await api(`/api/admin/invitations/${encodeURIComponent(slug)}`, jsonBody('PATCH', { action: 'delete', confirmSlug: slug }));
    setEditorDirty(false);
    closeDrawer(purchaseDetail);
    await loadPurchases();
    toast(`${slug} was permanently deleted.`);
  }, { busyLabel: 'Deleting…' });
});

$('adminInvitationSlug').addEventListener('input', (event) => {
  event.target.value = event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').replace(/-{2,}/g, '-').slice(0, 40);
  const changed = event.target.value !== selectedPurchase?.slug;
  $('notifyCustomerCheck').checked = changed || $('notifyCustomerCheck').checked;
  $('notifyCustomerCheck').disabled = changed;
  const suffix = $('adminDomainSuffix').textContent;
  $('addressChangeWarning').textContent = changed
    ? `Current: ${selectedPurchase.slug}${suffix} · Proposed: ${event.target.value}${suffix}. The customer will be emailed.`
    : 'The public address has not changed.';
  clearTimeout(window.adminSlugTimer);
  if (!changed) return setMessage($('adminSlugMessage'), 'Current public address', 'success');
  setMessage($('adminSlugMessage'), 'Checking availability…');
  window.adminSlugTimer = setTimeout(async () => {
    try {
      const result = await api(`/api/slugs/${encodeURIComponent(event.target.value)}`);
      setMessage($('adminSlugMessage'), result.available ? 'This new address is available.' : 'This address is already in use.', result.available ? 'success' : 'error');
    } catch (error) { setMessage($('adminSlugMessage'), error.message, 'error'); }
  }, 350);
  return undefined;
});

function collectInvitationEditorPayload() {
  let config;
  try { config = JSON.parse($('adminConfigJson').value); }
  catch { throw new Error('The advanced content JSON is not valid. Fix it or discard changes.'); }
  config.couple = config.couple || {};
  config.event = config.event || {};
  config.closing = config.closing || {};
  config.actions = config.actions || {};
  config.media = config.media || {};
  config.couple.groom = $('adminGroom').value;
  config.couple.bride = $('adminBride').value;
  config.couple.connector = $('adminConnector').value;
  config.event.occasionType = $('adminOccasion').value;
  config.event.occasionLabel = $('adminOccasionLabel').value;
  config.headerInvocation = $('adminInvocation').value;
  config.greetingSubtitle = $('adminGreeting').value;
  config.invitationTagline = $('adminTagline').value;
  config.event.dayOfWeek = $('adminDay').value;
  config.event.dateNum = $('adminDateNum').value;
  config.event.month = $('adminMonth').value;
  config.event.year = $('adminYear').value;
  config.event.time = $('adminEventTime').value;
  config.event.venueName = $('adminVenue').value;
  config.event.locationAddress = $('adminAddress').value;
  config.event.mapUrl = $('adminMapUrl').value;
  config.event.rsvpPhone = $('adminRsvp').value;
  config.event.revealButtonLabel = $('adminRevealLabel').value;
  config.event.dressCode = $('adminDressCode').value;
  config.event.itineraryTitle = $('adminItineraryTitle').value;
  config.event.itinerary = $('adminItinerary').value.split('\n').filter((line) => line.trim()).map((line) => {
    const [time = '', title = '', ...description] = line.split('|');
    return { time: time.trim(), title: title.trim(), description: description.join('|').trim() };
  });
  config.closing.quote = $('adminQuote').value;
  config.closing.attribution = $('adminAttribution').value;
  config.actions.calendarLabel = $('adminCalendarLabel').value;
  config.actions.locationLabel = $('adminLocationLabel').value;
  config.actions.rsvpLabel = $('adminRsvpLabel').value;
  config.actions.replayLabel = $('adminReplayLabel').value;
  config.theme = $('adminTheme').value;
  // The design list loads separately; never publish an empty design if it hasn't arrived.
  config.doorStyleId = $('adminDoor').value || loadedInvitationConfig?.doorStyleId || config.doorStyleId;
  config.media.audioTrackId = $('adminMusic').value || null;
  config.media.hasCustomAudio = !config.media.audioTrackId && Boolean(config.media.hasCustomAudio);
  const slug = $('adminInvitationSlug').value;
  if (!/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/.test(slug)) throw new Error('Use a valid subdomain with 3–40 letters, numbers or hyphens.');
  return { slug, config, notifyCustomer: slug !== selectedPurchase.slug || $('notifyCustomerCheck').checked };
}

function renderInvitationPreview(payload) {
  const { config, slug } = payload;
  const occasion = config.event.occasionLabel || config.event.occasionType || 'Wedding';
  $('previewUrl').textContent = `Will publish to https://${slug}${$('adminDomainSuffix').textContent}${payload.notifyCustomer ? ' · the customer will be emailed' : ''}`;
  const preview = $('previewInvitation'); preview.replaceChildren();
  const eyebrow = el('span', 'eyebrow', config.headerInvocation || `You are invited · ${occasion}`);
  const title = document.createElement('h2'); title.append(document.createTextNode(config.couple.groom || 'First name'), document.createElement('br'));
  const connector = el('i', '', config.couple.connector || '&'); title.append(connector, document.createElement('br'), document.createTextNode(config.couple.bride || 'Second name'));
  const tagline = el('p', '', config.invitationTagline || config.greetingSubtitle || '');
  const date = el('p', '', [config.event.dayOfWeek, config.event.dateNum, config.event.month, config.event.year, config.event.time].filter(Boolean).join(' · '));
  const venue = el('p', '', [config.event.venueName, config.event.locationAddress].filter(Boolean).join(' — '));
  preview.append(eyebrow, title, tagline, date, venue);
}

$('invitationEditorForm').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    previewPayload = collectInvitationEditorPayload();
    renderInvitationPreview(previewPayload);
    setMessage($('previewPublishMessage'), '');
    $('invitationPreviewOverlay').classList.remove('hidden');
    $('saveInvitationEditorBtn').focus();
  } catch (error) {
    setMessage($('invitationEditorMessage'), error.message, 'error');
    toast(error.message, 'error');
  }
});

function closeInvitationPreview() { $('invitationPreviewOverlay').classList.add('hidden'); }
$('closeInvitationPreviewBtn').addEventListener('click', closeInvitationPreview);
$('cancelInvitationPreviewBtn').addEventListener('click', closeInvitationPreview);
$('invitationPreviewOverlay').addEventListener('click', (event) => { if (event.target === event.currentTarget) closeInvitationPreview(); });

async function regenerateAdminShareImage(slug, config) {
  const door = adminDoors.find((item) => item.id === config.doorStyleId);
  if (!door?.posterUrl) return;
  const image = new Image();
  image.src = door.posterUrl;
  await image.decode();
  const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 630;
  const context = canvas.getContext('2d');
  const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
  const width = image.naturalWidth * scale; const height = image.naturalHeight * scale;
  context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  const shade = context.createLinearGradient(0, 0, canvas.width, 0); shade.addColorStop(0, 'rgba(7,7,9,.94)'); shade.addColorStop(0.7, 'rgba(7,7,9,.42)'); shade.addColorStop(1, 'rgba(7,7,9,.12)');
  context.fillStyle = shade; context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#ead795'; context.font = '600 24px Montserrat, Arial'; context.fillText('YOU ARE INVITED', 82, 105);
  context.fillStyle = '#fff8e8'; context.font = '500 62px Georgia, serif'; context.fillText(config.couple?.groom || '', 82, 220);
  context.fillStyle = '#d7bc62'; context.font = 'italic 40px Georgia, serif'; context.fillText(config.couple?.connector || '&', 82, 280);
  context.fillStyle = '#fff8e8'; context.font = '500 62px Georgia, serif'; context.fillText(config.couple?.bride || '', 125, 350);
  context.fillStyle = '#f4ead0'; context.font = '500 24px Montserrat, Arial'; context.fillText([config.event?.dayOfWeek, config.event?.dateNum, config.event?.month, config.event?.year].filter(Boolean).join(' · '), 82, 430);
  context.fillStyle = '#d8d1c3'; context.font = '400 21px Montserrat, Arial'; context.fillText(config.event?.venueName || '', 82, 480);
  const blob = await new Promise((resolve, reject) => canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('Could not create social artwork.'))), 'image/png'));
  const response = await fetch(`/api/admin/invitations/${encodeURIComponent(slug)}/share-image`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: blob });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not save social artwork.');
}

$('saveInvitationEditorBtn').addEventListener('click', (event) => {
  if (!selectedPurchase || !previewPayload) return;
  const previousSlug = selectedPurchase.slug;
  setMessage($('previewPublishMessage'), 'Publishing the reviewed changes…');
  withBusy(event.currentTarget, async () => {
    const result = await api(`/api/admin/invitations/${encodeURIComponent(previousSlug)}`, jsonBody('PATCH', { action: 'edit-live', ...previewPayload }));
    let artworkWarning = false;
    await regenerateAdminShareImage(result.slug, result.config).catch((error) => { artworkWarning = true; console.warn('Share preview regeneration failed', error); });
    closeInvitationPreview();
    setEditorDirty(false);
    await loadPurchases();
    const refreshed = purchaseState.rows.find((item) => item.slug === result.slug);
    if (refreshed) { selectedPurchase = refreshed; renderPurchaseMeta(refreshed); } else { selectedPurchase = { ...selectedPurchase, slug: result.slug, invitationUrl: result.url }; renderPurchaseMeta(selectedPurchase); }
    await loadInvitationEditor();
    toast(`Published${result.slug !== previousSlug ? ` at ${result.slug}` : ''}${previewPayload.notifyCustomer ? ' and the customer was emailed' : ''}.${artworkWarning ? ' The social preview image could not be refreshed.' : ''}`, artworkWarning ? 'info' : 'success');
  }, { busyLabel: 'Publishing…', errorTarget: $('previewPublishMessage') });
});

/* ======================================================================
   Customers
   ====================================================================== */

const customerState = { query: '', sort: 'recent', rows: [], total: 0 };
const customerPager = createPager($('customerPager'), () => loadCustomers(), { label: 'customers' });
let customerRequest = 0;

function customerParams(limit, offset) {
  return new URLSearchParams({ q: customerState.query, sort: customerState.sort, limit: String(limit), offset: String(offset) });
}

function renderCustomers() {
  const tbody = $('customerRows'); tbody.replaceChildren();
  const empty = !customerState.rows.length;
  $('customerTableWrap').classList.toggle('hidden', empty);
  $('customersEmpty').classList.toggle('hidden', !empty);
  customerState.rows.forEach((customer) => {
    const row = el('tr', 'clickable'); row.tabIndex = 0;
    const who = el('td'); who.append(el('div', 'primary-line', customer.email), el('div', 'secondary-line', `${customer.hasAccount ? 'Has an account' : 'Guest checkout'}${customer.marketingConsent ? ' · Email matching consent' : ''}`));
    const status = el('td'); const pills = el('div', 'door-row');
    if (customer.openSupport) pills.appendChild(pill(`${customer.openSupport} support open`, 'bad'));
    if (customer.refunds) pills.appendChild(pill(`${customer.refunds} refund${customer.refunds === 1 ? '' : 's'}`, 'warn'));
    if (customer.orders > 1) pills.appendChild(pill('Repeat buyer', 'good'));
    if (!pills.children.length) pills.appendChild(el('span', 'secondary-line', '—'));
    status.appendChild(pills);
    const action = el('td', 'right'); const actions = el('div', 'row-actions');
    actions.append(makeButton('Copy email', (_, button) => copyWithFeedback(button, customer.email, 'Email copied.')), makeButton('View sales', () => openCustomerSales(customer.email)));
    action.appendChild(actions);
    row.append(who, el('td', 'right num', formatCount(customer.orders)), el('td', 'right amount', customer.inrPaise ? formatMoney(customer.inrPaise, 'INR') : '—'), el('td', 'right amount', customer.usdCents ? formatMoney(customer.usdCents, 'USD') : '—'),
      el('td', '', formatPurchaseDate(customer.firstPurchaseAt)), el('td', '', `${formatPurchaseDate(customer.lastPurchaseAt)}`), status, action);
    row.addEventListener('click', () => openCustomerSales(customer.email));
    row.addEventListener('keydown', (event) => { if (event.key === 'Enter') openCustomerSales(customer.email); });
    tbody.appendChild(row);
  });
  customerPager.render(customerState.total);
}

function openCustomerSales(email) {
  purchaseState.query = ''; purchaseState.range = 'all'; purchaseState.currency = '';
  goToSales('all', { email });
}

async function loadCustomers() {
  const request = ++customerRequest;
  setMessage($('customersMessage'), '');
  if (!customerState.rows.length) skeletonRows($('customerRows'), 8);
  $('refreshCustomersBtn').setAttribute('aria-busy', 'true');
  try {
    const result = await api(`/api/admin/customers?${customerParams(customerPager.state.pageSize, customerPager.offset)}`);
    if (request !== customerRequest) return;
    customerState.rows = result.customers; customerState.total = result.pagination.total;
    renderCustomers();
  } catch (error) {
    if (request !== customerRequest) return;
    customerState.rows = []; customerState.total = 0; renderCustomers();
    $('customersEmpty').classList.add('hidden');
    if (error.status !== 401) setMessage($('customersMessage'), `Could not load customers: ${error.message}`, 'error');
  } finally { if (request === customerRequest) $('refreshCustomersBtn').removeAttribute('aria-busy'); }
}

$('customerFilters').addEventListener('submit', (event) => {
  event.preventDefault();
  customerState.query = $('customerSearch').value.trim();
  customerState.sort = $('customerSort').value;
  customerPager.reset();
  loadCustomers();
});
$('customerSort').addEventListener('change', () => $('customerFilters').requestSubmit());
let customerSearchTimer;
$('customerSearch').addEventListener('input', () => { clearTimeout(customerSearchTimer); customerSearchTimer = setTimeout(() => $('customerFilters').requestSubmit(), 400); });
$('refreshCustomersBtn').addEventListener('click', () => loadCustomers());
$('exportCustomersBtn').addEventListener('click', (event) => withBusy(event.currentTarget, async () => {
  const rows = []; let total = Infinity;
  for (let offset = 0; offset < total && offset < 5000; offset += 100) {
    const result = await api(`/api/admin/customers?${customerParams(100, offset)}`);
    total = result.pagination.total; rows.push(...result.customers);
    if (!result.customers.length) break;
  }
  if (!rows.length) { toast('There are no customers to export.', 'info'); return; }
  downloadCsv(`invitestory-customers-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Email', 'Orders', 'Spent INR', 'Spent USD', 'First purchase', 'Last purchase', 'Open support', 'Refunds', 'Has account', 'Meta email matching consent'],
    rows.map((c) => [c.email, c.orders, (c.inrPaise / 100).toFixed(2), (c.usdCents / 100).toFixed(2), formatPurchaseDate(c.firstPurchaseAt), formatPurchaseDate(c.lastPurchaseAt), c.openSupport, c.refunds, c.hasAccount ? 'Yes' : 'No', c.marketingConsent ? 'Yes' : 'No']));
  toast(`Exported ${formatCount(rows.length)} customer${rows.length === 1 ? '' : 's'}.`);
}, { busyLabel: 'Exporting…' }));

/* ======================================================================
   Coupons: promotions and partners
   ====================================================================== */

let allCoupons = [];
let editingCouponCode = '';
let editingPromotionCode = '';
const promotionFilter = { query: '', status: 'all', sort: 'newest' };
const partnerFilter = { query: '', status: 'all', sort: 'newest' };
const promotionPager = createPager($('promotionPager'), () => renderPromotionCoupons(), { label: 'coupons' });
const partnerPager = createPager($('partnerPager'), () => renderPartners(), { label: 'partners' });

function setReportCurrency(value) {
  reportingCurrency = value;
  $('couponReportCurrency').value = value;
  $('partnerReportCurrency').value = value;
}
['couponReportCurrency', 'partnerReportCurrency'].forEach((id) => $(id).addEventListener('change', (event) => {
  const { value } = event.target;
  setReportCurrency(value);
  loadCoupons().then((ok) => ok && toast(`Showing ${value === 'USD' ? 'international ($)' : 'India (₹)'} sales and payouts.`, 'info', { timeout: 2200 }));
}));

function sortCoupons(rows, sort) {
  const by = {
    newest: (a, b) => Number(b.created_at || 0) - Number(a.created_at || 0),
    uses: (a, b) => Number(b.sales || 0) - Number(a.sales || 0),
    sales: (a, b) => Number(b.sales || 0) - Number(a.sales || 0),
    revenue: (a, b) => Number(b.revenue_paise || 0) - Number(a.revenue_paise || 0),
    outstanding: (a, b) => Number(b.outstanding_paise || 0) - Number(a.outstanding_paise || 0),
    code: (a, b) => a.code.localeCompare(b.code),
    name: (a, b) => String(a.influencer_name || '').localeCompare(String(b.influencer_name || ''))
  }[sort] || (() => 0);
  return [...rows].sort(by);
}

function couponStatePill(coupon) { return pill(coupon.active ? 'Active' : 'Paused', coupon.active ? 'good' : ''); }

function promotionPayload(coupon, overrides = {}) {
  return { couponType: 'promotion', discountPercent: coupon.discount_bps / 100, maxRedemptions: coupon.max_redemptions || '', active: Boolean(coupon.active), notes: coupon.notes || '', ...overrides };
}

function partnerPayload(coupon, overrides = {}) {
  return { influencerName: coupon.influencer_name, influencerEmail: coupon.influencer_email, instagramId: coupon.instagram_id || '', upiId: coupon.upi_id || '', discountPercent: coupon.discount_bps / 100, commissionPercent: coupon.commission_bps / 100, active: Boolean(coupon.active), notes: coupon.notes || '', ...overrides };
}

async function toggleCoupon(coupon, button) {
  const pausing = Boolean(coupon.active);
  if (pausing && !(await confirmDialog({ title: `Pause ${coupon.code}?`, body: 'Customers will no longer be able to use this code at checkout until you activate it again.', confirmLabel: 'Pause coupon' }))) return;
  withBusy(button, async () => {
    const payload = coupon.coupon_type === 'promotion' ? promotionPayload(coupon, { active: !coupon.active }) : partnerPayload(coupon, { active: !coupon.active });
    await api(`/api/admin/coupons/${encodeURIComponent(coupon.code)}`, jsonBody('PATCH', payload));
    coupon.active = coupon.active ? 0 : 1;
    renderPromotionCoupons(); renderPartners();
    toast(`${coupon.code} is now ${coupon.active ? 'active' : 'paused'}.`);
  });
}

async function deleteCoupon(coupon, button) {
  const partner = coupon.coupon_type !== 'promotion';
  const ok = await confirmDialog({
    title: partner ? `Remove partner ${coupon.influencer_name}?` : `Delete coupon ${coupon.code}?`,
    body: partner ? 'Their coupon stops working. Sales, commission and payout records are kept.' : (Number(coupon.sales || 0) ? 'This coupon has been used, so it will be archived to keep its sales history.' : 'This unused coupon will be permanently deleted.'),
    confirmLabel: partner ? 'Remove partner' : 'Delete coupon', danger: true
  });
  if (!ok) return;
  withBusy(button, async () => {
    const result = await api(`/api/admin/coupons/${encodeURIComponent(coupon.code)}`, { method: 'DELETE' });
    allCoupons = allCoupons.filter((item) => item.code !== coupon.code);
    renderPromotionCoupons(); renderPartners();
    if (openDrawerEl?.id === 'partnerDrawer') closeDrawer();
    toast(partner ? `${coupon.influencer_name} was removed. Their records are kept.` : result.archived ? `${coupon.code} was removed; its sales history is kept.` : `${coupon.code} was deleted.`);
  });
}

async function copyReferralLink(code, button) {
  await copyWithFeedback(button, `${location.origin}/?ref=${encodeURIComponent(code)}`, `Share link for ${code} copied.`);
}

/* ---------- Promotions ---------- */

function resetPromotionForm() {
  editingPromotionCode = '';
  const form = $('promotionCouponForm');
  form.reset();
  $('promotionCode').disabled = false;
  $('promotionDiscount').value = '10';
  $('promotionActive').checked = true;
  $('promotionFormTitle').textContent = 'Create one coupon';
  $('savePromotionBtn').textContent = 'Create coupon';
  form.classList.add('hidden');
}

function editPromotion(coupon) {
  editingPromotionCode = coupon.code;
  $('promotionCode').value = coupon.code;
  $('promotionCode').disabled = true;
  $('promotionDiscount').value = coupon.discount_bps / 100;
  $('promotionLimit').value = coupon.max_redemptions || '';
  $('promotionActive').checked = Boolean(coupon.active);
  $('promotionNotes').value = coupon.notes || '';
  $('promotionFormTitle').textContent = `Edit ${coupon.code}`;
  $('savePromotionBtn').textContent = 'Save changes';
  $('promotionCouponForm').classList.remove('hidden');
  $('promotionCouponForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  $('promotionDiscount').focus({ preventScroll: true });
}

function renderPromotionCoupons() {
  const tbody = $('promotionCouponList'); tbody.replaceChildren();
  const query = promotionFilter.query.toLowerCase();
  let rows = allCoupons.filter((c) => c.coupon_type === 'promotion');
  if (query) rows = rows.filter((c) => `${c.code} ${c.notes || ''}`.toLowerCase().includes(query));
  if (promotionFilter.status !== 'all') rows = rows.filter((c) => (promotionFilter.status === 'active' ? c.active : !c.active));
  rows = sortCoupons(rows, promotionFilter.sort);
  $('promotionEmpty').classList.toggle('hidden', rows.length > 0);
  promotionPager.slice(rows).forEach((coupon) => {
    const tr = el('tr');
    const code = el('td'); code.append(el('div', 'primary-line code-tag', coupon.code), el('div', 'secondary-line', coupon.notes || `Created ${formatPurchaseDate(coupon.created_at)}`));
    const status = el('td'); status.appendChild(couponStatePill(coupon));
    const uses = coupon.max_redemptions ? `${formatCount(coupon.sales)} / ${formatCount(coupon.max_redemptions)}` : formatCount(coupon.sales);
    const actions = el('div', 'row-actions');
    actions.append(
      makeButton('Copy link', (_, b) => copyReferralLink(coupon.code, b)),
      makeButton('Edit', () => editPromotion(coupon)),
      makeButton(coupon.active ? 'Pause' : 'Activate', (_, b) => toggleCoupon(coupon, b)),
      makeButton('Delete', (_, b) => deleteCoupon(coupon, b), 'btn-sm btn-danger')
    );
    const actionCell = el('td', 'right'); actionCell.appendChild(actions);
    tr.append(code, status, el('td', 'right num', `${coupon.discount_bps / 100}%`), el('td', 'right num', uses), el('td', 'right amount', formatMoney(coupon.discount_paise)), el('td', 'right amount', formatMoney(coupon.revenue_paise)), actionCell);
    tbody.appendChild(tr);
  });
}

$('promotionSearch').addEventListener('input', (event) => { promotionFilter.query = event.target.value.trim(); promotionPager.reset(); renderPromotionCoupons(); });
$('promotionSort').addEventListener('change', (event) => { promotionFilter.sort = event.target.value; renderPromotionCoupons(); });
$('promotionStatusChips').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]'); if (!button) return;
  promotionFilter.status = button.dataset.status; setActiveChip('promotionStatusChips', promotionFilter.status); promotionPager.reset(); renderPromotionCoupons();
});

$('showPromotionFormBtn').addEventListener('click', () => {
  resetPromotionForm();
  $('promotionCouponForm').classList.remove('hidden');
  $('promotionCode').focus();
});
$('cancelPromotionEdit').addEventListener('click', resetPromotionForm);
$('showBulkFormBtn').addEventListener('click', () => { $('bulkCouponForm').classList.remove('hidden'); $('bulkCouponPrefix').focus(); });
$('cancelBulkForm').addEventListener('click', () => $('bulkCouponForm').classList.add('hidden'));

$('promotionCouponForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('promotionCouponMessage');
  withBusy($('savePromotionBtn'), async () => {
    const path = editingPromotionCode ? `/api/admin/coupons/${encodeURIComponent(editingPromotionCode)}` : '/api/admin/coupons';
    const code = editingPromotionCode || $('promotionCode').value.trim().toUpperCase();
    await api(path, jsonBody(editingPromotionCode ? 'PATCH' : 'POST', {
      couponType: 'promotion', code,
      discountPercent: Number($('promotionDiscount').value), maxRedemptions: $('promotionLimit').value,
      active: $('promotionActive').checked, notes: $('promotionNotes').value
    }));
    setMessage(message, '');
    toast(editingPromotionCode ? `${code} updated.` : `${code} created.`);
    resetPromotionForm();
    await loadCoupons();
  }, { busyLabel: 'Saving…', errorTarget: message });
});

$('bulkCouponForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('promotionCouponMessage');
  withBusy($('bulkCouponSubmit'), async () => {
    const result = await api('/api/admin/coupons/bulk', jsonBody('POST', {
      prefix: $('bulkCouponPrefix').value, count: Number($('bulkCouponCount').value),
      suffixLength: Number($('bulkCouponSuffixLength').value),
      discountPercent: Number($('bulkCouponDiscount').value), maxRedemptions: $('bulkCouponLimit').value,
      active: $('bulkCouponActive').checked, notes: $('bulkCouponNotes').value
    }));
    setMessage(message, '');
    toast(`Created ${result.created} coupon${result.created === 1 ? '' : 's'}${result.skipped ? `; ${result.skipped} existing code${result.skipped === 1 ? ' was' : 's were'} skipped` : ''}.`);
    $('bulkCouponForm').classList.add('hidden');
    promotionFilter.query = $('bulkCouponPrefix').value.trim().toUpperCase(); $('promotionSearch').value = promotionFilter.query;
    promotionFilter.sort = 'newest'; $('promotionSort').value = 'newest'; promotionPager.reset();
    await loadCoupons();
  }, { busyLabel: 'Generating…', errorTarget: message });
});

/* ---------- Partners ---------- */

function resetCouponForm() {
  editingCouponCode = '';
  $('couponForm').reset();
  $('couponAdminCode').disabled = false;
  $('couponDiscount').value = '25';
  $('couponCommission').value = '25';
  $('couponActive').checked = true;
  $('couponFormTitle').textContent = 'Add a partner';
  $('saveCouponBtn').textContent = 'Save partner';
  setMessage($('couponMessage'), '');
  $('couponForm').classList.add('hidden');
}

function editCoupon(coupon) {
  if (openDrawerEl?.id === 'partnerDrawer') closeDrawer();
  editingCouponCode = coupon.code;
  $('couponAdminCode').value = coupon.code;
  $('couponAdminCode').disabled = true;
  $('couponInfluencerName').value = coupon.influencer_name;
  $('couponInfluencerEmail').value = coupon.influencer_email;
  $('couponInstagramId').value = coupon.instagram_id ? `@${coupon.instagram_id}` : '';
  $('couponUpiId').value = coupon.upi_id || '';
  $('couponDiscount').value = coupon.discount_bps / 100;
  $('couponCommission').value = coupon.commission_bps / 100;
  $('couponActive').checked = Boolean(coupon.active);
  $('couponNotes').value = coupon.notes || '';
  $('couponFormTitle').textContent = `Edit ${coupon.influencer_name} · ${coupon.code}`;
  $('saveCouponBtn').textContent = 'Save changes';
  $('couponForm').classList.remove('hidden');
  $('couponForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('couponInfluencerName').focus({ preventScroll: true });
}

function renderPartners() {
  const tbody = $('couponList'); tbody.replaceChildren();
  const query = partnerFilter.query.toLowerCase();
  let rows = allCoupons.filter((c) => c.coupon_type !== 'promotion');
  if (query) rows = rows.filter((c) => `${c.code} ${c.influencer_name} ${c.influencer_email} ${c.instagram_id || ''}`.toLowerCase().includes(query));
  const filters = { active: (c) => c.active, paused: (c) => !c.active, owed: (c) => Number(c.outstanding_paise) > 0, noupi: (c) => !c.upi_id };
  if (filters[partnerFilter.status]) rows = rows.filter(filters[partnerFilter.status]);
  rows = sortCoupons(rows, partnerFilter.sort);
  $('partnerEmpty').classList.toggle('hidden', rows.length > 0);
  partnerPager.slice(rows).forEach((coupon) => {
    const tr = el('tr', 'clickable'); tr.tabIndex = 0;
    const who = el('td'); who.append(el('div', 'primary-line', coupon.influencer_name), el('div', 'secondary-line', `${coupon.influencer_email}${coupon.instagram_id ? ` · @${coupon.instagram_id}` : ''}`));
    const code = el('td'); const codeRow = el('div', 'door-row'); codeRow.append(el('span', 'code-tag', coupon.code), couponStatePill(coupon));
    if (!coupon.upi_id) codeRow.appendChild(pill('No UPI', 'warn'));
    code.append(codeRow, el('div', 'secondary-line', `${coupon.discount_bps / 100}% off · ${coupon.commission_bps / 100}% commission`));
    const owed = el('td', 'right amount', formatMoney(coupon.outstanding_paise)); if (Number(coupon.outstanding_paise) > 0) owed.style.fontWeight = '700';
    const actions = el('div', 'row-actions');
    actions.append(
      makeButton('Activity', () => openPartnerDrawer(coupon)),
      makeButton('Copy link', (_, b) => copyReferralLink(coupon.code, b)),
      makeButton('Edit', () => editCoupon(coupon)),
      makeButton(coupon.active ? 'Pause' : 'Activate', (_, b) => toggleCoupon(coupon, b)),
      makeButton('Remove', (_, b) => deleteCoupon(coupon, b), 'btn-sm btn-danger')
    );
    const actionCell = el('td', 'right'); actionCell.appendChild(actions);
    tr.append(who, code, el('td', 'right num', formatCount(coupon.sales)), el('td', 'right amount', formatMoney(coupon.revenue_paise)), el('td', 'right num', `${coupon.refunds || 0} · ${formatMoney(coupon.refunded_paise)}`), owed, actionCell);
    tr.addEventListener('click', () => openPartnerDrawer(coupon));
    tr.addEventListener('keydown', (event) => { if (event.key === 'Enter') openPartnerDrawer(coupon); });
    tbody.appendChild(tr);
  });
}

$('partnerSearch').addEventListener('input', (event) => { partnerFilter.query = event.target.value.trim(); partnerPager.reset(); renderPartners(); });
$('partnerSort').addEventListener('change', (event) => { partnerFilter.sort = event.target.value; renderPartners(); });
$('partnerStatusChips').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]'); if (!button) return;
  partnerFilter.status = button.dataset.status; setActiveChip('partnerStatusChips', partnerFilter.status); partnerPager.reset(); renderPartners();
});

$('couponForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('couponMessage');
  withBusy($('saveCouponBtn'), async () => {
    const path = editingCouponCode ? `/api/admin/coupons/${encodeURIComponent(editingCouponCode)}` : '/api/admin/coupons';
    await api(path, jsonBody(editingCouponCode ? 'PATCH' : 'POST', {
      code: editingCouponCode || $('couponAdminCode').value,
      influencerName: $('couponInfluencerName').value,
      influencerEmail: $('couponInfluencerEmail').value,
      instagramId: $('couponInstagramId').value,
      upiId: $('couponUpiId').value,
      discountPercent: Number($('couponDiscount').value),
      commissionPercent: Number($('couponCommission').value),
      active: $('couponActive').checked,
      notes: $('couponNotes').value
    }));
    toast(editingCouponCode ? `${$('couponInfluencerName').value} updated.` : `${$('couponInfluencerName').value} added as a partner.`);
    resetCouponForm();
    await loadCoupons();
  }, { busyLabel: 'Saving…', errorTarget: message });
});
$('cancelCouponEdit').addEventListener('click', resetCouponForm);
$('showCouponFormBtn').addEventListener('click', () => {
  resetCouponForm();
  $('couponForm').classList.remove('hidden');
  $('couponAdminCode').focus();
});

function previousIndiaMonth() {
  const date = new Date(Date.now() + 330 * 60 * 1000);
  date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() - 1);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function exportCouponCsv(code, rows) {
  downloadCsv(`${code.toLowerCase()}-sales-${reportingCurrency.toLowerCase()}.csv`,
    ['Date', 'Order reference', `Sale ${reportingCurrency}`, `Discount ${reportingCurrency}`, `Commission ${reportingCurrency}`, 'Refund status'],
    rows.map((row) => [formatPurchaseDate(row.published_at), String(row.razorpay_order_id || '').slice(-12), Number(row.amount_paise || 0) / 100, Number(row.discount_paise || 0) / 100, Number(row.commission_paise || 0) / 100, row.refund_status || 'none']));
  toast(`Exported ${rows.length} sale${rows.length === 1 ? '' : 's'} for ${code}.`);
}

function sectionBlock(title) { const block = el('div', 'drawer-section'); block.appendChild(el('h4', '', title)); return block; }

async function openPartnerDrawer(coupon) {
  const drawer = $('partnerDrawer');
  const body = $('partnerDrawerBody');
  $('partnerDrawerTitle').textContent = coupon.influencer_name;
  $('partnerDrawerSub').textContent = `${coupon.code} · ${coupon.influencer_email}`;
  body.replaceChildren(el('div', 'drawer-section', 'Loading partner activity…'));
  drawerOpener = document.activeElement;
  openDrawer(drawer);
  try {
    const data = await api(`/api/admin/coupons/${encodeURIComponent(coupon.code)}`);
    body.replaceChildren();

    const summary = el('div', 'drawer-section');
    const strip = el('div', 'stat-strip');
    [['Sales', formatCount(coupon.sales)], ['Revenue', formatMoney(coupon.revenue_paise)], ['Net commission', formatMoney(coupon.net_commission_paise)], ['Owed now', formatMoney(coupon.outstanding_paise)]].forEach(([label, value]) => {
      const box = el('div'); box.append(el('span', '', label), el('strong', 'num', value)); strip.appendChild(box);
    });
    const actions = el('div', 'detail-actions');
    actions.append(makeButton('Copy share link', (_, b) => copyReferralLink(coupon.code, b), 'btn-sm btn-primary'), makeButton('Edit partner', () => editCoupon(coupon)), makeButton(coupon.active ? 'Pause' : 'Activate', (_, b) => toggleCoupon(coupon, b)));
    summary.append(strip, actions);
    body.appendChild(summary);

    const contact = sectionBlock('Partner details');
    const grid = el('div', 'partner-contact');
    const addContact = (label, value, href = '') => {
      const item = el('div'); const detail = href ? el('a', '', value) : el('strong', '', value);
      if (href) { detail.href = href; detail.target = '_blank'; detail.rel = 'noopener'; }
      item.append(el('span', '', label), detail); grid.appendChild(item);
    };
    addContact('Email', coupon.influencer_email, `mailto:${coupon.influencer_email}`);
    addContact('Instagram', coupon.instagram_id ? `@${coupon.instagram_id}` : 'Not added', coupon.instagram_id ? `https://instagram.com/${encodeURIComponent(coupon.instagram_id)}` : '');
    addContact('UPI payout ID', coupon.upi_id || 'Not added — they can’t be paid yet');
    addContact('Terms', `${coupon.discount_bps / 100}% customer discount · ${coupon.commission_bps / 100}% commission`);
    addContact('Joined', formatPurchaseDate(coupon.created_at));
    contact.appendChild(grid);
    if (coupon.notes) contact.appendChild(el('p', 'hint', coupon.notes));
    body.appendChild(contact);

    const activity = sectionBlock(`Sales and refunds · ${reportingCurrency === 'USD' ? 'International' : 'India'}`);
    const wrap = el('div', 'table-wrap'); const table = el('table', 'coupon-table');
    const head = el('thead'); const headRow = el('tr'); ['Date', 'Reference', 'Paid', 'Discount', 'Commission', 'Refund'].forEach((label) => headRow.appendChild(el('th', '', label))); head.appendChild(headRow);
    const tbody = el('tbody'); table.append(head, tbody); wrap.appendChild(table);
    const pagerEl = el('div', 'pagination'); pagerEl.style.padding = '10px 0 0';
    const txPager = createPager(pagerEl, () => drawTx(), { sizes: [10, 25, 50], label: 'sales' });
    txPager.state.pageSize = 10;
    function drawTx() {
      tbody.replaceChildren();
      if (!data.transactions.length) { const tr = el('tr'); const td = el('td', 'secondary-line', 'No successful sales yet.'); td.colSpan = 6; tr.appendChild(td); tbody.appendChild(tr); pagerEl.replaceChildren(); return; }
      txPager.slice(data.transactions).forEach((row) => {
        const tr = el('tr');
        [formatPurchaseDate(row.published_at), String(row.razorpay_order_id || '').slice(-12) || '—', formatMoney(row.amount_paise), formatMoney(row.discount_paise), formatMoney(row.commission_paise), row.refund_status || 'none'].forEach((value) => tr.appendChild(el('td', '', value)));
        tbody.appendChild(tr);
      });
    }
    drawTx();
    const exportBtn = makeButton('Export CSV', () => exportCouponCsv(coupon.code, data.transactions)); exportBtn.disabled = !data.transactions.length;
    activity.append(wrap, pagerEl, el('div', 'detail-actions')); activity.lastChild.appendChild(exportBtn);
    body.appendChild(activity);

    const payout = sectionBlock('Record a payout');
    payout.appendChild(el('p', 'hint', coupon.upi_id ? `Pay ${coupon.upi_id} by UPI, then record the amount and reference here.` : 'Ask the partner to add a UPI ID in their dashboard before paying.'));
    const payoutForm = el('form', 'payout-form');
    const month = el('input'); month.type = 'month'; month.value = previousIndiaMonth(); month.required = true; month.setAttribute('aria-label', 'Payout month');
    const amount = el('input'); amount.type = 'number'; amount.min = '0'; amount.step = '0.01'; amount.placeholder = `Amount ${reportingCurrency}`; amount.required = true; amount.setAttribute('aria-label', 'Amount');
    if (Number(coupon.outstanding_paise) > 0) amount.value = (Number(coupon.outstanding_paise) / 100).toFixed(2);
    const status = el('select'); status.setAttribute('aria-label', 'Payout status');
    ['paid', 'scheduled', 'unpaid'].forEach((value) => { const option = el('option', '', value[0].toUpperCase() + value.slice(1)); option.value = value; status.appendChild(option); });
    const reference = el('input'); reference.type = 'text'; reference.maxLength = 120; reference.placeholder = 'Payment reference (UTR)'; reference.setAttribute('aria-label', 'Payment reference');
    const save = el('button', 'btn-primary wide', 'Save payout'); save.type = 'submit';
    const payoutMessage = el('p', 'message wide');
    payoutForm.append(month, amount, status, reference, save, payoutMessage);
    payoutForm.addEventListener('submit', (event) => {
      event.preventDefault();
      withBusy(save, async () => {
        if (status.value === 'paid' && !coupon.upi_id && !(await confirmDialog({ title: 'Record a payout without a UPI ID?', body: `${coupon.influencer_name} has not added a UPI ID. Only continue if you paid them another way.`, confirmLabel: 'Record payout' }))) return;
        await api(`/api/admin/coupons/${encodeURIComponent(coupon.code)}/payouts/${month.value}`, jsonBody('PATCH', { amountPaise: Math.round(Number(amount.value) * 100), status: status.value, reference: reference.value }));
        toast(`Payout for ${month.value} saved as ${status.value}.`);
        await loadCoupons();
        const fresh = allCoupons.find((item) => item.code === coupon.code);
        if (fresh && openDrawerEl === drawer) openPartnerDrawer(fresh);
      }, { busyLabel: 'Saving…', errorTarget: payoutMessage });
    });
    payout.appendChild(payoutForm);
    if (data.payouts.length) {
      const history = el('div', 'payout-history');
      data.payouts.forEach((row) => {
        const item = el('div', 'payout-row');
        const left = el('span', '', `${row.period} · ${row.status}${row.reference ? ` · ${row.reference}` : ''}`);
        item.append(left, el('strong', 'amount', formatMoney(row.amount_paise)));
        history.appendChild(item);
      });
      payout.appendChild(history);
    }
    body.appendChild(payout);

    const statement = sectionBlock('Monthly statement');
    statement.appendChild(el('p', 'hint', data.reports.length ? `Last emailed: ${data.reports[0].period} · ${formatPurchaseDate(data.reports[0].sent_at, true)}` : 'No statements emailed yet.'));
    const statementForm = el('form', 'statement-form');
    const statementMonth = el('input'); statementMonth.type = 'month'; statementMonth.value = previousIndiaMonth(); statementMonth.required = true; statementMonth.setAttribute('aria-label', 'Statement month');
    const send = el('button', '', 'Email statement'); send.type = 'submit';
    const statementMessage = el('p', 'message wide');
    statementForm.append(statementMonth, send, statementMessage);
    statementForm.addEventListener('submit', (event) => {
      event.preventDefault();
      withBusy(send, async () => {
        await api(`/api/admin/coupons/${encodeURIComponent(coupon.code)}/send-statement`, jsonBody('POST', { period: statementMonth.value }));
        toast(`Statement for ${statementMonth.value} emailed to ${coupon.influencer_email}.`);
      }, { busyLabel: 'Sending…', errorTarget: statementMessage });
    });
    statement.appendChild(statementForm);
    body.appendChild(statement);

    const danger = sectionBlock('Remove partner');
    danger.appendChild(el('p', 'hint', 'Their coupon stops working. Sales and payout records are kept.'));
    const removeBtn = makeButton('Remove partner', (_, b) => deleteCoupon(coupon, b), 'btn-danger'); removeBtn.style.marginTop = '10px';
    danger.appendChild(removeBtn);
    body.appendChild(danger);
  } catch (error) {
    body.replaceChildren();
    const failed = el('div', 'drawer-section'); failed.appendChild(el('p', 'message', error.message)); failed.firstChild.dataset.type = 'error';
    failed.appendChild(makeButton('Try again', () => openPartnerDrawer(coupon)));
    body.appendChild(failed);
  }
}

async function loadCoupons() {
  const tbodies = [$('promotionCouponList'), $('couponList')];
  if (!allCoupons.length) tbodies.forEach((tbody) => skeletonRows(tbody, 7, 5));
  try {
    const { coupons } = await api('/api/admin/coupons');
    allCoupons = coupons;
    loaded.add('coupons'); loaded.add('influencers');
    renderPromotionCoupons(); renderPartners();
    return true;
  } catch (error) {
    if (error.status !== 401) toast(`Could not load coupons: ${error.message}`, 'error');
    tbodies.forEach((tbody) => tbody.replaceChildren());
    loaded.delete('coupons'); loaded.delete('influencers');
    renderPromotionCoupons(); renderPartners();
    return false;
  }
}

/* ======================================================================
   Operations & compliance
   ====================================================================== */

function setHealth(cardId, state) { const card = $(cardId); if (card) card.dataset.state = state; }

async function loadOperations() {
  $('refreshOperationsBtn').setAttribute('aria-busy', 'true');
  try {
    const { health, counts, business } = await api('/api/admin/operations');
    const paymentsReady = health.paymentsConfigured && health.webhookConfigured;
    $('opsPayments').textContent = paymentsReady ? 'Ready' : 'Action needed';
    $('opsPaymentsNote').textContent = paymentsReady ? 'Checkout and webhook secrets detected' : (health.paymentsConfigured ? 'Razorpay webhook secret is missing' : 'Razorpay keys are missing');
    setHealth('opsPaymentsCard', paymentsReady ? 'good' : 'bad');
    $('opsProtection').textContent = health.turnstileConfigured ? 'Full' : 'Rate limits only';
    $('opsProtectionNote').textContent = health.turnstileConfigured ? 'Turnstile and IP limits active' : 'Turnstile widget still needs setup';
    setHealth('opsProtectionCard', health.turnstileConfigured ? 'good' : '');
    $('opsLegal').textContent = health.legalProfileComplete ? 'Complete' : 'Action needed';
    $('opsLegalNote').textContent = health.legalProfileComplete ? 'Public identity details are complete' : 'Add legal name, officer and address below →';
    setHealth('opsLegalCard', health.legalProfileComplete ? 'good' : 'bad');
    $('opsPending').textContent = formatCount(counts.pendingDrafts);
    $('opsPendingNote').textContent = `${counts.awaitingReconciliation} awaiting a payment check →`;
    setHealth('opsPendingCard', counts.awaitingReconciliation ? 'bad' : '');
    $('opsSupport').textContent = formatCount(counts.openSupport);
    $('opsRefunds').textContent = formatCount(counts.refundAttention);
    const form = $('businessSettingsForm');
    if (!form.dataset.dirty) {
      $('businessLegalName').value = business.legalName || '';
      $('businessGrievanceOfficer').value = business.grievanceOfficer || '';
      $('businessAddress').value = business.address || '';
      $('businessEmail').value = business.supportEmail || '';
      $('businessPhone').value = business.supportPhone || '';
    }
  } catch (error) {
    if (error.status !== 401) toast(`Could not load operations: ${error.message}`, 'error');
    loaded.delete('operations');
  } finally { $('refreshOperationsBtn').removeAttribute('aria-busy'); }
}

$('refreshOperationsBtn').addEventListener('click', () => loadOperations());
document.querySelectorAll('[data-sales-status]').forEach((button) => button.addEventListener('click', () => goToSales(button.dataset.salesStatus, { email: '' })));
document.querySelectorAll('#operationsGrid [data-scroll]').forEach((button) => button.addEventListener('click', () => {
  const target = $(button.dataset.scroll); target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.querySelector('input, button')?.focus({ preventScroll: true });
}));

$('reconcilePaymentsBtn').addEventListener('click', (event) => {
  setMessage($('reconcileMessage'), 'Checking Razorpay orders…');
  withBusy(event.currentTarget, async () => {
    const result = await api('/api/admin/reconcile-payments', { method: 'POST' });
    const text = `Checked ${result.checked}; recovered ${result.recovered}; ${result.errors || 0} need review.`;
    setMessage($('reconcileMessage'), text, result.errors ? 'error' : 'success');
    toast(text, result.errors ? 'error' : 'success');
    await Promise.all([loadOperations(), loadPurchases(), loadOverview()]);
  }, { busyLabel: 'Checking…', errorTarget: $('reconcileMessage') });
});

$('businessSettingsForm').addEventListener('input', (event) => { event.currentTarget.dataset.dirty = '1'; });
$('businessSettingsForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = $('businessSettingsMessage');
  withBusy($('saveBusinessBtn'), async () => {
    await api('/api/admin/business-settings', jsonBody('PUT', { business: {
      legalName: $('businessLegalName').value,
      grievanceOfficer: $('businessGrievanceOfficer').value,
      address: $('businessAddress').value,
      supportEmail: $('businessEmail').value,
      supportPhone: $('businessPhone').value
    } }));
    delete form.dataset.dirty;
    setMessage(message, 'Saved. The legal page now shows these details.', 'success');
    toast('Public legal details saved.');
    await Promise.all([loadOperations(), loadOverview()]);
  }, { busyLabel: 'Saving…', errorTarget: message });
});

/* ======================================================================
   Designs (doors & media)
   ====================================================================== */

const doorGrid = $('doorGrid');
const doorFilter = { category: 'all', query: '', visibility: 'all' };
const doorPager = createPager($('doorPager'), () => { renderAdminDoorGrid(); $('designsTitle').scrollIntoView({ behavior: 'smooth' }); }, { sizes: [12, 24, 48], label: 'designs' });
doorPager.state.pageSize = 12;
const CATEGORY_LABELS = { door: 'Door', envelope: 'Envelope', window: 'Window', curtain: 'Curtain', special: 'Special' };

function bindFileName(inputId, labelId) {
  const input = $(inputId);
  input.addEventListener('change', () => {
    const file = input.files[0];
    $(labelId).textContent = file ? `${file.name} · ${(file.size / 1048576).toFixed(1)} MB` : 'none chosen';
  });
}
bindFileName('newDoorPoster', 'newDoorPosterName');
bindFileName('newDoorVideo', 'newDoorVideoName');
$('showNewDoorBtn').addEventListener('click', () => { $('newDoorCard').classList.remove('hidden'); $('newDoorTitle').focus(); });
$('closeNewDoorBtn').addEventListener('click', () => $('newDoorCard').classList.add('hidden'));

async function uploadDoorFile(doorId, kind, file) {
  const response = await fetch(`/api/admin/doors/${encodeURIComponent(doorId)}/${kind}`, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { handleSessionExpired(); throw new ApiError('Your admin session ended.', 401); }
  if (!response.ok) throw new ApiError(data.error || 'Upload failed.', response.status);
  return data.door;
}

// The studio's design rail and gallery show ~45–180px previews, so each uploaded
// poster gets a small WebP (JPEG where the browser cannot encode WebP) thumbnail.
const DOOR_THUMB_WIDTH = 240;
async function makeDoorThumbnail(source) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  const objectUrl = source instanceof Blob ? URL.createObjectURL(source) : null;
  image.src = objectUrl || source;
  try { await image.decode(); } finally { if (objectUrl) URL.revokeObjectURL(objectUrl); }
  const scale = Math.min(1, DOOR_THUMB_WIDTH / image.naturalWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const encode = (type) => new Promise((resolve) => canvas.toBlob(resolve, type, 0.78));
  let blob = await encode('image/webp');
  if (!blob || blob.type !== 'image/webp') blob = await encode('image/jpeg');
  if (!blob) throw new Error('Could not create the thumbnail.');
  return blob;
}

async function uploadDoorThumbnail(doorId, source) {
  try {
    await uploadDoorFile(doorId, 'thumb', await makeDoorThumbnail(source));
    return true;
  } catch (error) {
    // The studio falls back to the full poster, so a missing thumbnail is not fatal.
    console.warn(`[Admin] Thumbnail for door ${doorId} not saved.`, error);
    return false;
  }
}

// Uploaded doors from before thumbnails existed: create theirs once per visit.
const thumbnailBackfillTried = new Set();
async function backfillDoorThumbnails(doors) {
  const missing = doors.filter((door) => door.hasCustomPoster && !door.hasCustomThumb && door.posterUrl && !thumbnailBackfillTried.has(door.id));
  let saved = 0;
  for (const door of missing) {
    thumbnailBackfillTried.add(door.id);
    if (await uploadDoorThumbnail(door.id, door.posterUrl)) saved += 1;
  }
  if (saved) await loadDoors();
}

const adDesignSelection = new Set();
function adLinkOptions() { return { demo: $('adLinkTradition').value, campaign: $('adLinkCampaign').value }; }
function updateAdLinks() {
  const enabledIds = new Set(adminDoors.filter((door) => door.enabled).map((door) => String(door.id)));
  for (const id of adDesignSelection) if (!enabledIds.has(id)) adDesignSelection.delete(id);
  $('montageAdLink').value = buildDesignAdLink([...adDesignSelection], adLinkOptions());
  $('copyMontageAdLink').disabled = !adDesignSelection.size;
  $('adSelectionCount').textContent = `${adDesignSelection.size} design${adDesignSelection.size === 1 ? '' : 's'} selected for a montage`;
  document.querySelectorAll('.door-card').forEach((card) => {
    const field = card.querySelector('[data-role="ad-link"]');
    if (field) field.value = enabledIds.has(card.dataset.doorId) ? buildDesignAdLink([card.dataset.doorId], adLinkOptions()) : '';
    const checkbox = card.querySelector('[data-role="ad-select"]');
    if (checkbox) checkbox.checked = adDesignSelection.has(card.dataset.doorId);
  });
}
for (const id of ['adLinkTradition', 'adLinkCampaign']) $(id).addEventListener('input', updateAdLinks);
$('copyMontageAdLink').addEventListener('click', (event) => copyWithFeedback(event.currentTarget, $('montageAdLink').value, 'Montage ad link copied. Paste it into your ad’s website URL.'));
$('clearAdSelection').addEventListener('click', () => { adDesignSelection.clear(); updateAdLinks(); toast('Montage selection cleared.', 'info', { timeout: 1800 }); });

function doorCard(door) {
  const card = el('div', 'card door-card');
  card.dataset.doorId = door.id;
  if (door.posterUrl) { const img = el('img', 'poster'); img.src = door.posterUrl; img.alt = ''; img.loading = 'lazy'; card.appendChild(img); }
  else { const none = el('div', 'no-poster', 'No poster yet — upload an image'); card.appendChild(none); }
  const meta = el('div', 'door-meta');
  const badges = el('div', 'door-row');
  badges.append(el('span', `badge ${door.enabled ? 'on' : 'off'}`, door.enabled ? 'Visible' : 'Hidden'), el('span', 'badge', CATEGORY_LABELS[door.category] || 'Door'), el('span', 'badge', door.builtin ? 'Built-in' : 'Custom'));
  if (door.hasCustomPoster) badges.appendChild(el('span', 'badge', 'Own image'));
  if (door.hasCustomVideo) badges.appendChild(el('span', 'badge', 'Own video'));
  meta.appendChild(badges);
  meta.insertAdjacentHTML('beforeend', `
    <div><label>Name<input type="text" data-field="title" maxlength="60"></label></div>
    <div><label>Category<select data-field="category">
      <option value="door">Doors &amp; arches</option><option value="envelope">Envelopes &amp; wax seals</option><option value="window">Windows &amp; jharokhas</option><option value="curtain">Curtains &amp; drapes</option><option value="special">Special reveals</option>
    </select></label></div>
    <div><label>Description<input type="text" data-field="description" maxlength="140"></label></div>
    <label class="switch"><input type="checkbox" data-field="enabled"> Show this style to clients</label>
    <div class="file-row"><label class="btn btn-sm" style="margin:0">Replace image<input type="file" data-upload="poster" accept="image/png,image/jpeg,image/webp"></label><span class="file-name" data-name="poster"></span></div>
    <div class="file-row"><label class="btn btn-sm" style="margin:0">Replace video<input type="file" data-upload="video" accept="video/mp4,video/quicktime"></label><span class="file-name" data-name="video"></span></div>
    <div class="door-row"><button class="btn-primary btn-sm" data-action="save" type="button">Save</button><button class="btn-danger btn-sm" data-action="delete" type="button"></button></div>
    <div class="door-ad-link">
      <label>Ad destination link<input data-role="ad-link" readonly placeholder="Make this design visible to create its ad link"></label>
      <div class="door-row"><button class="btn-sm" data-action="copy-ad" type="button">Copy ad link</button><label class="switch" style="margin-left:auto"><input type="checkbox" data-role="ad-select"> In montage</label></div>
    </div>`);
  card.appendChild(meta);
  card.querySelector('[data-action="delete"]').textContent = door.builtin ? 'Reset to original' : 'Delete';
  const fields = { title: card.querySelector('[data-field="title"]'), category: card.querySelector('[data-field="category"]'), description: card.querySelector('[data-field="description"]'), enabled: card.querySelector('[data-field="enabled"]') };
  fields.title.value = door.title || '';
  fields.category.value = door.category || 'door';
  fields.description.value = door.description || '';
  fields.enabled.checked = door.enabled;
  const saveBtn = card.querySelector('[data-action="save"]');
  const markDirty = () => { saveBtn.textContent = 'Save changes •'; };
  Object.values(fields).forEach((field) => field.addEventListener(field.type === 'checkbox' || field.tagName === 'SELECT' ? 'change' : 'input', markDirty));

  const copyAd = card.querySelector('[data-action="copy-ad"]');
  const selectAd = card.querySelector('[data-role="ad-select"]');
  copyAd.disabled = !door.enabled; selectAd.disabled = !door.enabled;
  copyAd.addEventListener('click', () => copyWithFeedback(copyAd, card.querySelector('[data-role="ad-link"]').value, 'Ad link copied. Paste it into your ad’s website URL.'));
  selectAd.addEventListener('change', () => {
    if (selectAd.checked && adDesignSelection.size >= 20) { selectAd.checked = false; toast('Choose up to 20 designs for one montage.', 'error'); return; }
    if (selectAd.checked) adDesignSelection.add(String(door.id)); else adDesignSelection.delete(String(door.id));
    updateAdLinks();
  });

  card.querySelectorAll('input[data-upload]').forEach((input) => {
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const kind = input.dataset.upload;
      const nameEl = card.querySelector(`[data-name="${kind}"]`);
      const label = input.closest('label');
      nameEl.textContent = `Uploading ${file.name}…`;
      label.setAttribute('aria-busy', 'true'); card.style.opacity = '.7';
      try {
        await uploadDoorFile(door.id, kind, file);
        if (kind === 'poster') await uploadDoorThumbnail(door.id, file);
        toast(`${kind === 'poster' ? 'Image' : 'Video'} for “${door.title}” updated.`);
        await loadDoors();
      } catch (error) {
        nameEl.textContent = '';
        if (error.status !== 401) toast(error.message, 'error');
      } finally { input.value = ''; label.removeAttribute('aria-busy'); card.style.opacity = ''; }
    });
  });

  saveBtn.addEventListener('click', () => withBusy(saveBtn, async () => {
    if (!fields.title.value.trim()) throw new Error('Give the style a name before saving.');
    await api(`/api/admin/doors/${encodeURIComponent(door.id)}`, jsonBody('PATCH', { title: fields.title.value, category: fields.category.value, description: fields.description.value, enabled: fields.enabled.checked }));
    toast(`“${fields.title.value}” saved${fields.enabled.checked !== door.enabled ? (fields.enabled.checked ? ' and is now visible to clients' : ' and is now hidden from clients') : ''}.`);
    await loadDoors();
  }, { busyLabel: 'Saving…' }));

  card.querySelector('[data-action="delete"]').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const ok = await confirmDialog(door.builtin
      ? { title: `Reset “${door.title}”?`, body: 'It goes back to its original packaged image and video. Your uploads for it will be deleted.', confirmLabel: 'Reset to original', danger: true }
      : { title: `Delete “${door.title}”?`, body: 'The style and its uploaded media are removed. If customers already use it, it is archived instead so their links keep working.', confirmLabel: 'Delete style', danger: true });
    if (!ok) return;
    withBusy(button, async () => {
      const res = await api(`/api/admin/doors/${encodeURIComponent(door.id)}`, { method: 'DELETE' });
      toast(res?.message || (door.builtin ? `“${door.title}” reset.` : `“${door.title}” deleted.`));
      await loadDoors();
    }, { busyLabel: 'Working…' });
  });
  return card;
}

function ensureDoorOption(id) {
  if (!id || [...$('adminDoor').options].some((option) => option.value === String(id))) return;
  const option = el('option', '', `Current design (${id})`); option.value = id; $('adminDoor').appendChild(option);
}

async function loadDoors() {
  if (!adminDoors.length) doorGrid.replaceChildren(el('p', 'hint', 'Loading designs…'));
  try {
    const { doors } = await api('/api/admin/doors');
    adminDoors = doors;
    const selector = $('adminDoor');
    const selected = loadedInvitationConfig?.doorStyleId || selector.value;
    selector.replaceChildren();
    doors.forEach((door) => { const option = el('option', '', `${door.title} (${door.category || 'door'})`); option.value = door.id; selector.appendChild(option); });
    if (selected) { ensureDoorOption(selected); selector.value = selected; }
    renderAdminDoorGrid();
    backfillDoorThumbnails(doors);
  } catch (error) {
    if (error.status !== 401) {
      doorGrid.replaceChildren();
      const failed = el('div', 'card empty-state'); failed.style.gridColumn = '1 / -1';
      failed.append(el('strong', '', 'Could not load designs'), el('span', '', error.message));
      failed.appendChild(makeButton('Try again', () => loadDoors())); failed.lastChild.style.marginTop = '12px';
      doorGrid.appendChild(failed);
    }
    loaded.delete('doors');
  }
}

function renderAdminDoorGrid() {
  doorGrid.replaceChildren();
  const query = doorFilter.query.toLowerCase();
  const filtered = adminDoors.filter((door) => (doorFilter.category === 'all' || (door.category || 'door') === doorFilter.category)
    && (doorFilter.visibility === 'all' || (doorFilter.visibility === 'visible' ? door.enabled : !door.enabled))
    && (!query || `${door.title} ${door.description || ''}`.toLowerCase().includes(query)));
  document.querySelectorAll('#adminCategoryFilter button').forEach((button) => {
    const key = button.dataset.filter;
    const count = key === 'all' ? adminDoors.length : adminDoors.filter((door) => (door.category || 'door') === key).length;
    button.textContent = `${button.textContent.replace(/\s·\s\d+$/, '')} · ${count}`;
  });
  if (!filtered.length) {
    const empty = el('div', 'card empty-state'); empty.style.gridColumn = '1 / -1';
    empty.append(el('strong', '', 'No designs match'), el('span', '', 'Try another category or search, or add a new opening style.'));
    doorGrid.appendChild(empty);
    doorPager.render(0);
  } else doorPager.slice(filtered).forEach((door) => doorGrid.appendChild(doorCard(door)));
  $('doorPager').parentElement.classList.toggle('hidden', filtered.length <= 12);
  updateAdLinks();
}

$('adminCategoryFilter').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-filter]'); if (!button) return;
  doorFilter.category = button.dataset.filter;
  setActiveChip('adminCategoryFilter', doorFilter.category, 'filter');
  doorPager.reset(); renderAdminDoorGrid();
});
$('doorSearch').addEventListener('input', (event) => { doorFilter.query = event.target.value.trim(); doorPager.reset(); renderAdminDoorGrid(); });
$('doorVisibility').addEventListener('change', (event) => { doorFilter.visibility = event.target.value; doorPager.reset(); renderAdminDoorGrid(); });

$('createDoorBtn').addEventListener('click', (event) => {
  const message = $('newDoorMessage');
  const title = $('newDoorTitle').value.trim();
  const category = $('newDoorCategory').value;
  const description = $('newDoorDesc').value.trim();
  const posterFile = $('newDoorPoster').files[0];
  const videoFile = $('newDoorVideo').files[0];
  if (!title) { setMessage(message, 'Give the opening style a name first.', 'error'); $('newDoorTitle').focus(); return; }
  if (!posterFile || !videoFile) { setMessage(message, 'Choose both a poster image and an opening video.', 'error'); return; }
  withBusy(event.currentTarget, async () => {
    setMessage(message, 'Creating opening style…');
    const { door } = await api('/api/admin/doors', jsonBody('POST', { title, category, description }));
    setMessage(message, 'Uploading poster image…');
    await uploadDoorFile(door.id, 'poster', posterFile);
    await uploadDoorThumbnail(door.id, posterFile);
    setMessage(message, 'Uploading opening video (this can take a moment)…');
    await uploadDoorFile(door.id, 'video', videoFile);
    setMessage(message, '');
    toast(`Opening style “${title}” is live for clients.`);
    ['newDoorTitle', 'newDoorDesc', 'newDoorPoster', 'newDoorVideo'].forEach((id) => { $(id).value = ''; });
    $('newDoorPosterName').textContent = 'no image chosen';
    $('newDoorVideoName').textContent = 'no video chosen';
    $('newDoorCard').classList.add('hidden');
    await loadDoors();
  }, { busyLabel: 'Creating…', errorTarget: message });
});

/* ======================================================================
   Sections
   ====================================================================== */

async function loadSections() {
  const list = $('sectionList');
  list.replaceChildren(el('p', 'hint', 'Loading sections…'));
  try {
    const { sections, definitions } = await api('/api/admin/sections');
    list.replaceChildren();
    definitions.forEach(({ key, label }) => {
      const row = el('div', 'section-row');
      const text = el('div'); text.append(el('div', 'name', label), el('div', 'key', key));
      const toggleWrap = el('span', 'toggle');
      const toggle = el('input'); toggle.type = 'checkbox'; toggle.checked = sections[key] !== false; toggle.setAttribute('aria-label', `Show ${label}`);
      toggleWrap.append(toggle, el('span', 'track'));
      toggle.addEventListener('change', async () => {
        toggle.disabled = true;
        try {
          await api('/api/admin/sections', jsonBody('PUT', { sections: { [key]: toggle.checked } }));
          toast(`“${label}” is now ${toggle.checked ? 'shown on invitations' : 'hidden everywhere'}.`);
        } catch (error) {
          toggle.checked = !toggle.checked;
          if (error.status !== 401) toast(error.message, 'error');
        } finally { toggle.disabled = false; }
      });
      row.append(text, toggleWrap);
      list.appendChild(row);
    });
  } catch (error) {
    list.replaceChildren();
    if (error.status !== 401) { setMessage($('sectionsMessage'), `Could not load sections: ${error.message}`, 'error'); }
    loaded.delete('sections');
  }
}

/* ======================================================================
   Boot
   ====================================================================== */

window.addEventListener('beforeunload', (event) => { if (editorDirty) { event.preventDefault(); event.returnValue = ''; } });

async function boot() {
  try {
    const session = await api('/api/admin/me');
    if (session.admin) {
      if (session.email) $('adminAvatar').textContent = session.email[0].toUpperCase();
      showPanel(true);
      activateTab(tabFromHash(), { replace: true });
      if (currentTab !== 'overview') loadOverview();
    } else showPanel(false);
  } catch {
    showPanel(false);
  }
}

boot();
