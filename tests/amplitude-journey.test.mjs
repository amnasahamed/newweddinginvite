import test from 'node:test';
import assert from 'node:assert/strict';

async function harness(run) {
  const keys = ['window','document','navigator','matchMedia','fetch'];
  const descriptors = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis,key)]));
  const originalNow = Date.now; let now = originalNow();
  Date.now = () => now;
  const store = new Map(), calls = [], listeners = [];
  const prefs = {globalPrivacyControl:false};
  const localStorage = {getItem:key=>store.get(key) ?? null, setItem:(key,value)=>store.set(key,value), removeItem:key=>store.delete(key)};
  const globals = {window:{location:{hostname:'localhost',search:''},localStorage,addEventListener:(event,handler)=>{if(event==='storage')listeners.push(handler);}},
    document:{body:{classList:{contains:()=>false}}},navigator:prefs,matchMedia:()=>({matches:true}),
    fetch:async (_url,options)=>{calls.push(JSON.parse(options.body));return new Response(null,{status:202});}};
  for(const [key,value] of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  let page=0;
  const load = async () => {const a=await import(`../amplitude-analytics.js?journey=${crypto.randomUUID()}-${page++}`);a.onAmplitudeStateChange(()=>{});a.configureAmplitudeAnalytics({available:true});return a;};
  try {await run({store,calls,prefs,listeners,load,advance:ms=>{now+=ms;},globals});}
  finally {Date.now=originalNow;for(const [key,value]of descriptors)value?Object.defineProperty(globalThis,key,value):delete globalThis[key];}
}

test('same-origin continuity lasts at most 30 minutes; QA stays sticky; expiry/GPC/withdrawal revoke', async () => harness(async h => {
  const first=await h.load();first.captureAmplitudeEvent('landing_viewed');assert.equal(h.calls.length,0);
  first.setAmplitudeConsent(true);assert.equal(h.calls.length,0);
  const key=first.AMPLITUDE_CONSENT_KEY, choice=JSON.parse(h.store.get(key));
  assert.deepEqual(Object.keys(choice).sort(),['expiresAt','id','qa','version']);
  first.captureAmplitudeEvent('create_clicked',{source:'header'});
  assert.equal(h.calls.length,1);assert.equal(h.calls[0].deviceId,choice.id);
  first.setAmplitudeConsent(true);assert.equal(JSON.parse(h.store.get(key)).expiresAt,choice.expiresAt,'reacceptance cannot extend this journey');
  const reloaded=await h.load();assert.equal(reloaded.getAmplitudeState().consent,true);assert.equal(h.calls.length,1);
  reloaded.captureAmplitudeEvent('landing_viewed');assert.equal(h.calls.at(-1).deviceId,choice.id);
  window.location.search='?amplitude_qa=qa_release_validation&email=PRIVATE';
  reloaded.captureAmplitudeEvent('design_gallery_viewed',{gallery_type:'all'});
  window.location.search='?amplitude_qa=PRIVATE';
  const next=await h.load();next.captureAmplitudeEvent('personalized_preview_opened');
  assert.equal(h.calls.at(-1).properties.test_marker,'qa_release_validation');assert.doesNotMatch(JSON.stringify(h.calls),/PRIVATE|email=/);
  const count=h.calls.length;next.setAmplitudeConsent(false);
  for(const handler of h.listeners)handler({key});
  first.captureAmplitudeEvent('builder_started');reloaded.captureAmplitudeEvent('builder_started');assert.equal(h.calls.length,count);assert.equal(h.store.size,0);
  const fresh=await h.load();assert.equal(fresh.getAmplitudeState().consent,false);fresh.setAmplitudeConsent(true);fresh.captureAmplitudeEvent('builder_started');
  assert.notEqual(h.calls.at(-1).deviceId,choice.id);assert.equal(h.calls.at(-1).properties.test_marker,undefined);
  h.advance(fresh.AMPLITUDE_JOURNEY_TTL_MS);const expiryCount=h.calls.length;fresh.captureAmplitudeEvent('builder_started');assert.equal(h.calls.length,expiryCount);assert.equal(h.store.size,0);
  fresh.setAmplitudeConsent(true);h.prefs.globalPrivacyControl=true;fresh.refreshAmplitudePrivacy();assert.equal(h.store.size,0);
  h.prefs.globalPrivacyControl=false;fresh.captureAmplitudeEvent('builder_started');assert.equal(h.calls.length,expiryCount);
}));

test('tampered storage is rejected and unavailable storage falls back to page-only consent', async () => harness(async h => {
  const a=await h.load();
  h.store.set(a.AMPLITUDE_CONSENT_KEY,JSON.stringify({version:2,id:'11111111-1111-4111-8111-111111111111',expiresAt:Date.now()+a.AMPLITUDE_JOURNEY_TTL_MS+1,qa:false}));
  const farFuture=await h.load();assert.equal(farFuture.getAmplitudeState().consent,false);
  h.store.set(a.AMPLITUDE_CONSENT_KEY,JSON.stringify({version:2,id:'11111111-1111-4111-8111-111111111111',expiresAt:Date.now()+1000,qa:false,email:'PRIVATE'}));
  const extraFields=await h.load();assert.equal(extraFields.getAmplitudeState().consent,false);
  window.localStorage={getItem(){throw Error('blocked')},setItem(){throw Error('blocked')},removeItem(){throw Error('blocked')}};
  const blocked=await h.load();blocked.setAmplitudeConsent(true);blocked.captureAmplitudeEvent('builder_started');assert.equal(h.calls.length,1);
  const reload=await h.load();assert.equal(reload.getAmplitudeState().consent,false);
}));

test('stale expiry cannot remove a newer tab journey; late acceptance and DNT revoke correctly', async () => harness(async h => {
  const timers=[]; window.setTimeout=callback=>{timers.push(callback);return timers.length;}; window.clearTimeout=()=>{};
  const old=await h.load();old.setAmplitudeConsent(true);
  const key=old.AMPLITUDE_CONSENT_KEY, firstId=JSON.parse(h.store.get(key)).id, staleTimer=timers.at(-1);
  h.advance(old.AMPLITUDE_JOURNEY_TTL_MS);
  const newer=await h.load();newer.setAmplitudeConsent(true);
  const newId=JSON.parse(h.store.get(key)).id;assert.notEqual(firstId,newId);
  staleTimer();assert.equal(JSON.parse(h.store.get(key)).id,newId);assert.equal(newer.getAmplitudeState().consent,true);
  h.advance(newer.AMPLITUDE_JOURNEY_TTL_MS);newer.setAmplitudeConsent(true);
  assert.notEqual(JSON.parse(h.store.get(key)).id,newId,'late explicit acceptance starts a fresh bounded journey');
  h.prefs.doNotTrack='1';newer.refreshAmplitudePrivacy();assert.equal(h.store.size,0);
  h.prefs.doNotTrack=null;newer.captureAmplitudeEvent('builder_started');assert.equal(h.calls.length,0);
}));
