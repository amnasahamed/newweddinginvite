import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { editions, replyUrl } from '../stationery.js';

test('every opening has a matching photograph, type treatment and unique ornament', () => {
  const folder = new URL('../public/assets/doors/', import.meta.url);
  const ids = readdirSync(folder).filter(name => name.endsWith('.mp4')).map(name => name.slice(0,-4));
  assert.deepEqual(new Set(Object.keys(editions)), new Set(ids));
  assert.equal(new Set(Object.values(editions).map(entry => entry[5])).size, ids.length);
  for (const id of ids) {
    const card = readFileSync(new URL('../papers/'+id+'.webp', folder));
    assert.equal(card.toString('ascii', 8,12), 'WEBP');
    const jpeg = readFileSync(new URL(id+'-inside.jpg', folder));
    assert.equal(jpeg.readUInt16BE(0), 0xffd8);
    const [paper,ink,accent,trim,font,,position,edge] = editions[id];
    for (const tone of [paper,ink,accent,trim]) assert.match(tone,/^[0-9a-f]{6}$/);
    assert.ok(['serif','script','roman'].includes(font));
    assert.ok(['plain','arch','point','wave'].includes(edge));
    assert.ok(position>=0 && position<=100);
  }
});

test('body and accent text remain legible on each paper', () => {
  function luminance(hex) {
    const linear = hex.match(/../g).map(part => parseInt(part,16)/255)
      .map(v => v <= 0.04045 ? v / 12.92 : ((v+0.055)/1.055)**2.4);
    return linear[0]*.2126 + linear[1]*.7152 + linear[2]*.0722;
  }
  for (const [id,[paper,ink,accent]] of Object.entries(editions)) {
    for (const text of [ink,accent]) {
      const a = luminance(text), b = luminance(paper);
      assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05) >= 4.5, id+' '+text);
    }
  }
});

test('every illustrated invitation includes its own wax-sealed response envelope', () => {
  const replies = Object.keys(editions).map(id => {
    const bytes = readFileSync(new URL('../public/assets/replies/'+id+'.webp', import.meta.url));
    assert.equal(bytes.toString('ascii',8,12), 'WEBP');
    return bytes.toString('base64');
  });
  assert.equal(new Set(replies).size, replies.length);
});

test('reply choices preserve the recipient and correctly encode both names', () => {
  for (const declined of [true, false]) {
    const url = new URL(replyUrl('1234567890', 'wedding', 'Zoë & Ali', declined));
    assert.equal(url.origin + url.pathname, 'https://wa.me/1234567890');
    assert.equal(url.searchParams.size, 1);
    assert.match(url.searchParams.get('text'), /Zoë & Ali/);
    assert.match(url.searchParams.get('text'), declined ? /can’t attend/ : /will be attending/);
  }
});

import { compositions, compose } from '../compositions.js';

test('each film has its own complete composition, including when switching films', () => {
  const card = {dataset:{}};
  assert.deepEqual(Object.keys(compositions), Object.keys(editions));
  const seen = new Set();
  for (const id of Object.keys(editions)) {
    compose(card, id);
    assert.equal(Object.keys(card.dataset).length, 5);
    assert.ok(Object.values(card.dataset).every(Boolean));
    seen.add(Object.values(card.dataset).join(' '));
  }
  assert.equal(seen.size, Object.keys(editions).length);
});

import { cues } from '../motion.js';
test('every opening has a focal point, a motion style and a gentle camera push', () => {
  assert.deepEqual(Object.keys(cues), Object.keys(editions));
  for (const [height, motif, push] of Object.values(cues)) {
    assert.ok(height > 0 && height < 100);
    assert.ok(['bouquet','ribbon','glow','arch','pendant'].includes(motif));
    assert.ok(push > 1 && push <= 1.1);
  }
});

import { scenes, seals } from '../garden.js';
test('each design uses its own footage for venue and photographed seals', () => {
  assert.deepEqual(Object.keys(scenes),Object.keys(editions));
  for (const [id,[n,y]] of Object.entries(scenes)) {
    assert.ok(y >= 0 && y <= 100);
    const frames = n === null ? [] : [n];
    if (seals.includes(Number(id))) frames.push(0);
    for (const index of frames) {
      const frame = readFileSync(new URL('../public/assets/film/'+id+'-'+index+'.webp',import.meta.url));
      assert.equal(frame.toString('ascii',8,12),'WEBP');
    }
  }
});

import { letteringStart } from '../motion.js';
test('all opening cues overlap the end of playback while leaving the initial reveal unobstructed', () => {
  for (const id of Object.keys(editions)) {
    for (const seconds of [4,6,8,10]) {
      const start = letteringStart(id,seconds);
      assert.ok(start >= seconds*.65 && start <= seconds-1);
    }
  }
});

test('reply styles round-trip and older or unknown choices default to handwritten', async () => {
  const { savedReplyStyle } = await import('../invitation-layout.js');
  for (const style of ['stamps', 'seal', 'arches', 'handwritten']) assert.equal(savedReplyStyle(style), style);
  for (const value of [undefined, null, '', 'other', ['seal']]) assert.equal(savedReplyStyle(value), 'handwritten');
});
