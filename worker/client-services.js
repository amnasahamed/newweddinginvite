export function guestUrl(env, slug) {
  return env.PUBLIC_ROOT_DOMAIN === 'localhost' && env.CHECKOUT_MODE === 'test'
    ? 'http://127.0.0.1:8787/?invite=' + encodeURIComponent(slug)
    : 'https://' + slug + '.' + env.PUBLIC_ROOT_DOMAIN;
}

// Only a deliberate release can enable live orders. Local Wrangler uses test keys only.
export function accountReady(env) {
  return Boolean(env.AUTH_PEPPER && env.EMAIL && env.EMAIL_FROM);
}

export function checkoutReady(env) {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) return false;
  if (env.PROJECT_MODE !== 'publishing' && !env.CHECKOUT_MODE) return true;
  if (!accountReady(env) || !env.RAZORPAY_WEBHOOK_SECRET) return false;
  return env.PROJECT_MODE === 'publishing'
    ? env.CHECKOUT_MODE === 'live' && env.RAZORPAY_KEY_ID.startsWith('rzp_live_')
    : env.CHECKOUT_MODE === 'test' && env.RAZORPAY_KEY_ID.startsWith('rzp_test_');
}

export function matchesCapture(draft, payment) {
  return Boolean(payment?.id && payment.status === 'captured' &&
    payment.order_id === draft.razorpay_order_id && payment.currency === draft.currency &&
    payment.amount === draft.amount_paise && payment.amount > 0 && !payment.amount_refunded);
}

export async function confirmCapture(env, draft, paymentId) {
  const response = await fetch('https://api.razorpay.com/v1/payments/' + encodeURIComponent(paymentId), {
    headers: {Authorization: 'Basic ' + btoa(env.RAZORPAY_KEY_ID + ':' + env.RAZORPAY_KEY_SECRET)},
    redirect: 'manual', signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Payment lookup unavailable');
  const payment = await response.json();
  return payment.id === paymentId && matchesCapture(draft, payment);
}

// A short lease protects against concurrent webhook, browser and scheduled deliveries.
// The payment ID is the only customer reference stored in the queue.
export async function deliverReceipt(env, paymentId, send) {
  if (!env.EMAIL || !env.EMAIL_FROM) return;
  const claim = await env.DB.prepare(`UPDATE client_receipts SET attempts = attempts + 1,
    next_attempt = unixepoch() + 600 WHERE payment_id = ? AND sent_at IS NULL
    AND attempts < 8 AND next_attempt <= unixepoch() RETURNING attempts`).bind(paymentId).first();
  if (!claim) return;
  const row = await env.DB.prepare(`SELECT * FROM invitations WHERE payment_id = ? AND lifecycle_status = 'active'`).bind(paymentId).first();
  if (!row) return;
  try {
    await send(env, row.email, guestUrl(env, row.slug), JSON.parse(row.config_json), {
      paymentId, orderId: row.paypal_order_id || row.razorpay_order_id, amountPaise: row.amount_paise,
      publishedAt: row.published_at, hasShareImage: Boolean(row.og_image_key),
      currency: row.currency, validityMonths: row.validity_months, includedUntil: row.edit_until
    });
    await env.DB.prepare('UPDATE client_receipts SET sent_at = unixepoch() WHERE payment_id = ?').bind(paymentId).run();
  } catch {
    console.error(JSON.stringify({event:'client_receipt_failed',attempt:claim.attempts}));
  }
}

export async function retryReceipts(env, send) {
  if (!env.EMAIL || !env.EMAIL_FROM) return;
  const {results} = await env.DB.prepare(`SELECT payment_id FROM client_receipts WHERE sent_at IS NULL
    AND attempts < 8 AND next_attempt <= unixepoch() ORDER BY next_attempt LIMIT 10`).all();
  for (const row of results) await deliverReceipt(env, row.payment_id, send);
}
