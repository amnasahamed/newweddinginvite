import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesDesign } from '../look-editor.js';

const cover = Object.freeze({ id: 7, title: 'Emerald Arch', description: 'A floral entrance' });
const favorites = new Set(['7']);

test('cover search combines words across title, description and default category', () => {
  assert.ok(matchesDesign(cover, 'door', '  FLORAL  emerald door ', favorites));
  assert.equal(matchesDesign(cover, 'all', 'emerald gold', favorites), false);
  assert.equal(matchesDesign(cover, 'curtain', '', favorites), false);
});

test('favorites filter combines a saved numeric ID with the search query', () => {
  assert.ok(matchesDesign(cover, 'saved', 'arch', favorites));
  assert.equal(matchesDesign(cover, 'saved', 'rose', favorites), false);
  assert.equal(matchesDesign(cover, 'saved', '', new Set()), false);
  assert.ok(matchesDesign({id: 5, category: 'special'}, 'special', 'Style 5', favorites));
});
