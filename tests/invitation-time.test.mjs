import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInvitationTime } from '../invitation-time.js';

test('legacy noon and afternoon labels are repaired without changing the clock time', () => {
  assert.equal(normalizeInvitationTime('AT 12 IN THE EVENING'), 'AT 12 IN THE AFTERNOON');
  assert.equal(normalizeInvitationTime('AT 4:30 IN THE EVENING'), 'AT 4:30 IN THE AFTERNOON');
});
test('evening, midnight, existing afternoon and custom wording are preserved', () => {
  for (const value of ['AT 5 IN THE EVENING', 'AT 12 IN THE MORNING', 'AT 12 IN THE AFTERNOON', 'Reception at 3 PM', undefined]) {
    assert.equal(normalizeInvitationTime(value), value);
  }
});
