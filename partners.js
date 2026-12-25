import { mountGoogleSignIn, postGoogleCredential } from './google-signin.js';
let reportingCurrency = 'INR';
const $ = (id) => document.getElementById(id);
const api = async (path, options = {}) => { const response = await fetch(path === '/api/partners/dashboard' ? `${path}?currency=${reportingCurrency}` : path, { headers: { Accept: 'application/json', ...options.headers }, ...options }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Request failed.'); return data; };
let otpMode = 'register'; let otpEmail = '';
const money = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: reportingCurrency, maximumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const date = (timestamp) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(Number(timestamp) * 1000));
function message(text, type = '') { $('authMessage').textContent = text; $('authMessage').dataset.type = type; }
function showAuthPanel(panel) { ['registerPanel', 'loginPanel', 'otpPanel'].forEach((id) => $(id).classList.toggle('hidden', id !== panel)); }
function chooseMode(mode) { otpMode = mode; $('registerTab').classList.toggle('active', mode === 'register'); $('loginTab').classList.toggle('active', mode === 'login'); showAuthPanel(mode === 'register' ? 'registerPanel' : 'loginPanel'); message(''); }
$('registerTab').addEventListener('click', () => chooseMode('register')); $('loginTab').addEventListener('click', () => {
  chooseMode('login');
  if (matchMedia('(max-width:820px)').matches) $('partnerAccess').scrollIntoView({ block: 'start' });
});
$('registerForm').addEventListener('submit', async (event) => { event.preventDefault(); const button = $('registerBtn'); button.disabled = true; message('Sending your verification code…'); otpEmail = $('partnerEmail').value.trim().toLowerCase(); otpMode = 'register'; try { const result = await api('/api/partners/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('partnerName').value, email: otpEmail, acceptedTerms: $('partnerTerms').checked }) }); $('otpHelp').textContent = `Enter the code sent to ${result.email}. It expires in 10 minutes.`; showAuthPanel('otpPanel'); message('Code sent.', 'success'); $('partnerOtp').focus(); } catch (error) { message(error.message, 'error'); } finally { button.disabled = false; } });
$('loginForm').addEventListener('submit', async (event) => { event.preventDefault(); const button = $('loginBtn'); button.disabled = true; message('Sending your sign-in code…'); otpEmail = $('loginEmail').value.trim().toLowerCase(); otpMode = 'login'; try { await api('/api/partners/auth/request-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: otpEmail }) }); $('otpHelp').textContent = `Enter the code sent to ${otpEmail}. It expires in 10 minutes.`; showAuthPanel('otpPanel'); message('Code sent.', 'success'); $('partnerOtp').focus(); } catch (error) { message(error.message, 'error'); } finally { button.disabled = false; } });
$('otpForm').addEventListener('submit', async (event) => { event.preventDefault(); const button = $('otpBtn'); button.disabled = true; message('Verifying…'); try { const path = otpMode === 'register' ? '/api/partners/register/verify' : '/api/partners/auth/verify-code'; await api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: otpEmail, code: $('partnerOtp').value }) }); $('partnerOtp').value = ''; await loadDashboard(); } catch (error) { message(error.message, 'error'); } finally { button.disabled = false; } });
$('otpBack').addEventListener('click', () => chooseMode(otpMode));
function addSaleRow(row) { const tr = document.createElement('tr'); [date(row.publishedAt), row.reference || 'Recorded', money(row.amountPaise), money(row.commissionPaise), ['approved', 'processed'].includes(row.refundStatus) ? `Refund ${row.refundStatus}` : 'Successful'].forEach((value) => { const td = document.createElement('td'); td.textContent = value; tr.appendChild(td); }); $('salesRows').appendChild(tr); }
function addPayoutRow(row) { const tr = document.createElement('tr'); [row.period, money(row.amount_paise), String(row.status || 'unpaid').replace(/^./, (letter) => letter.toUpperCase()), row.reference || '—', row.paid_at ? date(row.paid_at) : '—'].forEach((value) => { const td = document.createElement('td'); td.textContent = value; tr.appendChild(td); }); $('payoutRows').appendChild(tr); }
async function loadDashboard() { try { const data = await api('/api/partners/dashboard'); $('authView').classList.add('hidden'); $('dashboardView').classList.remove('hidden'); $('welcomeName').textContent = `${data.partner.influencer_name}'s earnings`; $('partnerMeta').textContent = `${data.partner.influencer_email}${data.partner.instagram_id ? ` · @${data.partner.instagram_id}` : ''}`; $('metricSales').textContent = data.stats.sales.toLocaleString('en-IN'); $('metricRevenue').textContent = money(data.stats.revenuePaise); $('metricCommission').textContent = money(data.stats.netCommissionPaise); $('metricOutstanding').textContent = money(data.stats.outstandingPaise); applyCodeState(data.partner); $('profileInstagram').value = data.partner.instagram_id ? `@${data.partner.instagram_id}` : ''; $('profileUpi').value = data.partner.upi_id || ''; $('refundCount').textContent = `${data.stats.refunds} refunds`; $('statementCount').textContent = `${data.reports.length} statements`; $('salesRows').replaceChildren(); data.sales.forEach(addSaleRow); $('salesEmpty').classList.toggle('hidden', data.sales.length > 0); $('salesTableWrap').classList.toggle('hidden', data.sales.length === 0); $('payoutRows').replaceChildren(); data.payouts.forEach(addPayoutRow); $('payoutEmpty').classList.toggle('hidden', data.payouts.length > 0); $('payoutTableWrap').classList.toggle('hidden', data.payouts.length === 0); renderIssues(data.disputes || []); } catch { $('dashboardView').classList.add('hidden'); $('authView').classList.remove('hidden'); } }
$('copyReferralBtn').addEventListener('click', async () => { const button = $('copyReferralBtn'); try { await navigator.clipboard.writeText($('referralLink').value); } catch { $('referralLink').select(); document.execCommand('copy'); } button.textContent = 'Copied'; setTimeout(() => { button.textContent = 'Copy link'; }, 1400); });
$('shareWhatsappReferralBtn')?.addEventListener('click', () => { const code = $('couponCode').textContent || ''; const refLink = $('referralLink').value || ''; const text = `Create your cinematic wedding invitation with Vowvel! Use my coupon code *${code}* to get an exclusive discount:\n${refLink}`; window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`, '_blank'); });
$('profileForm').addEventListener('submit', async (event) => { event.preventDefault(); const status = $('profileMessage'); status.textContent = 'Saving…'; try { await api('/api/partners/profile', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instagramId: $('profileInstagram').value, upiId: $('profileUpi').value }) }); status.textContent = 'Payout details saved.'; status.dataset.type = 'success'; } catch (error) { status.textContent = error.message; status.dataset.type = 'error'; } });
$('logoutBtn').addEventListener('click', async () => { await api('/api/partners/auth/logout', { method: 'POST' }).catch(() => {}); location.reload(); });
loadDashboard();

$('partnerReportCurrency').addEventListener('change', async event => { reportingCurrency = event.target.value; await loadDashboard(); });

// ---------- Sign in with Google: one step, new partners are created straight away ----------
async function handlePartnerGoogle(credential) {
  message('Signing you in with Google…');
  try {
    // The register panel shows the partner terms next to the Google button.
    await postGoogleCredential('/api/partners/auth/google', credential, { acceptedTerms: true });
    message('');
    await loadDashboard();
  } catch (error) {
    message(error.message, 'error');
  }
}
mountGoogleSignIn($('registerGoogleBtn'), handlePartnerGoogle, { text: 'signup_with', width: 320 });
mountGoogleSignIn($('loginGoogleBtn'), handlePartnerGoogle, { text: 'signin_with', width: 320 });

// ---------- Pick your coupon code (dashboard, once) ----------
function applyCodeState(partner) {
  const chosen = partner.code_chosen !== false;
  $('codePicker').classList.toggle('hidden', chosen);
  $('suggestedCode').textContent = partner.code;
  $('couponCode').textContent = chosen ? partner.code : '—';
  $('couponTerms').textContent = chosen
    ? `${partner.discount_bps / 100}% customer discount · ${partner.commission_bps / 100}% commission on amount paid`
    : 'Pick your coupon code above to get your share link.';
  $('referralLink').value = chosen ? `${location.origin}/?ref=${encodeURIComponent(partner.code)}` : '';
  document.querySelector('.referral').classList.toggle('hidden', !chosen);
  if (!partner.upi_id && !$('profileMessage').dataset.type) {
    $('profileMessage').textContent = 'Add your UPI ID so we can pay your commission.';
  }
}

let codeCheckTimer = 0; let codeCheckSeq = 0;
function setCodeStatus(text, state = '') { $('partnerCodeStatus').textContent = text; $('partnerCodeStatus').dataset.state = state; }
$('partnerCode').addEventListener('input', () => {
  const input = $('partnerCode');
  const cleaned = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  if (cleaned !== input.value) input.value = cleaned;
  clearTimeout(codeCheckTimer);
  const seq = ++codeCheckSeq;
  if (!cleaned) return setCodeStatus('');
  if (cleaned.length < 4) return setCodeStatus('Use at least 4 letters or numbers.', 'bad');
  setCodeStatus('Checking…');
  codeCheckTimer = setTimeout(async () => {
    try {
      const result = await fetch(`/api/partners/code-available?code=${encodeURIComponent(cleaned)}`, { headers: { Accept: 'application/json' } }).then((r) => r.json());
      if (seq !== codeCheckSeq) return;
      if (result.available) setCodeStatus(`${cleaned} is available.`, 'ok');
      else setCodeStatus(result.error || `${cleaned} is already taken. Try another code.`, 'bad');
    } catch { if (seq === codeCheckSeq) setCodeStatus('Could not check right now. We’ll confirm when you save.'); }
  }, 350);
});

async function saveCouponCode(couponCode, button) {
  button.disabled = true;
  setCodeStatus('Saving…');
  try {
    const result = await api('/api/partners/coupon-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ couponCode }) });
    setCodeStatus(`${result.couponCode} is now your coupon code.`, 'ok');
    await loadDashboard();
  } catch (error) {
    setCodeStatus(error.message, 'bad');
  } finally {
    button.disabled = false;
  }
}
$('codeForm').addEventListener('submit', (event) => { event.preventDefault(); saveCouponCode($('partnerCode').value, $('codeSaveBtn')); });
$('keepCodeBtn').addEventListener('click', () => saveCouponCode($('suggestedCode').textContent, $('keepCodeBtn')));

// ---------- Problems with a sale or payout ("disputes") ----------
const ISSUE_STATUS = { open: 'Waiting for the team', in_review: 'Being looked at', resolved: 'Resolved', rejected: 'Closed' };
const ISSUE_CATEGORY = { missing_sale: 'Missing sale', commission: 'Commission amount', payout: 'Payout', refund: 'Refund reversal', account: 'Account or code', other: 'Something else' };
const openIssues = new Set();
const dateTime = (timestamp) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(Number(timestamp) * 1000));
const node = (tag, className = '', text = '') => { const item = document.createElement(tag); if (className) item.className = className; if (text) item.textContent = text; return item; };

function renderIssues(issues) {
  const list = $('issueList'); list.replaceChildren();
  issues.forEach((issue) => {
    const details = node('details', 'issue'); details.open = openIssues.has(issue.id);
    details.addEventListener('toggle', () => { if (details.open) openIssues.add(issue.id); else openIssues.delete(issue.id); });
    const summary = node('summary'); const text = node('div');
    text.append(node('div', 'issue-title', issue.subject), node('div', 'issue-sub', `${issue.ref} · ${ISSUE_CATEGORY[issue.category] || 'Issue'} · opened ${date(issue.created_at)}`));
    const status = node('span', 'issue-status', ISSUE_STATUS[issue.status] || issue.status); status.dataset.status = issue.status;
    summary.append(text, status);
    const body = node('div', 'issue-body');
    if (['resolved', 'rejected'].includes(issue.status) && issue.resolution) body.appendChild(node('div', 'issue-outcome', `Outcome: ${issue.resolution}`));
    issue.messages.forEach((message) => {
      const bubble = node('div', `issue-msg ${message.author}`);
      bubble.append(node('small', '', `${message.author === 'partner' ? 'You' : 'Vowvel partner team'} · ${dateTime(message.createdAt)}`), document.createTextNode(message.body));
      body.appendChild(bubble);
    });
    const reply = node('form', 'issue-reply');
    const box = node('textarea'); box.maxLength = 2000; box.required = true; box.placeholder = ['resolved', 'rejected'].includes(issue.status) ? 'Not sorted? Reply to reopen this.' : 'Add more details or reply'; box.setAttribute('aria-label', `Reply to ${issue.subject}`);
    const send = node('button', 'secondary', 'Send reply'); send.type = 'submit';
    const note = node('p', 'message'); note.setAttribute('role', 'status');
    reply.append(box, send, note);
    reply.addEventListener('submit', async (event) => {
      event.preventDefault();
      send.disabled = true; note.dataset.type = ''; note.textContent = 'Sending…';
      try {
        const result = await api(`/api/partners/disputes/${encodeURIComponent(issue.id)}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: box.value }) });
        openIssues.add(issue.id);
        await loadDashboard();
        $('issueListStatus').dataset.type = 'success';
        $('issueListStatus').textContent = result.reopened ? 'Reply sent and the issue is reopened.' : 'Reply sent.';
      } catch (error) {
        note.dataset.type = 'error'; note.textContent = error.message; send.disabled = false;
      }
    });
    body.appendChild(reply);
    details.append(summary, body);
    list.appendChild(details);
  });
}

function toggleIssueForm(show) {
  $('issueForm').classList.toggle('hidden', !show);
  $('newIssueBtn').classList.toggle('hidden', show);
  if (show) { $('issueMessageStatus').textContent = ''; $('issueCategory').focus(); }
}
$('newIssueBtn').addEventListener('click', () => toggleIssueForm(true));
$('issueCancelBtn').addEventListener('click', () => { $('issueForm').reset(); toggleIssueForm(false); });
$('issueForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('issueSubmitBtn'); const status = $('issueMessageStatus');
  button.disabled = true; status.dataset.type = ''; status.textContent = 'Sending…';
  try {
    const result = await api('/api/partners/disputes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category: $('issueCategory').value, subject: $('issueSubject').value, period: $('issuePeriod').value, reference: $('issueReference').value, message: $('issueMessage').value }) });
    $('issueForm').reset(); toggleIssueForm(false);
    openIssues.add(result.id);
    await loadDashboard();
    $('issueListStatus').dataset.type = 'success';
    $('issueListStatus').textContent = `Sent. Your reference is ${result.ref}. We’ll email you when the team replies.`;
  } catch (error) {
    status.dataset.type = 'error'; status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
