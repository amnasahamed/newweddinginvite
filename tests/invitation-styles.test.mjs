import { NEW_INVITE_LAYOUT, savedLayout, heartScratch } from '../invitation-layout.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../invitation-styles.css', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../worker/index.js', import.meta.url), 'utf8');

test('invitations saved without a style keep the original classic look', () => {
  assert.match(worker, /layout: savedLayout\(input.layout\)/);
  assert.equal(savedLayout(undefined), 'classic');
  assert.equal(savedLayout('unknown'), 'classic');
  assert.match(js, /fallbackLayout = 'classic'/);
  assert.match(js, /applyInvitationConfig\(publishedInvitation\.config\);/);
  assert.match(js, /applyInvitationConfig\(correctingInvitation\.config\);/);
  assert.match(js, /if \(isStudioHost && !publishedInvitation\) setInviteLayout\(NEW_INVITE_LAYOUT\);/);
  assert.equal(NEW_INVITE_LAYOUT, 'cinematic');
});

test('classic and cinematic have rectangular date reveals, stationery uses hearts', () => {
  assert.doesNotMatch(css, /data-layout="classic"\]/);
  for (const style of ['classic','cinematic']) assert.equal(heartScratch(style), false);
  for (const style of ['cinematic-heart','golden-vellum-seal','royal','garden','floral','ivory','blush']) {
    assert.equal(savedLayout(style), style);
    assert.equal(heartScratch(style), true);
  }
});

test('artwork for every offered style ships with the site', async () => {
  const { existsSync } = await import('node:fs');
  for (const name of ['royal', 'garden', 'floral']) {
    assert.ok(existsSync(new URL(`../public/assets/styles/${name}.webp`, import.meta.url)), name);
    assert.ok(existsSync(new URL(`../public/assets/styles/${name}-thumb.webp`, import.meta.url)), `${name} thumb`);
    assert.equal(savedLayout(name), name);
  }
});
