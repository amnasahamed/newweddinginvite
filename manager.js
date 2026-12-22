import { mountGoogleSignIn, postGoogleCredential } from './google-signin.js';
import {
  $, createApi, jsonBody, toast, setMessage, withBusy, createConfirmDialog, copyWithFeedback,
  createPager, skeletonRows, el, makeButton, pill, relativeTime, formatCount, downloadCsv
} from './console-kit.js';

/* InviteStory Partner manager — partners, payouts, disputes and an activity log */

let signedIn = false;
let viewer = { role: null, email: null };
let currency = 'INR';

const AUTH_PATHS = ['/api/manager/me', '/api/manager/request-code', '/api/manager/verify-code', '/api/manager/google', '/api/manager/logout'];
const api = createApi({ authPaths: AUTH_PATHS, isSignedIn: () => signedIn, onExpired: () => handleSessionExpired(), expiredMessage: 'Your manager session ended. Sign in again to continue.' });
const confirmDialog = createConfirmDialog();

const CATEGORY_LABELS = { missing_sale: 'Missing sale', commission: 'Commission amount', payout: 'Payout', refund: 'Refund reversal', account: 'Account or code', other: 'Something else' };
const STATUS_LABELS = { open: 'Open', in_review: 'In review', resolved: 'Resolved', rejected: 'Closed without change' };
const STATUS_TONES = { open: 'bad', in_review: 'warn', resolved: 'good', rejected: '' };
const PAYOUT_STATE = { due: ['To pay', 'bad'], scheduled: ['Scheduled', 'warn'], in_progress: ['Month in progress', ''], settled: ['Paid', 'good'], overpaid: ['Paid more than earned', 'warn'] };
const ACTION_LABELS = {
  partner_created: 'Partner added', partner_updated: 'Partner updated', partner_removed: 'Partner removed',
  payout_recorded: 'Payout recorded', statement_sent: 'Statement emailed', issue_status: 'Dispute status changed', issue_reply: 'Replied to dispute'
};

function money(paise, inCurrency = currency, { compact = false } = {}) {
  return new Intl.NumberFormat(inCurrency === 'USD' ? 'en-US' : 'en-IN', { style: 'currency', currency: inCurrency, ...(compact ? { notation: 'compact', maximumFractionDigits: 1 } : {}) }).format(Number(paise || 0) / 100);
}
function formatDate(timestamp, withTime = false) {
  if (!timestamp) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}), timeZone: 'Asia/Kolkata' }).format(new Date(Number(timestamp) * 1000));
}
function monthLabel(period) {
  if (!/^\d{4}-\d{2}$/.test(period || '')) return period || '—';
  const [year, month] = period.split('-').map(Number);
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
}
function previousIndiaMonth() {
  const date = new Date(Date.now() + 330 * 60 * 1000);
  date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() - 1);
  return date.toISOString().slice(0, 7);
}
const currentIndiaMonth = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 7);
const statusPill = (status) => pill(STATUS_LABELS[status] || status, STATUS_TONES[status] || '');
function sectionBlock(title) { const block = el('div', 'drawer-section'); block.appendChild(el('h4', '', title)); return block; }
function cell(primary, secondary = '', className = '') {
  const td = el('td', className); td.appendChild(el('div', 'primary-line', primary));
  if (secondary) td.appendChild(el('div', 'secondary-line', secondary));
  return td;
}
function emptyRow(tbody, columns, text) {
  const tr = el('tr'); const td = el('td', 'secondary-line', text); td.colSpan = columns; tr.appendChild(td); tbody.appendChild(tr);
}
function setActiveChip(containerId, value) {
  document.querySelectorAll(`#${containerId} button`).forEach((button) => {
    const active = button.dataset.status === value;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}
function debounce(fn, wait = 250) { let timer; return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), wait); }; }

/* ======================================================================
   Sign-in
   ====================================================================== */

const loginMessage = $('loginMessage');
const LOGIN_HELP = 'Sign in with Google, or request a one-time code by email.';

function showPanel(isSignedIn) {
  signedIn = isSignedIn;
  $('loginView').classList.toggle('hidden', isSignedIn);
  $('panelView').classList.toggle('hidden', !isSignedIn);
  $('managerTabs').classList.toggle('hidden', !isSignedIn);
  $('viewerBadge').classList.toggle('hidden', !isSignedIn);
  // The admin signs out from /admin; the manager signs out here.
  $('logoutBtn').classList.toggle('hidden', !isSignedIn || viewer.role !== 'manager');
  $('viewerBadge').textContent = viewer.role === 'admin' ? 'Signed in as admin' : (viewer.email || 'Manager');
}

function resetLoginForms() {
  $('requestCodeForm').classList.remove('hidden');
  $('verifyCodeForm').classList.add('hidden');
  $('managerCode').value = '';
  $('loginHelp').textContent = LOGIN_HELP;
}

function handleSessionExpired() {
  closeDrawer();
  viewer = { role: null, email: null };
  showPanel(false);
  resetLoginForms();
  setMessage(loginMessage, 'Your session ended. Sign in again to continue.', 'error');
  loaded.clear();
}

async function enterPanel() {
  const me = await api('/api/manager/me');
  if (!me.signedIn) throw new Error('Sign-in did not complete. Please try again.');
  viewer = { role: me.role, email: me.email };
  setMessage(loginMessage, '');
  showPanel(true);
  loaded.clear();
  activateTab(tabFromHash(), { replace: true });
  if (currentTab !== 'overview') loadOverview();
}

async function requestCode() {
  $('requestAnotherCodeBtn').disabled = true;
  setMessage(loginMessage, 'Sending your code…');
  await withBusy($('requestCodeBtn'), async () => {
    await api('/api/manager/request-code', jsonBody('POST', { email: $('managerEmail').value.trim() }));
    $('requestCodeForm').classList.add('hidden');
    $('verifyCodeForm').classList.remove('hidden');
    $('loginHelp').textContent = 'If this email is the partner manager, a sign-in code will arrive shortly.';
    setMessage(loginMessage, 'Check your inbox. Codes expire in 10 minutes.', 'success');
    $('managerCode').focus();
  }, { errorTarget: loginMessage });
  $('requestAnotherCodeBtn').disabled = false;
}
$('requestCodeForm').addEventListener('submit', (event) => { event.preventDefault(); requestCode(); });
$('requestAnotherCodeBtn').addEventListener('click', requestCode);
$('changeEmailBtn').addEventListener('click', () => { resetLoginForms(); setMessage(loginMessage, ''); $('managerEmail').focus(); });
$('verifyCodeForm').addEventListener('submit', (event) => {
  event.preventDefault();
  setMessage(loginMessage, 'Verifying…');
  withBusy($('verifyCodeBtn'), async () => {
    await api('/api/manager/verify-code', jsonBody('POST', { email: $('managerEmail').value.trim(), code: $('managerCode').value }));
    $('managerCode').value = '';
    await enterPanel();
    toast('Signed in.');
  }, { errorTarget: loginMessage });
});
mountGoogleSignIn($('managerGoogleBtn'), async (credential) => {
  setMessage(loginMessage, 'Checking your Google account…');
  try {
    await postGoogleCredential('/api/manager/google', credential);
    await enterPanel();
    toast('Signed in with Google.');
  } catch (error) {
    setMessage(loginMessage, error.message, 'error');
  }
}, { theme: 'outline', text: 'signin_with', width: 340 });

$('logoutBtn').addEventListener('click', async () => {
  if (replyDirty() && !(await confirmDialog({ title: 'Sign out with an unsent reply?', body: 'The reply you started will be lost.', confirmLabel: 'Sign out', danger: true }))) return;
  await api('/api/manager/logout', { method: 'POST' }).catch(() => {});
  closeDrawer();
  viewer = { role: null, email: null };
  showPanel(false);
  resetLoginForms();
  setMessage(loginMessage, 'You have signed out.', 'success');
});

/* ======================================================================
   Tabs, routing, drawers and shortcuts
   ====================================================================== */

const TABS = {
  overview: { section: 'tabOverview', load: () => loadOverview() },
  partners: { section: 'tabPartners', load: () => loadPartners() },
  payouts: { section: 'tabPayouts', load: () => loadPayouts() },
  disputes: { section: 'tabDisputes', load: () => loadDisputes() },
  activity: { section: 'tabActivity', load: () => loadActivity() }
};
const SEARCH_FOR_TAB = { partners: 'partnerSearch', payouts: 'payoutSearch', disputes: 'disputeSearch', activity: 'activitySearch' };
const loaded = new Set();
let currentTab = 'overview';

function tabFromHash() {
  const hash = location.hash.replace('#', '');
  return TABS[hash] ? hash : 'overview';
}

function activateTab(tab, { replace = false, reload = false } = {}) {
  if (!TABS[tab]) tab = 'overview';
  currentTab = tab;
  document.querySelectorAll('#managerTabs button').forEach((button) => {
    const active = button.dataset.tab === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  Object.entries(TABS).forEach(([key, value]) => $(value.section).classList.toggle('hidden', key !== tab));
  if (location.hash !== `#${tab}`) history[replace ? 'replaceState' : 'pushState'](null, '', `#${tab}`);
  if (signedIn && (reload || !loaded.has(tab))) { loaded.add(tab); TABS[tab].load(); }
  document.querySelector('#managerTabs button.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

document.querySelectorAll('#managerTabs button').forEach((button) => button.addEventListener('click', () => activateTab(button.dataset.tab)));
window.addEventListener('popstate', () => { if (signedIn) activateTab(tabFromHash(), { replace: true }); });
document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-goto]');
  if (!target) return;
  if (target.dataset.partnerStatus) { partnerFilter.status = target.dataset.partnerStatus; setActiveChip('partnerStatusChips', partnerFilter.status); partnerPager.reset(); }
  activateTab(target.dataset.goto);
  if (target.dataset.partnerStatus && loaded.has('partners')) renderPartners();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
document.querySelectorAll('.kpi.clickable').forEach((card) => card.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); card.click(); }
}));

let openDrawerEl = null;
let drawerOpener = null;

function openDrawer(drawer) {
  if (openDrawerEl && openDrawerEl !== drawer) closeDrawer({ keepFocus: true });
  drawerOpener = drawerOpener || document.activeElement;
  openDrawerEl = drawer;
  $('drawerBackdrop').classList.remove('hidden');
  drawer.classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => { $('drawerBackdrop').classList.add('open'); drawer.classList.add('open'); });
  drawer.focus({ preventScroll: true });
}

function closeDrawer({ keepFocus = false } = {}) {
  const drawer = openDrawerEl;
  if (!drawer) return;
  drawer.classList.remove('open');
  $('drawerBackdrop').classList.remove('open');
  openDrawerEl = null;
  setTimeout(() => { if (!drawer.classList.contains('open')) drawer.classList.add('hidden'); if (!openDrawerEl) $('drawerBackdrop').classList.add('hidden'); }, 250);
  document.body.style.overflow = '';
  if (!keepFocus) { drawerOpener?.focus?.({ preventScroll: true }); drawerOpener = null; }
}

let replyBox = null;
const replyDirty = () => Boolean(openDrawerEl?.id === 'disputeDrawer' && replyBox?.isConnected && replyBox.value.trim());

async function requestCloseDrawer() {
  if (replyDirty() && !(await confirmDialog({ title: 'Discard your reply?', body: 'You started a reply to this dispute but have not sent it.', confirmLabel: 'Discard reply', danger: true }))) return;
  closeDrawer();
}
$('drawerBackdrop').addEventListener('click', requestCloseDrawer);
document.querySelectorAll('[data-close-drawer]').forEach((button) => button.addEventListener('click', requestCloseDrawer));

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('confirmDialog').open && openDrawerEl) { event.preventDefault(); requestCloseDrawer(); return; }
  if (event.key === '/' && signedIn && !event.target.closest('input, textarea, select, [contenteditable]')) {
    const id = SEARCH_FOR_TAB[currentTab];
    if (id) { event.preventDefault(); $(id).focus(); }
  }
});
window.addEventListener('beforeunload', (event) => { if (replyDirty()) { event.preventDefault(); event.returnValue = ''; } });

// One currency for the whole page; every currency select stays in step.
function setCurrency(value) {
  currency = value === 'USD' ? 'USD' : 'INR';
  document.querySelectorAll('[data-currency-select]').forEach((select) => { select.value = currency; });
}
document.querySelectorAll('[data-currency-select]').forEach((select) => select.addEventListener('change', () => {
  setCurrency(select.value);
  loaded.delete('partners'); loaded.delete('payouts');
  if (currentTab === 'partners') { loaded.add('partners'); loadPartners(); }
  if (currentTab === 'payouts') { loaded.add('payouts'); loadPayouts(); }
}));

/* ======================================================================
   Overview
   ====================================================================== */

function renderHero(owed) {
  const inr = owed.find((row) => row.currency === 'INR') || { duePaise: 0, partners: 0 };
  const usd = owed.find((row) => row.currency === 'USD') || { duePaise: 0, partners: 0 };
  const hero = $('overviewDue');
  const [whole, cents] = money(inr.duePaise, 'INR').split('.');
  hero.replaceChildren(document.createTextNode(whole));
  if (cents) hero.appendChild(el('span', 'cents', `.${cents}`));
  $('overviewDueCount').textContent = `${formatCount(inr.partners)} partner${inr.partners === 1 ? '' : 's'}`;
  $('overviewDueSub').textContent = `India commission for finished months, after refunds${usd.duePaise ? ` · plus ${money(usd.duePaise, 'USD')} international` : ''}`;
  $('statDueInr').textContent = money(inr.duePaise, 'INR');
  $('statDueUsd').textContent = money(usd.duePaise, 'USD');
  // A partner can be owed in both currencies, so the tab shows the larger count rather than the sum.
  const total = Math.max(inr.partners, usd.partners);
  $('payoutsCount').textContent = total; $('payoutsCount').classList.toggle('hidden', !total);
}

function miniRow(primary, secondary, right, onClick) {
  const row = el(onClick ? 'button' : 'div', 'mini-row');
  if (onClick) { row.type = 'button'; row.style.cssText = 'width:100%;text-align:left;border:0;border-bottom:1px solid var(--line);border-radius:0;background:transparent;padding:10px 0;min-height:0;white-space:normal;font-weight:400'; row.addEventListener('click', onClick); }
  const left = el('div'); left.append(el('div', 'primary-line', primary), el('div', 'secondary-line', secondary));
  row.append(left, typeof right === 'string' ? el('strong', 'num', right) : right);
  return row;
}

function attentionButton(label, note, count, tone, onClick) {
  const button = el('button', `attention-item ${tone}`); button.type = 'button';
  const text = el('span', '', label); text.appendChild(el('small', '', note));
  button.append(text, el('b', 'num', typeof count === 'number' ? formatCount(count) : count));
  button.addEventListener('click', onClick);
  return button;
}

function goToPartners(status) { partnerFilter.status = status; setActiveChip('partnerStatusChips', status); partnerPager.reset(); activateTab('partners'); if (loaded.has('partners')) renderPartners(); }
function goToDisputes(status) { disputeState.status = status; setActiveChip('disputeStatusChips', status); disputePager.reset(); activateTab('disputes', { reload: true }); }
function goToPayouts(currencyCode) { setCurrency(currencyCode); payoutState.status = 'due'; setActiveChip('payoutStatusChips', 'due'); payoutPager.reset(); activateTab('payouts', { reload: true }); }

function renderOverview(data) {
  renderHero(data.owed);
  const p = data.partners; const d = data.disputes;
  $('kpiActive').textContent = formatCount(p.active);
  $('kpiNew').textContent = p.newPartners ? `+${p.newPartners} in 30 days` : 'No new';
  $('kpiDisputes').textContent = formatCount(d.open + d.inReview);
  $('kpiInReview').textContent = d.inReview ? `${d.inReview} in review` : `${d.closed30d} closed in 30 days`;
  const inrPaid = data.paidLast30Days.find((row) => row.currency === 'INR') || { amountPaise: 0, payouts: 0 };
  const usdPaid = data.paidLast30Days.find((row) => row.currency === 'USD');
  $('kpiPaid').textContent = money(inrPaid.amountPaise, 'INR', { compact: inrPaid.amountPaise >= 10000000 });
  $('kpiPaidCount').textContent = `${formatCount(inrPaid.payouts + (usdPaid?.payouts || 0))} payout${inrPaid.payouts + (usdPaid?.payouts || 0) === 1 ? '' : 's'}${usdPaid ? ` · +${money(usdPaid.amountPaise, 'USD')}` : ''}`;
  $('kpiNoUpi').textContent = formatCount(p.missingUpi);
  $('statPartners').textContent = formatCount(p.total);
  $('statNew').textContent = formatCount(p.newPartners);
  const activeDisputes = d.open + d.inReview;
  $('disputesCount').textContent = activeDisputes; $('disputesCount').classList.toggle('hidden', !activeDisputes);

  const list = $('attentionList'); list.replaceChildren();
  let issues = 0;
  if (d.open) { issues++; list.appendChild(attentionButton('Disputes waiting for a reply', d.oldestActiveAt ? `Oldest opened ${relativeTime(d.oldestActiveAt)}` : 'Partners are waiting', d.open, 'bad', () => goToDisputes('open'))); }
  if (d.inReview) { issues++; list.appendChild(attentionButton('Disputes in review', 'Remember to resolve them', d.inReview, 'warn', () => goToDisputes('in_review'))); }
  data.owed.filter((row) => row.duePaise > 0).forEach((row) => {
    issues++;
    list.appendChild(attentionButton(`Payouts due · ${row.currency === 'USD' ? 'International' : 'India'}`, `${money(row.duePaise, row.currency)} across ${row.partners} partner${row.partners === 1 ? '' : 's'}`, row.partners, 'bad', () => goToPayouts(row.currency)));
  });
  if (p.missingUpi) { issues++; list.appendChild(attentionButton('Partners without a UPI ID', 'They can’t be paid until they add one', p.missingUpi, 'warn', () => goToPartners('noupi'))); }
  if (p.codeNotChosen) { issues++; list.appendChild(attentionButton('Partners who haven’t picked a code', 'They can’t share a link yet; a nudge helps', p.codeNotChosen, 'warn', () => goToPartners('nocode'))); }
  if (!issues) list.appendChild(el('div', 'mini-empty', 'Nothing needs your attention. Nice work.'));
  $('attentionTotal').textContent = issues ? `${issues} to do` : 'All clear';

  const top = $('overviewTop'); top.replaceChildren();
  $('topCaption').textContent = `Sales so far in ${monthLabel(data.period)}`;
  if (!data.topThisMonth.length) top.appendChild(el('div', 'mini-empty', 'No partner sales yet this month.'));
  data.topThisMonth.forEach((row) => top.appendChild(miniRow(row.influencer_name, `${row.code} · ${money(row.commission_paise, row.currency)} commission`, `${formatCount(row.sales)} sale${row.sales === 1 ? '' : 's'}`, () => openPartnerDrawer(row.code))));

  const disputes = $('overviewDisputes'); disputes.replaceChildren();
  if (!data.activeDisputes.length) disputes.appendChild(el('div', 'mini-empty', 'No open disputes.'));
  data.activeDisputes.forEach((row) => disputes.appendChild(miniRow(row.subject, `${row.partner_name} · ${CATEGORY_LABELS[row.category]} · ${relativeTime(row.updated_at)}`, statusPill(row.status), () => openDisputeDrawer(row.id))));

  const activity = $('overviewActivity'); activity.replaceChildren();
  if (!data.activity.length) activity.appendChild(el('div', 'mini-empty', 'No changes recorded yet.'));
  data.activity.forEach((row) => activity.appendChild(miniRow(`${ACTION_LABELS[row.action] || row.action} · ${row.target}`, `${row.detail ? `${row.detail} · ` : ''}${row.actor} · ${relativeTime(row.created_at)}`, el('span'))));
}

async function loadOverview() {
  try {
    const data = await api('/api/manager/overview');
    renderOverview(data);
    return true;
  } catch (error) {
    if (error.status !== 401) {
      $('overviewDueSub').textContent = `Could not load the overview: ${error.message}`;
      toast(`Could not load the overview: ${error.message}`, 'error');
    }
    loaded.delete('overview');
    return false;
  }
}
$('refreshOverviewBtn').addEventListener('click', () => withBusy($('refreshOverviewBtn'), async () => { if (await loadOverview()) toast('Overview refreshed.'); }));

/* ======================================================================
   Partners
   ====================================================================== */

let partners = [];
let editingCode = '';
const partnerFilter = { query: '', status: 'all', sort: 'newest' };
const partnerPager = createPager($('partnerPager'), () => renderPartners(), { label: 'partners' });
const PARTNER_FILTERS = {
  active: (p) => p.active, paused: (p) => !p.active, owed: (p) => Number(p.outstanding_paise) > 0,
  noupi: (p) => !p.upi_id, nocode: (p) => Number(p.code_chosen) === 0, disputes: (p) => Number(p.open_disputes) > 0
};
const PARTNER_SORTS = {
  newest: (a, b) => b.created_at - a.created_at,
  owed: (a, b) => b.outstanding_paise - a.outstanding_paise,
  sales: (a, b) => b.sales - a.sales,
  recent_sale: (a, b) => (b.last_sale_at || 0) - (a.last_sale_at || 0),
  name: (a, b) => a.influencer_name.localeCompare(b.influencer_name)
};

function filteredPartners() {
  const query = partnerFilter.query.toLowerCase();
  let rows = partners;
  if (query) rows = rows.filter((p) => `${p.code} ${p.influencer_name} ${p.influencer_email} ${p.instagram_id || ''}`.toLowerCase().includes(query));
  if (PARTNER_FILTERS[partnerFilter.status]) rows = rows.filter(PARTNER_FILTERS[partnerFilter.status]);
  return [...rows].sort(PARTNER_SORTS[partnerFilter.sort] || PARTNER_SORTS.newest);
}

function renderPartners() {
  const tbody = $('partnerRows'); tbody.replaceChildren();
  const rows = filteredPartners();
  $('partnerEmpty').classList.toggle('hidden', rows.length > 0);
  partnerPager.slice(rows).forEach((partner) => {
    const tr = el('tr', 'clickable'); tr.tabIndex = 0;
    const who = cell(partner.influencer_name, `${partner.influencer_email}${partner.instagram_id ? ` · @${partner.instagram_id}` : ''}`);
    const code = el('td'); const tags = el('div', 'door-row');
    tags.append(el('span', 'code-tag', Number(partner.code_chosen) === 0 ? `${partner.code} (temporary)` : partner.code), pill(partner.active ? 'Active' : 'Paused', partner.active ? 'good' : ''));
    if (!partner.upi_id) tags.appendChild(pill('No UPI', 'warn'));
    if (Number(partner.open_disputes)) tags.appendChild(pill(`${partner.open_disputes} dispute${partner.open_disputes === 1 ? '' : 's'}`, 'bad'));
    code.append(tags, el('div', 'secondary-line', `${partner.discount_bps / 100}% off · ${partner.commission_bps / 100}% commission`));
    const owed = el('td', 'right amount', money(partner.outstanding_paise)); if (Number(partner.outstanding_paise) > 0) owed.style.fontWeight = '700';
    const actions = el('div', 'row-actions');
    actions.append(
      makeButton('Open', () => openPartnerDrawer(partner.code)),
      makeButton('Edit', () => editPartner(partner)),
      makeButton(partner.active ? 'Pause' : 'Resume', (_, b) => togglePartner(partner, b))
    );
    const actionCell = el('td', 'right'); actionCell.appendChild(actions);
    tr.append(who, code, el('td', 'right num', formatCount(partner.sales)), el('td', 'right amount', money(partner.net_commission_paise)), owed,
      cell(partner.last_sale_at ? relativeTime(partner.last_sale_at) : 'No sales yet', partner.last_login_at ? `Signed in ${relativeTime(partner.last_login_at)}` : (partner.has_account ? '' : 'Never signed in')), actionCell);
    tr.addEventListener('click', () => openPartnerDrawer(partner.code));
    tr.addEventListener('keydown', (event) => { if (event.key === 'Enter') openPartnerDrawer(partner.code); });
    tbody.appendChild(tr);
  });
}

async function loadPartners() {
  if (!partners.length) skeletonRows($('partnerRows'), 7, 6);
  try {
    const data = await api(`/api/manager/partners?currency=${currency}`);
    partners = data.partners;
    renderPartners();
    return true;
  } catch (error) {
    if (error.status !== 401) toast(`Could not load partners: ${error.message}`, 'error');
    $('partnerRows').replaceChildren();
    loaded.delete('partners');
    return false;
  }
}

$('partnerSearch').addEventListener('input', debounce((event) => { partnerFilter.query = event.target.value.trim(); partnerPager.reset(); renderPartners(); }, 150));
$('partnerSort').addEventListener('change', (event) => { partnerFilter.sort = event.target.value; renderPartners(); });
$('partnerStatusChips').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]'); if (!button) return;
  partnerFilter.status = button.dataset.status; setActiveChip('partnerStatusChips', partnerFilter.status); partnerPager.reset(); renderPartners();
});
$('exportPartnersBtn').addEventListener('click', () => {
  const rows = filteredPartners();
  if (!rows.length) return toast('No partners to export with these filters.', 'error');
  downloadCsv(`invitestory-partners-${currency}-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Code', 'Name', 'Email', 'Instagram', 'UPI ID', 'Active', 'Discount %', 'Commission %', 'Sales', `Net commission (${currency})`, `Paid (${currency})`, `Owed (${currency})`, 'Open disputes', 'Joined'],
    rows.map((p) => [p.code, p.influencer_name, p.influencer_email, p.instagram_id, p.upi_id, p.active ? 'yes' : 'no', p.discount_bps / 100, p.commission_bps / 100, p.sales, (p.net_commission_paise / 100).toFixed(2), (p.paid_paise / 100).toFixed(2), (p.outstanding_paise / 100).toFixed(2), p.open_disputes, formatDate(p.created_at)]));
  toast(`Exported ${formatCount(rows.length)} partners.`);
});

let partnerFormSnapshot = '';
const partnerFormValues = () => JSON.stringify(['partnerCode', 'partnerName', 'partnerEmail', 'partnerInstagram', 'partnerUpi', 'partnerDiscount', 'partnerCommission', 'partnerNotes'].map((id) => $(id).value).concat($('partnerActive').checked));

function openPartnerForm(partner = null) {
  editingCode = partner?.code || '';
  $('partnerFormTitle').textContent = partner ? `Edit ${partner.influencer_name}` : 'Add a partner';
  $('partnerFormHint').textContent = partner ? 'The coupon code and email can’t be changed here.' : 'Most partners join themselves from the partner page. Add one here if you signed them up directly.';
  $('partnerCode').value = partner?.code || '';
  $('partnerName').value = partner?.influencer_name || '';
  $('partnerEmail').value = partner?.influencer_email || '';
  $('partnerInstagram').value = partner?.instagram_id ? `@${partner.instagram_id}` : '';
  $('partnerUpi').value = partner?.upi_id || '';
  $('partnerDiscount').value = partner ? partner.discount_bps / 100 : 25;
  $('partnerCommission').value = partner ? partner.commission_bps / 100 : 25;
  $('partnerNotes').value = partner?.notes || '';
  $('partnerActive').checked = partner ? Boolean(partner.active) : true;
  $('partnerCode').disabled = Boolean(partner); $('partnerEmail').disabled = Boolean(partner);
  setMessage($('partnerFormMessage'), '');
  $('partnerForm').classList.remove('hidden');
  partnerFormSnapshot = partnerFormValues();
  $('partnerForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
  (partner ? $('partnerName') : $('partnerCode')).focus({ preventScroll: true });
}

async function closePartnerForm({ force = false } = {}) {
  if (!force && partnerFormValues() !== partnerFormSnapshot && !(await confirmDialog({ title: 'Discard these changes?', body: 'You changed this partner’s details but have not saved them.', confirmLabel: 'Discard', danger: true }))) return;
  $('partnerForm').classList.add('hidden');
  editingCode = '';
}

function editPartner(partner) {
  if (openDrawerEl) closeDrawer({ keepFocus: true });
  activateTab('partners');
  openPartnerForm(partner);
}

$('showPartnerFormBtn').addEventListener('click', () => openPartnerForm());
$('cancelPartnerForm').addEventListener('click', () => closePartnerForm());
$('partnerCode').addEventListener('input', () => { const input = $('partnerCode'); const clean = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12); if (clean !== input.value) input.value = clean; });
$('partnerForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const message = $('partnerFormMessage');
  withBusy($('savePartnerBtn'), async () => {
    const body = {
      influencerName: $('partnerName').value, instagramId: $('partnerInstagram').value, upiId: $('partnerUpi').value,
      discountPercent: Number($('partnerDiscount').value), commissionPercent: Number($('partnerCommission').value), notes: $('partnerNotes').value, active: $('partnerActive').checked
    };
    const wasEditing = editingCode;
    if (wasEditing) {
      const result = await api(`/api/manager/partners/${encodeURIComponent(wasEditing)}`, jsonBody('PATCH', body));
      toast(result.changed ? `${body.influencerName} saved.` : 'No changes to save.');
    } else {
      const result = await api('/api/manager/partners', jsonBody('POST', { ...body, code: $('partnerCode').value, influencerEmail: $('partnerEmail').value }));
      toast(`${body.influencerName} added with code ${result.code}.`);
    }
    await closePartnerForm({ force: true });
    await loadPartners();
    loaded.delete('overview');
  }, { busyLabel: 'Saving…', errorTarget: message });
});

async function togglePartner(partner, button) {
  const pausing = Boolean(partner.active);
  if (pausing && !(await confirmDialog({ title: `Pause ${partner.code}?`, body: `Customers won’t be able to use ${partner.code} until you resume it. Sales already made still count for ${partner.influencer_name}.`, confirmLabel: 'Pause code' }))) return;
  await withBusy(button, async () => {
    await api(`/api/manager/partners/${encodeURIComponent(partner.code)}`, jsonBody('PATCH', { active: !pausing }));
    toast(pausing ? `${partner.code} paused.` : `${partner.code} is active again.`);
    await loadPartners();
    if (openDrawerEl?.id === 'partnerDrawer') openPartnerDrawer(partner.code);
  });
}

async function removePartner(partner, button) {
  const ok = await confirmDialog({ title: `Remove ${partner.influencer_name}?`, body: `${partner.code} stops working straight away and the partner disappears from these lists. Their sales and payout records are kept, and the code can’t be reused.`, confirmLabel: 'Remove partner', danger: true, requireText: partner.code });
  if (!ok) return;
  await withBusy(button, async () => {
    await api(`/api/manager/partners/${encodeURIComponent(partner.code)}`, { method: 'DELETE' });
    toast(`${partner.influencer_name} removed.`);
    closeDrawer();
    await loadPartners();
    loaded.delete('overview'); loaded.delete('payouts');
  }, { busyLabel: 'Removing…' });
}

async function openPartnerDrawer(code) {
  const drawer = $('partnerDrawer');
  const body = $('partnerDrawerBody');
  $('partnerDrawerTitle').textContent = code;
  $('partnerDrawerSub').textContent = 'Loading…';
  body.replaceChildren(el('div', 'drawer-section', 'Loading partner…'));
  openDrawer(drawer);
  try {
    const data = await api(`/api/manager/partners/${encodeURIComponent(code)}?currency=${currency}`);
    const partner = data.partner;
    const listRow = partners.find((p) => p.code === code);
    $('partnerDrawerTitle').textContent = partner.influencer_name;
    $('partnerDrawerSub').textContent = `${partner.code} · ${partner.influencer_email}`;
    body.replaceChildren();

    const net = data.months.reduce((sum, row) => sum + row.netPaise, 0);
    const paid = data.months.reduce((sum, row) => sum + row.paidPaise, 0);
    const due = data.months.filter((row) => row.state === 'due' || row.state === 'scheduled').reduce((sum, row) => sum + row.balancePaise, 0);
    const summary = el('div', 'drawer-section');
    const strip = el('div', 'stat-strip');
    [['Sales', formatCount(data.transactions.length)], ['Net earned', money(net)], ['Paid', money(paid)], ['Due now', money(due)]].forEach(([label, value]) => {
      const box = el('div'); box.append(el('span', '', label), el('strong', 'num', value)); strip.appendChild(box);
    });
    const actions = el('div', 'detail-actions');
    actions.append(
      makeButton('Copy share link', (_, b) => copyWithFeedback(b, `${location.origin}/?ref=${encodeURIComponent(partner.code)}`, 'Share link copied.'), 'btn-sm btn-primary'),
      makeButton('Edit details', () => editPartner(listRow || partner)),
      makeButton(partner.active ? 'Pause code' : 'Resume code', (_, b) => togglePartner(partner, b))
    );
    summary.append(strip, actions);
    if (data.account && Number(data.account.code_chosen) === 0) summary.appendChild(el('p', 'notice', `${partner.influencer_name} hasn’t picked their coupon code yet, so ${partner.code} is a temporary code. Remind them to choose one in their dashboard.`));
    body.appendChild(summary);

    const details = sectionBlock('Details');
    const grid = el('div', 'partner-contact');
    const add = (label, value, href = '') => {
      const item = el('div'); const detail = href ? el('a', '', value) : el('strong', '', value);
      if (href) { detail.href = href; detail.target = '_blank'; detail.rel = 'noopener'; }
      item.append(el('span', '', label), detail); grid.appendChild(item);
    };
    add('Email', partner.influencer_email, `mailto:${partner.influencer_email}`);
    add('Instagram', partner.instagram_id ? `@${partner.instagram_id}` : 'Not added', partner.instagram_id ? `https://instagram.com/${encodeURIComponent(partner.instagram_id)}` : '');
    add('UPI payout ID', partner.upi_id || 'Not added — they can’t be paid yet');
    add('Terms', `${partner.discount_bps / 100}% customer discount · ${partner.commission_bps / 100}% commission`);
    add('Joined', formatDate(partner.created_at));
    add('Last sign-in', data.account?.last_login_at ? formatDate(data.account.last_login_at, true) : (data.account ? 'Not yet' : 'No partner account'));
    details.appendChild(grid);
    if (partner.notes) details.appendChild(el('p', 'hint', partner.notes));
    body.appendChild(details);

    const months = sectionBlock(`Monthly earnings · ${currency === 'USD' ? 'International' : 'India'}`);
    if (!data.months.length) months.appendChild(el('p', 'hint', 'No commission earned yet.'));
    else {
      const wrap = el('div', 'table-wrap'); const table = el('table', 'coupon-table period-table');
      const head = el('thead'); const hr = el('tr'); ['Month', 'Net earned', 'Payout', 'Status', ''].forEach((label) => hr.appendChild(el('th', '', label))); head.appendChild(hr);
      const tbody = el('tbody');
      data.months.forEach((row) => {
        const tr = el('tr');
        const [label, tone] = PAYOUT_STATE[row.state] || [row.state, ''];
        const statusCell = el('td'); statusCell.appendChild(pill(label, tone));
        const actionCell = el('td');
        if (row.state !== 'in_progress' && (row.payout || row.balancePaise > 0)) actionCell.appendChild(makeButton(row.payout ? 'Update' : 'Record', () => openPayoutDrawer({ ...row, name: partner.influencer_name, email: partner.influencer_email, upiId: partner.upi_id })));
        const recorded = row.payout ? `${money(row.payout.amountPaise)} recorded${row.payout.status !== 'paid' ? ` (${row.payout.status})` : ''}` : (row.paidPaise ? 'Covered by another month’s payout' : '—');
        tr.append(el('td', '', monthLabel(row.period)), el('td', 'num', money(row.netPaise)), el('td', 'num', recorded), statusCell, actionCell);
        tbody.appendChild(tr);
      });
      table.append(head, tbody); wrap.appendChild(table); months.appendChild(wrap);
    }
    body.appendChild(months);

    const sales = sectionBlock('Sales and refunds');
    const salesWrap = el('div', 'table-wrap'); const salesTable = el('table', 'coupon-table');
    const salesHead = el('thead'); const shr = el('tr'); ['Date', 'Reference', 'Paid', 'Commission', 'Refund'].forEach((label) => shr.appendChild(el('th', '', label))); salesHead.appendChild(shr);
    const salesBody = el('tbody'); salesTable.append(salesHead, salesBody); salesWrap.appendChild(salesTable);
    const pagerEl = el('div', 'pagination'); pagerEl.style.padding = '10px 0 0';
    const salesPager = createPager(pagerEl, () => drawSales(), { sizes: [10, 25, 50], label: 'sales' });
    salesPager.state.pageSize = 10;
    function drawSales() {
      salesBody.replaceChildren();
      if (!data.transactions.length) { emptyRow(salesBody, 5, 'No sales yet.'); pagerEl.replaceChildren(); return; }
      salesPager.slice(data.transactions).forEach((row) => {
        const tr = el('tr');
        [formatDate(row.published_at), row.reference || '—', money(row.amount_paise), money(row.commission_paise), row.refund_status === 'none' ? '—' : row.refund_status].forEach((value) => tr.appendChild(el('td', '', value)));
        salesBody.appendChild(tr);
      });
    }
    drawSales();
    sales.append(salesWrap, pagerEl);
    body.appendChild(sales);

    const disputes = sectionBlock('Disputes');
    if (!data.disputes.length) disputes.appendChild(el('p', 'hint', 'This partner hasn’t raised any disputes.'));
    data.disputes.forEach((row) => disputes.appendChild(miniRow(row.subject, `${CATEGORY_LABELS[row.category]} · opened ${formatDate(row.created_at)}`, statusPill(row.status), () => openDisputeDrawer(row.id))));
    body.appendChild(disputes);

    const statement = sectionBlock('Monthly statement');
    statement.appendChild(el('p', 'hint', data.reports.length ? `Last emailed: ${monthLabel(data.reports[0].period)} · ${formatDate(data.reports[0].sent_at, true)}. Statements also go out automatically each month.` : 'Statements go out automatically each month. Send one now if the partner asks.'));
    const statementForm = el('form', 'statement-form');
    const statementMonth = el('input'); statementMonth.type = 'month'; statementMonth.value = previousIndiaMonth(); statementMonth.max = currentIndiaMonth(); statementMonth.required = true; statementMonth.setAttribute('aria-label', 'Statement month');
    const send = el('button', '', 'Email statement'); send.type = 'submit';
    const statementMessage = el('p', 'message wide');
    statementForm.append(statementMonth, send, statementMessage);
    statementForm.addEventListener('submit', (event) => {
      event.preventDefault();
      withBusy(send, async () => {
        await api(`/api/manager/partners/${encodeURIComponent(partner.code)}/statement`, jsonBody('POST', { period: statementMonth.value }));
        toast(`${monthLabel(statementMonth.value)} statement emailed to ${partner.influencer_email}.`);
        setMessage(statementMessage, 'Sent.', 'success');
      }, { busyLabel: 'Sending…', errorTarget: statementMessage });
    });
    statement.appendChild(statementForm);
    body.appendChild(statement);

    const danger = sectionBlock('Remove partner');
    danger.appendChild(el('p', 'hint', 'Their code stops working. Sales, payouts and disputes are kept.'));
    const removeBtn = makeButton('Remove partner', (_, b) => removePartner(partner, b), 'btn-danger'); removeBtn.style.marginTop = '10px';
    danger.appendChild(removeBtn);
    body.appendChild(danger);
  } catch (error) {
    if (error.status === 401) return;
    $('partnerDrawerSub').textContent = '';
    body.replaceChildren();
    const failed = el('div', 'drawer-section'); const message = el('p', 'message', error.message); message.dataset.type = 'error';
    failed.append(message, makeButton('Try again', () => openPartnerDrawer(code)));
    body.appendChild(failed);
  }
}

/* ======================================================================
   Payouts
   ====================================================================== */

const payoutState = { status: 'due', query: '', rows: [], totals: null };
const payoutPager = createPager($('payoutPager'), () => renderPayouts(), { label: 'months' });

function filteredPayouts() {
  const query = payoutState.query.toLowerCase();
  return query ? payoutState.rows.filter((row) => `${row.code} ${row.name} ${row.email} ${row.period}`.toLowerCase().includes(query)) : payoutState.rows;
}

function renderPayouts() {
  const totals = payoutState.totals;
  if (totals) {
    $('payoutDueTotal').textContent = money(totals.duePaise);
    $('payoutDuePartners').textContent = formatCount(totals.duePartners);
    $('payoutNoUpi').textContent = formatCount(totals.dueMissingUpi);
    $('payoutInProgress').textContent = money(totals.inProgressPaise);
  }
  const tbody = $('payoutRows'); tbody.replaceChildren();
  const rows = filteredPayouts();
  const emptyText = { due: ['Nothing to pay', 'Every finished month is settled.'], in_progress: ['No sales this month yet', 'Commission earned this month shows here until the month ends.'], settled: ['No payouts recorded', 'Paid months show here.'], all: ['No commission yet', 'Months with partner sales show here.'] }[payoutState.status];
  $('payoutEmptyTitle').textContent = payoutState.query ? 'No matches' : emptyText[0];
  $('payoutEmptyText').textContent = payoutState.query ? 'Try another search.' : emptyText[1];
  $('payoutEmpty').classList.toggle('hidden', rows.length > 0);
  payoutPager.slice(rows).forEach((row) => {
    const tr = el('tr', row.state === 'in_progress' || !(row.state === 'due' || row.state === 'scheduled' || row.payout) ? '' : 'clickable');
    const [label, tone] = PAYOUT_STATE[row.state] || [row.state, ''];
    const status = el('td'); const tags = el('div', 'door-row'); tags.appendChild(pill(label, tone));
    if (!row.upiId && row.balancePaise > 0) tags.appendChild(pill('No UPI', 'warn'));
    status.appendChild(tags);
    const balance = el('td', 'right amount', row.balancePaise < 0 ? `−${money(-row.balancePaise)}` : money(row.balancePaise));
    if (row.balancePaise > 0 && row.state !== 'in_progress') balance.style.fontWeight = '700';
    const actionCell = el('td', 'right');
    const actionable = row.state === 'due' || row.state === 'scheduled' || Boolean(row.payout);
    if (row.state !== 'in_progress' && actionable) actionCell.appendChild(makeButton(row.state === 'due' || row.state === 'scheduled' ? 'Record payout' : 'Update', () => openPayoutDrawer(row), row.state === 'due' ? 'btn-sm btn-primary' : 'btn-sm'));
    else if (row.state === 'settled') actionCell.appendChild(el('span', 'secondary-line', 'Covered by another month’s payout'));
    tr.append(cell(monthLabel(row.period), row.period), cell(row.name, `${row.code}${row.upiId ? ` · ${row.upiId}` : ''}`), el('td', 'right num', formatCount(row.sales)),
      cell(money(row.netPaise), row.reversedPaise ? `${money(row.reversedPaise)} reversed` : '', 'right'),
      el('td', 'right amount', row.paidPaise ? money(row.paidPaise) : '—'), balance, status, actionCell);
    if (row.state !== 'in_progress' && actionable) tr.addEventListener('click', () => openPayoutDrawer(row));
    tbody.appendChild(tr);
  });
}

async function loadPayouts() {
  if (!payoutState.rows.length) skeletonRows($('payoutRows'), 8, 6);
  try {
    const data = await api(`/api/manager/payouts?currency=${currency}&status=${payoutState.status}`);
    payoutState.rows = data.rows; payoutState.totals = data.totals;
    renderPayouts();
    return true;
  } catch (error) {
    if (error.status !== 401) toast(`Could not load payouts: ${error.message}`, 'error');
    $('payoutRows').replaceChildren();
    loaded.delete('payouts');
    return false;
  }
}

$('payoutStatusChips').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]'); if (!button) return;
  payoutState.status = button.dataset.status; setActiveChip('payoutStatusChips', payoutState.status); payoutPager.reset(); payoutState.rows = []; loadPayouts();
});
$('payoutSearch').addEventListener('input', debounce((event) => { payoutState.query = event.target.value.trim(); payoutPager.reset(); renderPayouts(); }, 150));
$('exportPayoutsBtn').addEventListener('click', () => {
  const rows = filteredPayouts();
  if (!rows.length) return toast('Nothing to export with these filters.', 'error');
  downloadCsv(`invitestory-payouts-${payoutState.status}-${currency}-${new Date().toISOString().slice(0, 10)}.csv`,
    ['Month', 'Code', 'Partner', 'Email', 'UPI ID', 'Sales', `Commission (${currency})`, `Reversed (${currency})`, `Net earned (${currency})`, `Paid (${currency})`, `Balance (${currency})`, 'Status', 'Payment reference'],
    rows.map((row) => [row.period, row.code, row.name, row.email, row.upiId, row.sales, (row.commissionPaise / 100).toFixed(2), (row.reversedPaise / 100).toFixed(2), (row.netPaise / 100).toFixed(2), (row.paidPaise / 100).toFixed(2), (row.balancePaise / 100).toFixed(2), (PAYOUT_STATE[row.state] || [row.state])[0], row.payout?.reference || '']));
  toast(`Exported ${formatCount(rows.length)} rows.`);
});

function openPayoutDrawer(row) {
  const body = $('payoutDrawerBody');
  $('payoutDrawerTitle').textContent = `${row.name} · ${monthLabel(row.period)}`;
  $('payoutDrawerSub').textContent = `${row.code}${row.email ? ` · ${row.email}` : ''}`;
  body.replaceChildren();

  const summary = el('div', 'drawer-section');
  const strip = el('div', 'stat-strip');
  [['Sales', formatCount(row.sales)], ['Commission', money(row.commissionPaise)], ['Reversed by refunds', money(row.reversedPaise)], ['Net to pay', money(row.netPaise)]].forEach(([label, value]) => {
    const box = el('div'); box.append(el('span', '', label), el('strong', 'num', value)); strip.appendChild(box);
  });
  summary.appendChild(strip);
  if (row.payout) {
    const recorded = `${row.payout.status === 'paid' ? 'Paid' : row.payout.status === 'scheduled' ? 'Scheduled' : 'Marked unpaid'}: ${money(row.payout.amountPaise)}${row.payout.reference ? ` · ref ${row.payout.reference}` : ''}${row.payout.paidAt ? ` · ${formatDate(row.payout.paidAt)}` : ''}.`;
    summary.appendChild(el('p', 'notice info', `Already recorded — ${recorded} Saving replaces this record; the old values stay in the activity log.`));
  }
  if (row.balancePaise < 0) summary.appendChild(el('p', 'notice', `More was paid than earned (refunds came in after the payout). The partner is ahead by ${money(-row.balancePaise)}.`));
  if (!row.payout && row.paidPaise > 0) summary.appendChild(el('p', 'notice info', `${money(row.paidPaise)} of this month is already covered by a payout recorded under another month. Payments are applied to the oldest months first.`));
  body.appendChild(summary);

  const section = sectionBlock('Record the payment');
  section.appendChild(el('p', 'hint', row.upiId ? `Pay ${row.upiId} by UPI for ${monthLabel(row.period)}, then record the total amount paid for the month and the UPI reference (UTR).` : 'This partner has no UPI ID. Ask them to add one in their dashboard, or record a payment you made another way.'));
  if (row.upiId) section.appendChild(makeButton('Copy UPI ID', (_, b) => copyWithFeedback(b, row.upiId, 'UPI ID copied.')));
  const form = el('form', 'payout-form');
  const amount = el('input'); amount.type = 'number'; amount.min = '0'; amount.step = '0.01'; amount.required = true; amount.setAttribute('aria-label', `Total paid for the month (${currency})`);
  // This month's record must hold what it already holds plus whatever is still unpaid.
  const ownPaid = row.payout?.status === 'paid' ? row.payout.amountPaise : 0;
  const expectedPaise = ownPaid + Math.max(0, row.balancePaise);
  amount.value = (expectedPaise / 100).toFixed(2);
  const status = el('select'); status.setAttribute('aria-label', 'Payout status');
  [['paid', 'Paid'], ['scheduled', 'Scheduled'], ['unpaid', 'Not paid']].forEach(([value, label]) => { const option = el('option', '', label); option.value = value; status.appendChild(option); });
  status.value = row.payout?.status === 'scheduled' ? 'paid' : (row.payout?.status || 'paid');
  const reference = el('input'); reference.type = 'text'; reference.maxLength = 120; reference.placeholder = 'UPI reference (UTR)'; reference.value = row.payout?.reference || ''; reference.setAttribute('aria-label', 'Payment reference');
  const syncRequired = () => { reference.required = status.value === 'paid'; };
  status.addEventListener('change', syncRequired); syncRequired();
  const save = el('button', 'btn-primary wide', 'Save payout'); save.type = 'submit';
  const message = el('p', 'message wide');
  form.append(amount, status, reference, save, message);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    withBusy(save, async () => {
      const amountPaise = Math.round(Number(amount.value) * 100);
      if (status.value === 'paid' && !row.upiId && !(await confirmDialog({ title: 'Record a payout without a UPI ID?', body: `${row.name} hasn’t added a UPI ID. Only continue if you paid them another way.`, confirmLabel: 'Record payout' }))) return;
      if (status.value === 'paid' && amountPaise !== expectedPaise && !(await confirmDialog({ title: 'Amount differs from what is owed', body: `For ${monthLabel(row.period)} this record should be ${money(expectedPaise)} to settle ${row.name}’s balance, and you entered ${money(amountPaise)}. Record ${money(amountPaise)} anyway?`, confirmLabel: 'Record this amount' }))) return;
      await api(`/api/manager/partners/${encodeURIComponent(row.code)}/payouts/${row.period}?currency=${currency}`, jsonBody('PUT', { status: status.value, amountPaise, reference: reference.value }));
      toast(status.value === 'paid' ? `Payout to ${row.name} for ${monthLabel(row.period)} recorded.` : `${monthLabel(row.period)} for ${row.name} marked ${status.value === 'scheduled' ? 'scheduled' : 'not paid'}.`);
      closeDrawer();
      loaded.delete('overview'); loaded.delete('partners'); loaded.delete('activity');
      if (currentTab === 'payouts') await loadPayouts(); else loaded.delete('payouts');
    }, { busyLabel: 'Saving…', errorTarget: message });
  });
  section.appendChild(form);
  body.appendChild(section);
  openDrawer($('payoutDrawer'));
  amount.focus({ preventScroll: true });
}

/* ======================================================================
   Disputes
   ====================================================================== */

const disputeState = { status: 'active', category: '', sort: 'recent', query: '' };
const disputePager = createPager($('disputePager'), () => loadDisputes(), { label: 'disputes' });
let disputeRequest = 0;

async function loadDisputes() {
  const seq = ++disputeRequest;
  const tbody = $('disputeRows');
  if (!tbody.children.length) skeletonRows(tbody, 5, 5);
  const params = new URLSearchParams({ status: disputeState.status, sort: disputeState.sort, limit: String(disputePager.state.pageSize), offset: String(disputePager.offset) });
  if (disputeState.category) params.set('category', disputeState.category);
  if (disputeState.query) params.set('q', disputeState.query);
  try {
    const data = await api(`/api/manager/disputes?${params}`);
    if (seq !== disputeRequest) return false;
    tbody.replaceChildren();
    const counts = data.counts || {};
    const labels = { active: (counts.open || 0) + (counts.in_review || 0), open: counts.open || 0, in_review: counts.in_review || 0, resolved: counts.resolved || 0, rejected: counts.rejected || 0 };
    document.querySelectorAll('#disputeStatusChips button').forEach((button) => {
      const base = button.textContent.replace(/\s·\s\d+$/, '');
      const count = labels[button.dataset.status];
      button.textContent = count ? `${base} · ${count}` : base;
    });
    $('disputesCount').textContent = labels.active; $('disputesCount').classList.toggle('hidden', !labels.active);
    $('disputeEmpty').classList.toggle('hidden', data.disputes.length > 0);
    disputePager.render(data.pagination.total);
    data.disputes.forEach((row) => {
      const tr = el('tr', 'clickable'); tr.tabIndex = 0;
      const what = el('td'); const head = el('div', 'door-row'); head.append(el('span', 'ref-tag', row.ref), el('span', 'primary-line', row.subject));
      what.append(head, el('div', 'secondary-line', `${CATEGORY_LABELS[row.category]}${row.period ? ` · ${monthLabel(row.period)}` : ''}${row.reference ? ` · ref ${row.reference}` : ''}`));
      const status = el('td'); status.appendChild(statusPill(row.status));
      const waiting = row.last_author === 'partner' && ['open', 'in_review'].includes(row.status);
      tr.append(what, cell(row.partner_name, `${row.coupon_code} · ${row.partner_email}`), status,
        cell(waiting ? 'Partner is waiting' : 'You replied', `${relativeTime(row.updated_at)} · ${row.messages} message${row.messages === 1 ? '' : 's'}`), cell(formatDate(row.created_at)));
      if (waiting) tr.children[3].firstChild.style.color = 'var(--red, #c2410c)';
      tr.addEventListener('click', () => openDisputeDrawer(row.id));
      tr.addEventListener('keydown', (event) => { if (event.key === 'Enter') openDisputeDrawer(row.id); });
      tbody.appendChild(tr);
    });
    return true;
  } catch (error) {
    if (seq !== disputeRequest) return false;
    tbody.replaceChildren();
    if (error.status !== 401) toast(`Could not load disputes: ${error.message}`, 'error');
    loaded.delete('disputes');
    return false;
  }
}

$('disputeStatusChips').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-status]'); if (!button) return;
  disputeState.status = button.dataset.status; setActiveChip('disputeStatusChips', disputeState.status); disputePager.reset(); loadDisputes();
});
$('disputeCategory').addEventListener('change', (event) => { disputeState.category = event.target.value; disputePager.reset(); loadDisputes(); });
$('disputeSort').addEventListener('change', (event) => { disputeState.sort = event.target.value; disputePager.reset(); loadDisputes(); });
$('disputeSearch').addEventListener('input', debounce((event) => { disputeState.query = event.target.value.trim(); disputePager.reset(); loadDisputes(); }, 300));
$('refreshDisputesBtn').addEventListener('click', () => withBusy($('refreshDisputesBtn'), async () => { if (await loadDisputes()) toast('Disputes refreshed.'); }));

async function openDisputeDrawer(id) {
  if (openDrawerEl?.id === 'disputeDrawer' && replyDirty() && !(await confirmDialog({ title: 'Discard your reply?', body: 'You started a reply to this dispute but have not sent it.', confirmLabel: 'Discard reply', danger: true }))) return;
  const body = $('disputeDrawerBody');
  $('disputeDrawerRef').textContent = 'Dispute';
  $('disputeDrawerTitle').textContent = 'Loading…';
  $('disputeDrawerSub').textContent = '';
  replyBox = null;
  body.replaceChildren(el('div', 'drawer-section', 'Loading dispute…'));
  openDrawer($('disputeDrawer'));
  try {
    const { dispute, partner, messages } = await api(`/api/manager/disputes/${encodeURIComponent(id)}`);
    $('disputeDrawerRef').textContent = `Dispute ${dispute.ref} · ${CATEGORY_LABELS[dispute.category]}`;
    $('disputeDrawerTitle').textContent = dispute.subject;
    $('disputeDrawerSub').textContent = `${partner?.influencer_name || dispute.partner_email} · opened ${formatDate(dispute.created_at, true)}`;
    body.replaceChildren();

    const info = el('div', 'drawer-section');
    const head = el('div', 'door-row'); head.appendChild(statusPill(dispute.status));
    if (partner) head.appendChild(makeButton(`Open ${partner.code}`, () => openPartnerDrawer(partner.code)));
    info.appendChild(head);
    const grid = el('div', 'partner-contact'); grid.style.marginTop = '12px';
    const add = (label, value) => { const item = el('div'); item.append(el('span', '', label), el('strong', '', value)); grid.appendChild(item); };
    add('Partner', partner ? `${partner.influencer_name} (${partner.code})` : dispute.partner_email);
    add('Email', dispute.partner_email);
    add('UPI ID', partner?.upi_id || 'Not added');
    add('Month', dispute.period ? monthLabel(dispute.period) : 'Not given');
    add('Reference', dispute.reference || 'Not given');
    add('Last update', formatDate(dispute.updated_at, true));
    info.appendChild(grid);
    if (partner?.deleted_at) info.appendChild(el('p', 'notice', 'This partner has been removed from the programme.'));
    body.appendChild(info);

    const conversation = sectionBlock('Conversation');
    if (['resolved', 'rejected'].includes(dispute.status) && dispute.resolution) {
      conversation.appendChild(el('div', `resolution-box${dispute.status === 'rejected' ? ' rejected' : ''}`, `${STATUS_LABELS[dispute.status]} ${formatDate(dispute.resolved_at)} — ${dispute.resolution}`));
    }
    const thread = el('div', 'thread');
    messages.forEach((message) => {
      const bubble = el('div', `bubble ${message.author}`);
      bubble.append(el('small', '', `${message.author === 'partner' ? (partner?.influencer_name || 'Partner') : 'InviteStory'} · ${formatDate(message.createdAt, true)}`), document.createTextNode(message.body));
      thread.appendChild(bubble);
    });
    conversation.appendChild(thread);
    body.appendChild(conversation);

    const respond = sectionBlock('Reply or update');
    const form = el('form', 'reply-form');
    const text = el('textarea'); text.maxLength = 2000; text.placeholder = `Write to ${partner?.influencer_name || 'the partner'}. They’ll get it by email and in their dashboard.`; text.setAttribute('aria-label', 'Reply');
    replyBox = text;
    const row = el('div', 'reply-row');
    const statusWrap = el('div'); const statusLabel = el('label', '', 'Status'); statusLabel.htmlFor = 'disputeStatusSelect';
    const status = el('select'); status.id = 'disputeStatusSelect';
    Object.entries(STATUS_LABELS).forEach(([value, label]) => { const option = el('option', '', label); option.value = value; status.appendChild(option); });
    status.value = dispute.status === 'open' ? 'in_review' : dispute.status;
    statusWrap.append(statusLabel, status);
    const send = el('button', 'btn-primary', 'Send'); send.type = 'submit';
    row.append(statusWrap, send);
    const outcomeWrap = el('div'); const outcomeLabel = el('label', '', 'Outcome the partner will see'); outcomeLabel.htmlFor = 'disputeOutcome';
    const outcome = el('textarea'); outcome.id = 'disputeOutcome'; outcome.maxLength = 1000; outcome.placeholder = 'For example: Added the missing sale; ₹249.75 will be in the November payout.'; outcome.value = dispute.resolution || '';
    outcomeWrap.append(outcomeLabel, outcome);
    const message = el('p', 'message');
    const syncOutcome = () => {
      const closing = ['resolved', 'rejected'].includes(status.value);
      outcomeWrap.classList.toggle('hidden', !closing);
      outcome.required = closing;
      send.textContent = closing ? (status.value === 'resolved' ? 'Resolve and notify' : 'Close and notify') : (status.value !== dispute.status ? 'Update and send' : 'Send reply');
    };
    status.addEventListener('change', syncOutcome); syncOutcome();
    form.append(text, outcomeWrap, row, message);
    if (dispute.status === 'open') form.prepend(el('p', 'hint', 'Replying moves the dispute to “In review” unless you choose another status.'));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      withBusy(send, async () => {
        const closing = ['resolved', 'rejected'].includes(status.value);
        if (!text.value.trim() && status.value === dispute.status && (!closing || outcome.value.trim() === (dispute.resolution || ''))) {
          setMessage(message, 'Write a reply or change the status.', 'error'); return;
        }
        const result = await api(`/api/manager/disputes/${encodeURIComponent(dispute.id)}`, jsonBody('PATCH', { message: text.value, status: status.value, resolution: closing ? outcome.value : undefined }));
        text.value = '';
        toast(`${closing ? STATUS_LABELS[status.value] : 'Reply sent'}. ${result.emailed ? `${partner?.influencer_name || 'The partner'} has been emailed.` : 'The email could not be sent, but the partner will see it in their dashboard.'}`, result.emailed ? 'success' : 'error');
        loaded.delete('overview'); loaded.delete('activity');
        if (currentTab === 'disputes') loadDisputes(); else loaded.delete('disputes');
        await openDisputeDrawer(dispute.id);
      }, { busyLabel: 'Sending…', errorTarget: message });
    });
    respond.appendChild(form);
    body.appendChild(respond);
  } catch (error) {
    if (error.status === 401) return;
    $('disputeDrawerTitle').textContent = 'Could not open this dispute';
    body.replaceChildren();
    const failed = el('div', 'drawer-section'); const message = el('p', 'message', error.message); message.dataset.type = 'error';
    failed.append(message, makeButton('Try again', () => openDisputeDrawer(id)));
    body.appendChild(failed);
  }
}

/* ======================================================================
   Activity
   ====================================================================== */

const activityState = { query: '' };
const activityPager = createPager($('activityPager'), () => loadActivity(), { label: 'changes' });
let activityRequest = 0;

async function loadActivity() {
  const seq = ++activityRequest;
  const tbody = $('activityRows');
  if (!tbody.children.length) skeletonRows(tbody, 4, 6);
  const params = new URLSearchParams({ limit: String(activityPager.state.pageSize), offset: String(activityPager.offset) });
  if (activityState.query) params.set('q', activityState.query);
  try {
    const data = await api(`/api/manager/activity?${params}`);
    if (seq !== activityRequest) return;
    tbody.replaceChildren();
    $('activityEmpty').classList.toggle('hidden', data.activity.length > 0);
    activityPager.render(data.pagination.total);
    data.activity.forEach((row) => {
      const tr = el('tr');
      tr.append(cell(formatDate(row.created_at, true), relativeTime(row.created_at)), cell(row.actor === 'admin' ? 'Admin' : row.actor), cell(ACTION_LABELS[row.action] || row.action, row.target), el('td', 'secondary-line', row.detail || '—'));
      tbody.appendChild(tr);
    });
  } catch (error) {
    if (seq !== activityRequest) return;
    tbody.replaceChildren();
    if (error.status !== 401) toast(`Could not load activity: ${error.message}`, 'error');
    loaded.delete('activity');
  }
}
$('activitySearch').addEventListener('input', debounce((event) => { activityState.query = event.target.value.trim(); activityPager.reset(); loadActivity(); }, 300));

/* ======================================================================
   Boot
   ====================================================================== */

async function boot() {
  try {
    const me = await api('/api/manager/me');
    if (me.signedIn) {
      viewer = { role: me.role, email: me.email };
      showPanel(true);
      activateTab(tabFromHash(), { replace: true });
      if (currentTab !== 'overview') loadOverview();
    } else showPanel(false);
  } catch {
    showPanel(false);
  }
}

boot();
