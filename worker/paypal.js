export function paypalConfigured(env) {
  return Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET && env.PAYPAL_WEBHOOK_ID);
}
function base(env) {
  return env.PAYPAL_ENVIRONMENT === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
}
export async function paypalApi(env, path, { method = 'GET', body, requestId } = {}) {
  const auth = await fetch(`${base(env)}/v1/oauth2/token`, {
    method: 'POST', headers: { Authorization: `Basic ${btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials', signal: AbortSignal.timeout(15000)
  });
  if (!auth.ok) throw new Error('PayPal authentication is unavailable.');
  const { access_token } = await auth.json();
  if (!access_token) throw new Error('PayPal authentication is unavailable.');
  const response = await fetch(`${base(env)}${path}`, {
    method, headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(requestId ? { 'PayPal-Request-Id': requestId } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`PayPal request failed (${response.status}). Please retry or contact support.`);
  return response.json();
}
export function completedCapture(order, draft) {
  const units = order.purchase_units || [];
  if (order.id !== draft.paypal_order_id || order.status !== 'COMPLETED' || units.length !== 1) return null;
  const unit = units[0];
  if (unit.custom_id !== draft.id || unit.amount?.currency_code !== draft.currency || unit.amount?.value !== (draft.amount_paise / 100).toFixed(2)) return null;
  const captures = unit.payments?.captures || [];
  if (captures.length !== 1) return null;
  const capture = captures[0];
  return capture.status === 'COMPLETED' && capture.amount?.currency_code === draft.currency
    && capture.amount?.value === (draft.amount_paise / 100).toFixed(2) && capture.id ? capture : null;
}
export async function getPayPalOrder(env, id) {
  return paypalApi(env, `/v2/checkout/orders/${encodeURIComponent(id)}`);
}
export async function capturePayPalOrder(env, draft) {
  let order = await getPayPalOrder(env, draft.paypal_order_id);
  if (order.status === 'APPROVED') {
    order = await paypalApi(env, `/v2/checkout/orders/${encodeURIComponent(draft.paypal_order_id)}/capture`, {
      method: 'POST', body: {}, requestId: `capture-${draft.id}`
    });
  }
  return order;
}
export async function verifyPayPalWebhook(request, env, event) {
  const headers = ['paypal-auth-algo', 'paypal-cert-url', 'paypal-transmission-id', 'paypal-transmission-sig', 'paypal-transmission-time'];
  if (headers.some(name => !request.headers.get(name))) return false;
  const result = await paypalApi(env, '/v1/notifications/verify-webhook-signature', { method: 'POST', body: {
    auth_algo: request.headers.get(headers[0]), cert_url: request.headers.get(headers[1]),
    transmission_id: request.headers.get(headers[2]), transmission_sig: request.headers.get(headers[3]),
    transmission_time: request.headers.get(headers[4]), webhook_id: env.PAYPAL_WEBHOOK_ID, webhook_event: event
  } });
  return result.verification_status === 'SUCCESS';
}
