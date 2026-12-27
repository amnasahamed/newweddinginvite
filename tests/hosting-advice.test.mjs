import test from 'node:test';
import assert from 'node:assert/strict';
import { hostingAdvice } from '../invitation-policy.js';

const start = Date.UTC(2026, 11, 27, 10) / 1000;
test('no suggestion for missing, invalid, or already covered dates', () => {
  for (const date of ['', '2027-02-30', '2027-06-27', '2026-01-01']) {
    assert.equal(hostingAdvice(date, 6, start), null);
  }
});
test('recommend only when the extension covers the event', () => {
  for (const date of ['2027-06-28', '2027-10-18', '2027-12-27']) {
    assert.equal(hostingAdvice(date, 6, start).state, 'recommend');
    assert.equal(hostingAdvice(date, 12, start).state, 'covered');
  }
  for (const months of [6, 12]) assert.equal(hostingAdvice('2027-12-28', months, start).state, 'beyond');
});
test('month-end extension uses leap day', () => {
  const august = Date.UTC(2027, 7, 31, 10) / 1000;
  assert.equal(hostingAdvice('2028-02-29', 6, august), null);
  assert.equal(hostingAdvice('2028-03-01', 6, august).deadline.getUTCDate(), 29);
});
