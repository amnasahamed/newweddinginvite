# Vowvel client checkout

Production uses www.vowvel.com, the newweddinginvite Worker, vowvel-invitations D1 and the private vowvel-invitations-media bucket. Cloudflare builds main. Apply migrations through 0028 before enabling payments. The prior managed publishing workflow is separate.

## Accounts and delivery

Enable Email Sending on vowvel.com. The EMAIL binding allows invitations@vowvel.com. Store a random 32-byte AUTH_PEPPER as a Worker secret, separate from local development. Keep it stable. Email codes expire after ten minutes and are single-use. Clients sign in with the delivery email to find their published invitations.

Publication and the receipt queue entry commit together. The Worker sends the link and receipt immediately, then retries failed requests hourly up to eight attempts. A sent timestamp indicates provider acceptance. Check Cloudflare Email Sending for bounces. Inspect unresolved jobs in D1 with:

~~~sql
SELECT payment_id, attempts, next_attempt FROM client_receipts
WHERE sent_at IS NULL ORDER BY next_attempt;
~~~

## Test before release

1. Use only Razorpay test credentials in the ignored .dev.vars.local. Set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET and a separate AUTH_PEPPER. Run npm run local. Local email is simulated and the local database is isolated. Never use live keys here.
2. Verify the email code, save a sample invitation, choose a unique address and complete a Razorpay test payment. Check the dashboard capture, order ID, amount and currency against the D1 draft. Verify one invitation, one receipt and the account listing. Exercise cancellation, retries, failed payments and the signed webhook with isolated test data. Test mode must never publish to production.
3. Configure the live Razorpay webhook for https://www.vowvel.com/api/webhooks/razorpay with payment.captured and order.paid. Use a unique webhook secret. Configure automatic capture. Store live RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET as encrypted production Worker secrets only.
4. Only after the test is verified, change production CHECKOUT_MODE from disabled to live in wrangler.jsonc and deploy. Verify /api/settings and customer sign-in. To suspend new sales, return the mode to disabled while retaining the keys for outstanding payments.
