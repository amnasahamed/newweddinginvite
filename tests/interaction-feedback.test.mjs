import test from 'node:test';
import assert from 'node:assert/strict';
import { copyInvitationLink, revealSelection, updateTotal } from '../interaction-feedback.js';

function stub(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, name, original);
    else delete globalThis[name];
  });
}

test('failed copy exposes and selects the actual link, without claiming success', async t => {
  stub(t, 'navigator', { clipboard: { writeText: async () => { throw Error('denied'); } } });
  const field = { hidden: true, focus() { this.focused = true; }, select() { this.selected = true; } };
  const status = {};
  const url = 'https://example.org/preview';
  assert.equal(await copyInvitationLink(url, field, status), false);
  assert.equal(field.hidden, false);
  assert.equal(field.value, url);
  assert.ok(field.focused && field.selected);
  assert.match(status.textContent, /manually/);
});

test('copy only confirms after clipboard success', async t => {
  const status = {};
  let written;
  stub(t, 'navigator', { clipboard: { writeText: async value => { written = value; } } });
  const success = copyInvitationLink('https://example.org', {}, status);
  assert.equal(status.textContent, undefined);
  assert.equal(await success, true);
  assert.equal(written, 'https://example.org');
  assert.match(status.textContent, /copied/);
});

test('total changes immediately, skips repeats and respects reduced motion', t => {
  let reduced = false;
  stub(t, 'matchMedia', () => ({ matches: reduced }));
  const amounts = [];
  const price = { textContent: '₹1,999', getClientRects: () => [{}], animate() { amounts.push(this.textContent); } };
  updateTotal(price, '₹2,498');
  updateTotal(price, '₹2,498');
  reduced = true;
  updateTotal(price, '₹1,999');
  assert.equal(price.textContent, '₹1,999');
  assert.deepEqual(amounts, ['₹2,498']);
});

test('Look only moves the horizontal strip when the active card is clipped', t => {
  stub(t, 'matchMedia', () => ({ matches: true }));
  const calls = [];
  let left = 60;
  const rail = {
    clientWidth: 300, scrollWidth: 1200, scrollLeft: 50,
    getBoundingClientRect: () => ({ left: 20, right: 320, width: 300 }),
    querySelector: () => ({ getBoundingClientRect: () => ({ left, right: left + 100, width: 100 }) }),
    scrollTo: options => calls.push(options)
  };
  revealSelection(rail);
  assert.equal(calls.length, 0);
  left = 500;
  revealSelection(rail);
  assert.deepEqual(calls, [{ left: 430, behavior: 'instant' }]);
});
