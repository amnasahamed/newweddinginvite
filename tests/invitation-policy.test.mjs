import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDeadline, editingDeadline, invitationQuote } from '../invitation-policy.js';
import { cleanAnalyticsEvent } from '../analytics-events.js';

test('calendar deadlines clamp month ends and keep the publication time', () => {
  for (const [start, months, end] of [
    ['2026-08-31T16:23:00Z',6,'2027-02-28T16:23:00Z'],
    ['2023-08-31T16:23:00Z',6,'2024-02-29T16:23:00Z'],
    ['2024-02-29T00:00:00Z',12,'2025-02-28T00:00:00Z']
  ]) assert.equal(calendarDeadline(Date.parse(start)/1000, months), Date.parse(end)/1000);
});

test('editing gives old purchases six months and preserves a paid twelve-month deadline', () => {
  const published_at = Date.parse('2026-10-04T00:00:00Z')/1000;
  assert.equal(editingDeadline({published_at,edit_until:published_at+432000}),calendarDeadline(published_at,6));
  assert.equal(editingDeadline({published_at,edit_until:calendarDeadline(published_at,12)}),calendarDeadline(published_at,12));
  assert.equal(invitationQuote(1400,'USD',12).amount,1899);
  assert.equal(invitationQuote(99900,'INR',12).amount,149800);
});

test('checkout instrumentation keeps only approved reasons, fields and purchased periods', () => {
  const event = cleanAnalyticsEvent('checkout_validation_error', {field:'email',reason:'invalid_email',validity_months:12,password:'private'});
  assert.deepEqual(event.properties,{journey_version:'tap_to_edit_v4',field:'email',reason:'invalid_email',validity_months:12});
  assert.ok(cleanAnalyticsEvent('payment_button_clicked'));
  assert.ok(cleanAnalyticsEvent('validity_option_selected'));
  assert.equal(cleanAnalyticsEvent('checkout_validation_error',{reason:'private email text',validity_months:99}).properties.reason,undefined);
});
