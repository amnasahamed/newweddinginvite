import test from 'node:test';
import assert from 'node:assert/strict';
import { shareLayout, linesFor, nameLayout } from '../client-share.js';

test('share layouts preserve envelope seals and frame velvet covers', () => {
  for (const id of ['10', 11, 12, 17]) assert.equal(shareLayout(id), 'envelope');
  for (const id of [9, '16', 18]) assert.equal(shareLayout(id), 'framed');
  for (const id of [7, 15, 'custom']) assert.equal(shareLayout(id), 'portrait');
});

test('share copy balances longer names without discarding words', () => {
  const measure = text => text.length;
  assert.deepEqual(linesFor('  Amélie  ', measure, 10), ['Amélie']);
  assert.deepEqual(linesFor('Mary Ann Elizabeth', measure, 10), ['Mary Ann', 'Elizabeth']);
  assert.deepEqual(linesFor('Christopher', measure, 8), ['Christopher']);
  assert.deepEqual(linesFor(undefined, measure, 10), ['']);
});

test('a 60-character name retains the entire hyphenated surname', () => {
  const name = 'Alexander Sebastian Christopher James Montgomery-Worthington';
  assert.equal(name.length, 60);
  const lines = linesFor(name, text => text.length, 35);
  assert.deepEqual(lines, ['Alexander Sebastian Christopher', 'James Montgomery-Worthington']);
});

test('mixed lengths share a size and equal clear space on both sides of the divider', () => {
  const measure = text => ({ width: text.length * 48, actualBoundingBoxAscent: 70,
    actualBoundingBoxDescent: /[yg]/.test(text) ? 22 : 2 });
  const names = [['Aryan'], ['Ananya', 'Krishnamurthy Nair']];
  for (const rows of [names, [...names].reverse()]) {
    for (const framed of [true, false]) {
      const { size, divider, baselines } = nameLayout(rows, measure, 586, framed, 36);
      const above = divider - 18 - (baselines[0].at(-1) + measure(rows[0].at(-1)).actualBoundingBoxDescent * size / 100);
      const below = baselines[1][0] - measure(rows[1][0]).actualBoundingBoxAscent * size / 100 - divider - 18;
      assert.ok(Math.abs(above - below) < .001);
      assert.ok(above >= 13.99);
      assert.ok(size * measure('Krishnamurthy Nair').width / 100 <= 586.01);
    }
  }
});
