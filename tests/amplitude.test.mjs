import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAmplitudeEvent, AMPLITUDE_EVENTS } from '../amplitude-events.js';
import { amplitudeAvailable } from '../worker/amplitude.js';
import worker from '../worker/index.js';

const id = '11111111-1111-4111-8111-111111111111';
const insertId = '22222222-2222-4222-8222-222222222222';
const privateFields = {
  delivery_email: 'LEAK@example.com', account_email: 'LEAK@example.com', invitation_slug: 'LEAK',
  invitation_details: { couple: { groom: 'LEAK', bride: 'LEAK' }, event: { rsvpPhone: 'LEAK', venueName: 'LEAK', locationAddress: 'LEAK' } },
  autofill_text: 'LEAK', music: 'LEAK', uploadToken: 'LEAK', upload: 'LEAK', error: 'LEAK',
  url: 'https://example.com/?token=LEAK#LEAK', referrer: 'LEAK', utm_source: 'LEAK',
  transaction_id: 'LEAK', value: 999, revenue: 999, user_id: 'LEAK', ip: 'LEAK', user_agent: 'LEAK'
};
const validProps = { selected_design: '1', selection_source: 'editor', step: 'design', phase: 'new_checkout', stage: 'prepare', reason: 'invalid_email', field: 'email', viewport: 'mobile', source: 'header', gallery_type: 'all', state: 'opened' };
test('every event strips customer, guest, contact, free-text, query, token, music, upload and revenue fields', () => {
  for (const event of Object.keys(AMPLITUDE_EVENTS)) {
    const result = cleanAmplitudeEvent(event, { ...validProps, stage: event === 'builder_save_failed' ? 'local' : validProps.stage, field: event === 'field_validation_error' ? 'venue' : validProps.field, ...privateFields });
    assert.ok(result);
    assert.doesNotMatch(JSON.stringify(result), /LEAK/);
    for (const key of Object.keys(privateFields)) assert.equal(Object.hasOwn(result.properties, key), false);
  }
  for (const event of ['purchase', 'purchase_verified', 'invitation_published', 'music_upload_failed', 'door_selected', '$identify', '$pageview', 'toString', ['checkout_opened']]) assert.equal(cleanAmplitudeEvent(event, validProps), null);
  for (const key of ['selected_design', 'selection_source']) assert.equal(cleanAmplitudeEvent('design_changed', { ...validProps, [key]: 'LEAK' }), null);
  assert.equal(cleanAmplitudeEvent('builder_step_viewed', { step: 'LEAK' }), null);
  assert.equal(cleanAmplitudeEvent('payment_button_clicked'), null);
  assert.equal(cleanAmplitudeEvent('checkout_validation_error', {field:'email', reason:'LEAK'}), null);
  assert.equal(cleanAmplitudeEvent('checkout_validation_error', {reason:'offline'}).properties.reason, 'offline');
  assert.deepEqual(cleanAmplitudeEvent('names_completed', {groom:'LEAK',bride:'LEAK',names:['LEAK'],...privateFields}), {
    event:'names_completed',properties:{schema_version:'diy_amplitude_v2',measurement:'client_reported'}
  });
});
function fixture(overrides = {}) {
  let count = 0;
  const env = { STUDIO_HOST: 'diy.invitestory.in', PUBLIC_ROOT_DOMAIN: 'invitestory.in', AMPLITUDE_ENABLED: 'true', AMPLITUDE_PRIVACY_READY: 'true', AMPLITUDE_REGION: 'US', AMPLITUDE_API_KEY: 'mock-ingestion-key',
    DB: { prepare() { return { bind(...values) { assert.equal(values[0], id); return this; }, async first() { return {request_count: ++count}; } }; } }, ...overrides };
  const send = (body = { event: 'checkout_error', properties: {...validProps, ...privateFields}, deviceId: id, insertId, consent: true }, options = {}) => {
    const { host = 'diy.invitestory.in', method = 'POST', headers = {} } = options;
    const request = new Request(`https://${host}/api/analytics/amplitude`, { method, headers: {'content-type':'application/json',origin:`https://${host}`, ...headers}, ...(method === 'GET' ? {} : {body: JSON.stringify(body)}) });
    Object.defineProperty(request, 'cf', {value: {country: 'GB'}});
    return worker.fetch(request, env, {});
  };
  return {env, send};
}
test('QA marker accepts only a fixed nonpersonal value and survives Worker sanitation', async () => {
  assert.equal(cleanAmplitudeEvent('checkout_opened', {test_marker: 'LEAK'}).properties.test_marker, undefined);
  assert.equal(cleanAmplitudeEvent('checkout_opened', {test_marker: 'qa_release_validation'}).properties.test_marker, 'qa_release_validation');
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const event = JSON.parse(options.body).events[0];
    assert.equal(event.event_properties.test_marker, 'qa_release_validation');
    return new Response('{}');
  };
  try { assert.equal((await fixture().send({event:'checkout_opened', properties:{test_marker:'qa_release_validation'}, deviceId:id, insertId, consent:true})).status,202); }
  finally { globalThis.fetch=original; }
});
test('configuration is fail-closed; settings expose only availability, never Amplitude key', async () => {
  for (const override of [{AMPLITUDE_ENABLED:undefined}, {AMPLITUDE_ENABLED:true}, {AMPLITUDE_PRIVACY_READY:undefined}, {AMPLITUDE_REGION:''}, {AMPLITUDE_REGION:'https://evil.example'}, {AMPLITUDE_API_KEY:''}]) {
    const f = fixture(override); assert.equal(amplitudeAvailable(f.env), false); assert.equal((await f.send()).status,204);
  }
  const f=fixture();assert.equal(amplitudeAvailable(f.env),true);
  const request=new Request('https://diy.invitestory.in/api/settings');Object.defineProperty(request,'cf',{value:{country:'IN'}});
  const response=await worker.fetch(request,f.env,{});
  const body=await response.json();assert.deepEqual(body.amplitude,{available:true,collectionMode:'automatic',purchaseAvailable:false});assert.doesNotMatch(JSON.stringify(body),/mock-ingestion-key/);
});
test('Worker rebuilds payload, selects exact region, forwards no headers or client metadata', async () => {
  const original=globalThis.fetch;const calls=[];
  globalThis.fetch=async(url,options)=>{calls.push({url,options});return new Response('{}',{status:200})};
  try {
    for (const [region,url] of [['US','https://api2.amplitude.com/2/httpapi'],['EU','https://api.eu.amplitude.com/2/httpapi']]) {
      const f=fixture({AMPLITUDE_REGION:region});assert.equal((await f.send(undefined,{headers:{cookie:'LEAK',authorization:'LEAK','user-agent':'LEAK','cf-connecting-ip':'LEAK',referer:'https://example.com/?token=LEAK'}})).status,202);
      const call=calls.at(-1);assert.equal(call.url,url);assert.deepEqual(call.options.headers,{'content-type':'application/json'});assert.equal(call.options.redirect,'manual');
      assert.doesNotMatch(call.options.body,/LEAK/);const payload=JSON.parse(call.options.body);const event=payload.events[0];
      assert.deepEqual(Object.keys(event).sort(),['device_id','event_properties','event_type','insert_id','time']);assert.equal(event.device_id,id);assert.equal(event.insert_id,insertId);assert.equal(event.event_properties.measurement,'client_reported');
    }
  } finally {globalThis.fetch=original;}
});
test('Worker host/origin/method, privacy signals, size, invalid IDs, unsupported events and rate limit block forwarding', async () => {
  const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;return new Response('{}')};
  try {
    const f=fixture();
    for(const [options,status] of [[{host:'guest.invitestory.in'},404],[{headers:{origin:'https://evil.example'}},403],[{method:'GET'},405],[{headers:{dnt:'1'}},204],[{headers:{'sec-gpc':'1'}},204]])assert.equal((await f.send(undefined,options)).status,status);
    for(const body of [{event:'checkout_opened',deviceId:[id],insertId},{event:'checkout_opened',deviceId:id,insertId:[insertId]},{event:'purchase',deviceId:id,insertId},{event:'checkout_opened',deviceId:'LEAK',insertId},{event:'checkout_opened',deviceId:id,insertId:'LEAK'},{event:'checkout_opened',deviceId:id,insertId,properties:{upload:'X'.repeat(5000)}}])assert.equal((await f.send({...body,consent:true})).status,400);
    for (const consent of [undefined, false, 'true', 1]) assert.equal((await f.send({event:'checkout_opened',deviceId:id,insertId,consent})).status,204);
    assert.equal(calls,0);
    for(let i=0;i<300;i++)assert.equal((await f.send()).status,202);
    assert.equal((await f.send()).status,429);assert.equal(calls,300);
  } finally {globalThis.fetch=original;}
});
test('provider failures are bounded generic responses with no payload/key/error echo', async () => {
  const original=globalThis.fetch, originalWarn=console.warn, logs=[];
  console.warn=(...args)=>logs.push(args);
  try {
    globalThis.fetch=async()=>new Response('LEAK',{status:200});assert.equal((await fixture().send()).status,202);assert.deepEqual(logs,[]);
    for(const [status,expected] of [[429,429],[400,502],[403,502],[500,502],[503,502],[201,502]]){
      globalThis.fetch=async()=>new Response('LEAK',{status});const r=await fixture().send();assert.equal(r.status,expected);assert.equal(await r.text(),'');
      assert.deepEqual(logs.at(-1),[JSON.stringify({event:'amplitude_delivery_failed',category:'upstream_http',upstream_status:status})]);
    }
    globalThis.fetch=async()=>{throw Error('LEAK mock-ingestion-key '+id)};assert.equal((await fixture().send()).status,502);
    assert.deepEqual(logs.at(-1),[JSON.stringify({event:'amplitude_delivery_failed',category:'transport_exception'})]);
    assert.doesNotMatch(JSON.stringify(logs),/LEAK|mock-ingestion-key|11111111|22222222/);
  } finally {globalThis.fetch=original;console.warn=originalWarn;}
});

test('browser no-op, privacy signals, independent IDs, repeat navigation/retry, and fail-safe behavior', async () => {
  const names=['window','document','navigator','matchMedia','fetch'];const saved=new Map(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  const calls=[];const prefs={doNotTrack:null,globalPrivacyControl:false};
  const mock={window:{location:{hostname:'localhost',search:'?amplitude_qa=qa_release_validation'}},document:{body:{classList:{contains:()=>false}}},navigator:prefs,matchMedia:()=>({matches:true}),fetch:async(url,options)=>{calls.push({url,options,body:JSON.parse(options.body)});return new Response(null,{status:202});}};
  for(const [key,value] of Object.entries(mock))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  try {
    const a=await import('../amplitude-analytics.js?browser-test');
    a.captureAmplitudeEvent('checkout_opened');a.configureAmplitudeAnalytics({available:'true'});a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,0);
    a.configureAmplitudeAnalytics({available:true});
    a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,0);
    prefs.globalPrivacyControl=true;a.setAmplitudeConsent(true);a.captureAmplitudeEvent('checkout_opened');prefs.globalPrivacyControl=false;prefs.doNotTrack='1';a.setAmplitudeConsent(true);a.captureAmplitudeEvent('checkout_opened');prefs.doNotTrack=null;assert.equal(calls.length,0);
    a.setAmplitudeConsent(true);assert.equal(calls.length,0, 'acceptance sends no event or backfill');
    for(const step of ['details','details','design','design','extras','details'])a.captureAmplitudeEvent('builder_step_viewed',{step,...privateFields});
    assert.deepEqual(calls.map(x=>x.body.properties.step),['details','design','extras','details']);
    a.captureAmplitudeEvent('payment_button_clicked',{phase:'new_checkout'});a.captureAmplitudeEvent('payment_button_clicked',{phase:'verification_retry'});
    assert.equal(new Set(calls.map(x=>x.body.insertId)).size,calls.length);assert.equal(new Set(calls.map(x=>x.body.deviceId)).size,1);
    for(const c of calls){assert.equal(c.body.consent,true);assert.equal(c.body.properties.test_marker,'qa_release_validation');assert.equal(c.options.credentials,'omit');assert.equal(c.options.referrerPolicy,'no-referrer');assert.doesNotMatch(c.options.body,/LEAK/);}
    const before=calls.length;a.captureAmplitudeEvent('purchase',{value:999});window.__INVITESTORY_INVITATION__={};a.captureAmplitudeEvent('checkout_opened');delete window.__INVITESTORY_INVITATION__;window.location.hostname='guest.invitestory.in';a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,before);
    window.location.hostname='localhost';a.configureAmplitudeAnalytics();a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,before);
    a.configureAmplitudeAnalytics({available:true});a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,before);a.setAmplitudeConsent(true);a.captureAmplitudeEvent('checkout_opened');assert.notEqual(calls.at(-1).body.deviceId,calls[0].body.deviceId);
    const grantedId=calls.at(-1).body.deviceId;const grantCount=calls.length;
    a.setAmplitudeConsent(false);a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,grantCount);
    a.setAmplitudeConsent(true);assert.equal(calls.length,grantCount);a.captureAmplitudeEvent('checkout_opened');assert.notEqual(calls.at(-1).body.deviceId,grantedId);
    prefs.globalPrivacyControl=true;a.refreshAmplitudePrivacy();assert.equal(a.getAmplitudeState().consent,false);
    prefs.globalPrivacyControl=false;a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,grantCount+1);
    a.setAmplitudeConsent(true);window.doNotTrack='1';a.captureAmplitudeEvent('checkout_opened');assert.equal(a.getAmplitudeState().consent,false);
    delete window.doNotTrack;a.captureAmplitudeEvent('checkout_opened');assert.equal(calls.length,grantCount+1);a.setAmplitudeConsent(true);
    for (const search of ['', '?amplitude_qa=LEAK']) { window.location.search=search; a.captureAmplitudeEvent('checkout_opened', {test_marker:'qa_release_validation'}); assert.equal(calls.at(-1).body.properties.test_marker,'qa_release_validation'); }
    globalThis.fetch=()=>{throw Error('offline')};assert.doesNotThrow(()=>a.captureAmplitudeEvent('checkout_opened'));
    globalThis.fetch=()=>Promise.reject(Error('offline'));a.captureAmplitudeEvent('checkout_opened');await new Promise(r=>setTimeout(r,0));
  }finally{for(const [k,v]of saved)v?Object.defineProperty(globalThis,k,v):delete globalThis[k];}
});

test('withdrawal aborts pending browser requests and never buffers rejected events', async () => {
  const names=['window','document','navigator','matchMedia','fetch'];const saved=new Map(names.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  let requests=0,signal;
  const mock={window:{location:{hostname:'localhost',search:'?amplitude_qa=qa_release_validation'}},document:{body:{classList:{contains:()=>false}}},navigator:{},matchMedia:()=>({matches:false}),fetch:(_url,options)=>{requests++;signal=options.signal;return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));}};
  for(const [key,value] of Object.entries(mock))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  try {
    const a=await import('../amplitude-analytics.js?withdraw-test');a.configureAmplitudeAnalytics({available:true});
    a.captureAmplitudeEvent('checkout_opened');a.setAmplitudeConsent(false);a.captureAmplitudeEvent('checkout_closed');assert.equal(requests,0);
    a.setAmplitudeConsent(true);assert.equal(requests,0);a.captureAmplitudeEvent('checkout_opened');assert.equal(requests,1);assert.equal(signal.aborted,false);
    a.setAmplitudeConsent(false);assert.equal(signal.aborted,true);a.captureAmplitudeEvent('checkout_closed');assert.equal(requests,1);
    await new Promise(r=>setTimeout(r,0));
  }finally{for(const [k,v]of saved)v?Object.defineProperty(globalThis,k,v):delete globalThis[k];}
});
