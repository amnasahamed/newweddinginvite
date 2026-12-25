import test from 'node:test';
import assert from 'node:assert/strict';
import { setupExitGuard, setupScrubber } from '../studio-tools.js';

test('the exit guard only cancels navigation while armed', () => {
  const target = new EventTarget();
  const guard = setupExitGuard(target);
  const exit = () => target.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  assert.equal(exit(), true);
  guard.arm();
  guard.arm();
  assert.equal(exit(), false);
  guard.clear();
  assert.equal(exit(), true);
});

test('audio seeking follows metadata and becomes unavailable on source change or failure', t => {
  const audio = new EventTarget();
  const seek = Object.assign(new EventTarget(), {
    parentElement: {}, previousElementSibling: {}, nextElementSibling: {},
    setAttribute(name, value) { this[name] = value; }
  });
  globalThis.document = { getElementById: id => id === 'musicSeek' && seek };
  t.after(() => { delete globalThis.document; });
  setupScrubber(audio);
  audio.duration = Infinity;
  audio.dispatchEvent(new Event('durationchange'));
  assert.equal(seek.disabled, true);
  audio.duration = 125.5;
  audio.currentTime = 0;
  audio.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(seek.disabled, false);
  seek.valueAsNumber = 74.2;
  seek.dispatchEvent(new Event('input'));
  assert.equal(audio.currentTime, 74.2);
  assert.equal(seek['aria-valuetext'], '1:14 of 2:05');
  audio.error = new Error();
  audio.dispatchEvent(new Event('error'));
  assert.equal(seek.parentElement.hidden, true);
  audio.duration = NaN;
  audio.error = null;
  audio.dispatchEvent(new Event('emptied'));
  assert.equal(seek.disabled, true);
});
