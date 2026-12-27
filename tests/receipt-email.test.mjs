import test from 'node:test';
import assert from 'node:assert/strict';
import {receiptEmail} from '../worker/receipt-email.js';

const guest = 'https://zayd-layla.vowvel.com';
const config = {couple:{groom:'Zayd',bride:'Layla'},event:{venuePhoto:'private-image-bytes'}};
const payment = {amountPaise:100,currency:'INR',paymentId:'pay_sample',orderId:'order_sample',
  validityMonths:6,publishedAt:1798391029,includedUntil:1814115829,hasShareImage:true};

test('receipt contains the personalized share image and readable guest link independent of image loading', () => {
  const {html,text} = receiptEmail(guest,config,payment);
  assert.ok(html.includes('src="'+guest+'/og/zayd-layla.png"'));
  assert.ok(html.includes('alt="Zayd &amp; Layla"'));
  assert.ok(html.includes('>'+guest+'</a>'));
  for (const body of [html,text]) {
    for (const value of ['₹1.00',guest,'pay_sample','order_sample','27 December 2026','27 June 2027','6 months']) {
      assert.ok(body.includes(value),value);
    }
    assert.ok(!body.includes('private-image-bytes'));
  }
});

test('receipt falls back to escaped names, honours the purchased term and does not invent a publication date', () => {
  const {html,text} = receiptEmail(guest,{couple:{groom:'A <img src=x>',bride:'B & C'}},
    {currency:'USD',amountPaise:2399,validityMonths:12});
  assert.doesNotMatch(html,/<img|Invalid Date|undefined|Published/);
  assert.ok(html.includes('A &lt;img src=x&gt; &amp; B &amp; C'));
  assert.match(text,/12 months/);
  assert.match(html,/23\.99/);
  assert.throws(()=>receiptEmail('javascript:alert(1)',config,payment));
});
