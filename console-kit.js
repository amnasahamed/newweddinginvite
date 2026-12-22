/* Shared UI helpers for the admin and partner-manager consoles: api, toasts, confirm dialog, busy buttons, pager, CSV. */

export const $ = (id) => document.getElementById(id);

/* ======================================================================
   Feedback primitives: api, toasts, confirm dialog, busy buttons, pager
   ====================================================================== */

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/**
 * Makes a JSON fetch helper. A 401 while signed in (outside the sign-in endpoints) ends the session in the page.
 */
export function createApi({ authPaths = [], isSignedIn = () => false, onExpired = () => {}, expiredMessage = 'Your session ended. Sign in again to continue.' } = {}) {
  return async function api(path, options = {}) {
    let response;
    try {
      response = await fetch(path, { ...options, headers: { Accept: 'application/json', ...options.headers } });
    } catch {
      throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
    }
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && isSignedIn() && !authPaths.includes(path.split('?')[0])) {
      onExpired();
      throw new ApiError(expiredMessage, 401);
    }
    if (!response.ok) throw new ApiError(data.error || `Request failed (${response.status}).`, response.status);
    return data;
  };
}

export const jsonBody = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function toast(message, type = 'success', { timeout = type === 'error' ? 7000 : 3800 } = {}) {
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const dot = document.createElement('i');
  const text = document.createElement('span'); text.textContent = message;
  const close = document.createElement('button'); close.type = 'button'; close.setAttribute('aria-label', 'Dismiss'); close.textContent = '✕';
  item.append(dot, text, close);
  const remove = () => { item.classList.add('leaving'); setTimeout(() => item.remove(), 200); };
  close.addEventListener('click', remove);
  $('toasts').appendChild(item);
  while ($('toasts').children.length > 4) $('toasts').firstElementChild.remove();
  setTimeout(remove, timeout);
}

export function setMessage(el, text, type = '') {
  if (!el) return;
  el.textContent = text;
  el.dataset.type = type;
}

/** Runs an async action with the button showing a spinner; reports errors as a toast. */
export async function withBusy(button, action, { busyLabel, errorTarget } = {}) {
  if (button?.getAttribute('aria-busy') === 'true') return undefined;
  const label = button?.textContent;
  if (button) { button.setAttribute('aria-busy', 'true'); button.disabled = true; if (busyLabel) button.textContent = busyLabel; }
  try {
    return await action();
  } catch (error) {
    if (error.status !== 401) {
      if (errorTarget) setMessage(errorTarget, error.message, 'error');
      toast(error.message, 'error');
    }
    return undefined;
  } finally {
    if (button) { button.removeAttribute('aria-busy'); button.disabled = false; if (busyLabel) button.textContent = label; }
  }
}

/** Wires the #confirmDialog markup once; returns confirm({ title, body, ... }) => Promise<boolean>. */
export function createConfirmDialog() {
  const dialog = $('confirmDialog');
  let resolver = null;
  const finish = (value) => { const resolve = resolver; resolver = null; if (dialog.open) dialog.close(); resolve?.(value); };
  $('confirmCancelBtn').addEventListener('click', () => finish(false));
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); finish(false); });
  $('confirmForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const expected = $('confirmInput').dataset.expected;
    if (expected && $('confirmInput').value.trim() !== expected) {
      $('confirmInput').setCustomValidity(`Type ${expected} exactly.`); $('confirmInput').reportValidity(); return;
    }
    finish(true);
  });
  $('confirmInput').addEventListener('input', () => {
    $('confirmInput').setCustomValidity('');
    const expected = $('confirmInput').dataset.expected;
    if (expected) $('confirmOkBtn').disabled = $('confirmInput').value.trim() !== expected;
  });
  return ({ title, body, confirmLabel = 'Confirm', danger = false, requireText = '' }) => new Promise((resolve) => {
    if (resolver) finish(false);
    resolver = resolve;
    $('confirmTitle').textContent = title;
    $('confirmBody').textContent = body;
    $('confirmOkBtn').textContent = confirmLabel;
    $('confirmOkBtn').className = danger ? 'btn-danger' : 'btn-primary';
    $('confirmInputWrap').classList.toggle('hidden', !requireText);
    $('confirmInput').value = '';
    $('confirmInput').dataset.expected = requireText;
    $('confirmInputLabel').textContent = requireText ? `Type ${requireText} to confirm` : '';
    $('confirmOkBtn').disabled = Boolean(requireText);
    dialog.showModal();
    (requireText ? $('confirmInput') : $('confirmCancelBtn')).focus();
  });
}

export async function copyText(value) {
  try { await navigator.clipboard.writeText(value); return true; } catch {
    const field = document.createElement('textarea'); field.value = value; field.setAttribute('readonly', ''); field.style.position = 'fixed'; field.style.opacity = '0';
    document.body.appendChild(field); field.select();
    const ok = document.execCommand('copy'); field.remove(); return ok;
  }
}

export async function copyWithFeedback(button, value, success = 'Copied to clipboard.') {
  const ok = await copyText(value);
  if (!ok) return toast('Could not copy. Select the text and copy it manually.', 'error');
  toast(success);
  if (button) {
    const label = button.textContent;
    button.textContent = 'Copied ✓';
    setTimeout(() => { if (button.isConnected) button.textContent = label; }, 1500);
  }
}

/**
 * A pager: "Showing 1–25 of 312", page size, and numbered pages with gaps.
 * onChange({ page, pageSize }) is called when the user changes page or size.
 */
export function createPager(container, onChange, { sizes = [10, 25, 50, 100], label = 'items' } = {}) {
  const state = { page: 1, pageSize: sizes.includes(25) ? 25 : sizes[0], total: 0 };
  const go = (page) => { state.page = page; onChange({ ...state }); };
  function render(total) {
    state.total = total;
    const pages = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > pages) state.page = pages;
    container.replaceChildren();
    if (!total) return;
    const start = (state.page - 1) * state.pageSize + 1;
    const end = Math.min(total, state.page * state.pageSize);
    const summary = document.createElement('span'); summary.className = 'pager-summary num';
    summary.textContent = `Showing ${start.toLocaleString('en-IN')}–${end.toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')} ${label}`;
    const controls = document.createElement('div'); controls.className = 'pager-controls';
    const nav = (text, page, aria, disabled) => {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = text; button.setAttribute('aria-label', aria);
      button.disabled = disabled; button.addEventListener('click', () => go(page)); return button;
    };
    controls.appendChild(nav('←', state.page - 1, 'Previous page', state.page <= 1));
    const shown = new Set([1, pages, state.page - 1, state.page, state.page + 1].filter((p) => p >= 1 && p <= pages));
    let last = 0;
    [...shown].sort((a, b) => a - b).forEach((page) => {
      if (page - last > 1) { const gap = document.createElement('span'); gap.className = 'gap'; gap.textContent = '…'; controls.appendChild(gap); }
      const button = nav(String(page), page, `Page ${page}`, false);
      if (page === state.page) { button.classList.add('active'); button.setAttribute('aria-current', 'page'); }
      controls.appendChild(button); last = page;
    });
    controls.appendChild(nav('→', state.page + 1, 'Next page', state.page >= pages));
    const size = document.createElement('div'); size.className = 'pager-size';
    const select = document.createElement('select'); select.setAttribute('aria-label', 'Rows per page');
    sizes.forEach((value) => { const option = document.createElement('option'); option.value = value; option.textContent = `${value} / page`; select.appendChild(option); });
    select.value = String(state.pageSize);
    select.addEventListener('change', () => { state.pageSize = Number(select.value); go(1); });
    size.appendChild(select);
    container.append(summary, controls, size);
  }
  return {
    state,
    render,
    reset() { state.page = 1; },
    get offset() { return (state.page - 1) * state.pageSize; },
    slice(rows) { render(rows.length); const from = (state.page - 1) * state.pageSize; return rows.slice(from, from + state.pageSize); }
  };
}

export function skeletonRows(tbody, columns, rows = 6) {
  tbody.replaceChildren();
  for (let i = 0; i < rows; i += 1) {
    const tr = document.createElement('tr'); tr.className = 'skeleton-row';
    for (let c = 0; c < columns; c += 1) { const td = document.createElement('td'); td.innerHTML = '<span class="skeleton"></span><span class="skeleton"></span>'; tr.appendChild(td); }
    tbody.appendChild(tr);
  }
}

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

export function makeButton(label, handler, className = 'btn-sm') {
  const button = el('button', className, label); button.type = 'button';
  button.addEventListener('click', (event) => { event.stopPropagation(); handler(event, button); });
  return button;
}

export function pill(text, tone = '') { return el('span', `pill${tone ? ` ${tone}` : ''}`, text); }

export function relativeTime(timestamp) {
  if (!timestamp) return '';
  const seconds = Math.round(Date.now() / 1000 - timestamp);
  const units = [[31536000, 'year'], [2592000, 'month'], [86400, 'day'], [3600, 'hour'], [60, 'minute']];
  for (const [size, unit] of units) if (Math.abs(seconds) >= size) return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.round(seconds / size), unit);
  return 'just now';
}

export const formatCount = (value) => Number(value || 0).toLocaleString('en-IN');

export function safeCsvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function downloadCsv(filename, headings, rows) {
  const csv = [headings, ...rows].map((row) => row.map(safeCsvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

