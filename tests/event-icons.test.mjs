import test from 'node:test';
import assert from 'node:assert/strict';
import {eventIconKey,resolveEventIcon} from '../event-icons.js';

test('manual event art takes priority over the title until reset',()=>{
  assert.equal(resolveEventIcon({title:'Dinner', icon:'cake'}),'cake');
  assert.equal(resolveEventIcon({title:'Dinner', icon:''}),'dinner');
  assert.equal(resolveEventIcon({title:'Family photos'}),'photos');
  assert.equal(resolveEventIcon({title:'Welcome'}),'flower');
});

test('unknown event art falls back safely to the automatic selection',()=>{
  for(const icon of ['__proto__','constructor','<svg>',null, ['drinks']]){
    assert.equal(eventIconKey(icon),'');
    assert.equal(resolveEventIcon({title:'Ceremony',icon}),'ceremony');
  }
});
