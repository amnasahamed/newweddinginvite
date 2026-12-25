import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDesignEntry, buildDesignAdLink } from '../design-entry.js';
const resolve = options => resolveDesignEntry({ ids: ['1', '2', '3', 'custom-door'], ...options });
test('admin ad links use the public studio and round-trip design and campaign options', () => {
  const url = new URL(buildDesignAdLink(['custom-door'], { demo: 'romantic', campaign: 'Kerala & Gulf / September' }));
  assert.equal(url.origin, 'https://diy.invitestory.in');
  assert.equal(url.searchParams.get('utm_campaign'), 'Kerala & Gulf / September');
  assert.equal(url.searchParams.get('utm_source'), 'meta');
  assert.equal(url.searchParams.get('demo'), 'romantic');
  assert.equal(resolve({ search: url.search }).selectedId, 'custom-door');
});
test('admin montage links preserve selected order and do not generate empty links', () => {
  const url = new URL(buildDesignAdLink(['3', '2', '3']));
  assert.deepEqual(resolve({ search: url.search }).collection, ['3', '2']);
  assert.equal(buildDesignAdLink([]), '');
  assert.equal(new URL(buildDesignAdLink(['1'], { demo: 'unknown' })).searchParams.has('demo'), false);
});
test('individual ads open the matching catalogue design', () => {
  assert.equal(resolve({ search: '?design=2' }).selectedId, '2');
  assert.equal(resolve({ search: '?design=custom-door' }).selectedId, 'custom-door');
});
test('published invitations and existing drafts take precedence over all ad links', () => {
  assert.equal(resolve({ search: '?design=2', publishedId: '3', draftId: '1', rememberedId: '2' }).selectedId, '3');
  assert.equal(resolve({ search: '?design=2&designs=2,3', draftId: '1' }).selectedId, '1');
});
test('a chosen design survives refresh without being locked to the advertised design', () => {
  const entry = resolve({ search: '?design=2', rememberedId: '3' });
  assert.equal(entry.selectedId, '3');
  assert.equal(entry.advertisedId, '2');
});
test('montage collections are validated, deduplicated and preserve advertised order', () => {
  const entry = resolve({ search: '?designs=3,2,3,missing' });
  assert.deepEqual(entry.collection, ['3', '2']);
  assert.equal(entry.selectedId, '3');
});
test('invalid, deleted or arbitrary URL values safely fall back to available designs', () => {
  const entry = resolve({ search: '?design=https://bad.example&designs=missing', draftId: 'removed', rememberedId: 'removed', randomIndex: 1 });
  assert.equal(entry.selectedId, '2');
  assert.equal(entry.advertisedId, '');
  assert.deepEqual(entry.collection, []);
});
