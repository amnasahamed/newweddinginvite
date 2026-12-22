import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanWebAnalyticsEvent } from '../analytics-events.js';

test('pageviews retain web metrics without leaking recovery URLs or SDK person properties', () => {
  const record = { event: '$pageview', uuid: 'event-id', properties: {
    distinct_id: 'visitor-id', $session_id: 'session-id', $pageview_id: 'page-id',
    $current_url: 'https://studio.invitestory.in/?token=secret#recovery',
    $referrer: 'https://invitestory.in/?draft=secret#token',
    $pathname: '/', $browser: 'Chrome', $viewport_width: 1200,
    $raw_user_agent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile Safari/537.36',
    $prev_pageview_duration: 12, $prev_pageview_max_scroll_percentage: 0.8,
    $set: { $initial_current_url: 'https://studio.invitestory.in/?token=secret' },
    $set_once: { $initial_referrer: 'https://invitestory.in/?token=secret' },
    $session_entry_url: 'https://studio.invitestory.in/?token=secret',
    $title: 'Private invitation', token: 'phc_valid_project_token'
  } };
  const clean = cleanWebAnalyticsEvent(record);
  assert.equal(clean.properties.token, 'phc_valid_project_token');
  assert.equal(clean.properties.$current_url, 'https://studio.invitestory.in/');
  assert.equal(clean.properties.$referrer, 'https://invitestory.in/');
  assert.equal(clean.properties.$session_id, 'session-id');
  assert.equal(clean.properties.$pageview_id, 'page-id');
  assert.equal(clean.properties.$raw_user_agent, record.properties.$raw_user_agent);
  assert.equal(clean.properties.$prev_pageview_duration, 12);
  assert.equal(clean.properties.$prev_pageview_max_scroll_percentage, 0.8);
  assert.equal(clean.uuid, 'event-id');
  assert.ok(!JSON.stringify(clean).includes('secret'));
  assert.equal(clean.properties.$title, undefined);
  assert.ok(record.properties.$current_url.includes('secret'));
});

test('pageleaves pass through while other SDK events remain blocked', () => {
  assert.equal(cleanWebAnalyticsEvent({ event: '$pageleave', properties: { $session_id: 'session' } }).event, '$pageleave');
  assert.equal(cleanWebAnalyticsEvent({ event: '$autocapture' }), null);
  assert.equal(cleanWebAnalyticsEvent(null), null);
  assert.deepEqual(cleanWebAnalyticsEvent({ event: '$pageview', properties: {
    $current_url: 'invalid', $referrer: 'javascript:secret'
  } }).properties, {});
});
