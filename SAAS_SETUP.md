# InviteStory SaaS setup

The app is now a deployable Cloudflare Worker SaaS. The browser handles editing and live preview; the Worker owns subdomain availability, Razorpay orders and verification, D1 records, private R2 music, and email delivery.

## What you need

- A domain using Cloudflare DNS (for example, `invitestory.in`)
- Razorpay test and live API keys
- A Cloudflare API token and account ID for GitHub Actions
- Cloudflare Email Sending enabled for the domain

## 1. Install and create Cloudflare resources

```bash
npm install
npx wrangler login
npx wrangler d1 create invitestory
npx wrangler r2 bucket create invitestory-media
```

Copy the D1 `database_id` into `wrangler.jsonc`. Then replace `yourdomain.com` in `PUBLIC_ROOT_DOMAIN` and `EMAIL_FROM` with your real domain and sender.

## 2. Add secrets

Never place Razorpay secrets in source control.

```bash
npx wrangler secret put RAZORPAY_KEY_ID
npx wrangler secret put RAZORPAY_KEY_SECRET
npx wrangler secret put RAZORPAY_WEBHOOK_SECRET
npx wrangler secret put AUTH_PEPPER
```

The admin panel is available at `https://<STUDIO_HOST>/admin` only; invitation hosts return 404 for admin pages and APIs. Set `ADMIN_EMAIL`; administrators must enter that email before requesting a one-time code and submit the same email with the code. The endpoint sends only to the matching server-configured address and never returns it to the browser. Set `STUDIO_HOST` to your local hostname when testing admin routes locally. The shared `EMAIL` binding also serves customer OTPs and receipts, so restrict its sender with `allowed_sender_addresses`, not its recipients. `AUTH_PEPPER` protects stored OTP hashes and must be a long, random secret.

For local Worker development, copy `.dev.vars.example` to `.dev.vars` and use Razorpay test keys plus a local `AUTH_PEPPER` and `ADMIN_EMAIL`.

## 3. Create the database and deploy

```bash
npm run db:remote
npm run cf:deploy
```

For local end-to-end testing:

```bash
npm run db:local
npm run cf:dev
```

The normal `npm run dev` command previews the editor UI only. Checkout requires `npm run cf:dev` because payment secrets must stay on the Worker.

## 4. Route subdomains

Create a proxied wildcard DNS record for `*.yourdomain.com`, then add a Worker route for `*.yourdomain.com/*`. Reserve `www`, `app`, `api`, `admin`, `mail`, `media`, `static`, and `support`; the backend already rejects those as customer names.

Host the editor on the apex domain or a reserved hostname such as `app.yourdomain.com`. A paid invitation like `zayd-and-layla.yourdomain.com` is resolved from D1 by the same Worker.

## 5. Enable email

In Cloudflare, open **Compute → Email Service → Email Sending**, onboard the domain, and verify the sender used by `EMAIL_FROM`. The Worker uses an `EMAIL` send binding and sends the published link after verified payment.

## 6. Configure Razorpay

Use test keys first. Razorpay Checkout is opened only after the Worker creates an order. The Worker verifies `order_id|payment_id` with HMAC-SHA256 before publishing. Enable automatic capture in Razorpay.

Add a Razorpay webhook pointing to `https://yourdomain.com/api/webhooks/razorpay`, subscribe it to `payment.captured` and `order.paid`, and use the same secret you stored as `RAZORPAY_WEBHOOK_SECRET`. This publishes a paid order even if the customer closes the browser before the checkout callback finishes. Switch to live keys only after a complete test purchase.

## 7. Connect GitHub deployment

Push this folder to GitHub and add these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

The included workflow builds, migrates D1, and deploys on each push to `main`.

## Before selling

- Replace the price in `INVITATION_PRICE_PAISE` if ₹999 is not your offer.
- Add your company name, support address, privacy policy, refund policy, and terms.
- Complete a Razorpay test payment and verify the email, copied link, music playback, mobile layout, and guest experience.
- Confirm you have rights to the door videos and other creative assets.


## September 2026 conversion update

Current purchase terms provide 6 calendar months of unlimited editing and guaranteed hosting. The optional ₹499 / US$4.99 extension adds six months to both. Guest links continue after the included period; further hosting is not guaranteed. Existing purchases receive at least six months of editing from their original publication date. Customers sign in with the delivery email, choose their paid invitation in Details, and press **Update live invitation**. The link stays fixed. Existing invitations retain their previous hosting arrangement; their correction window is measured from their original publication date.

Before deploying this update, apply `migrations/0009_corrections_and_hosting.sql` to D1, then deploy the Worker and built assets together. The migration also records the supplied proprietor name, AMNAS AHAMED KT, while preserving other business settings. The correspondence address and grievance officer still need confirmation from the proprietor and entry in Admin → Business settings.

Customer OTPs and receipts require the sending domain to be onboarded to Cloudflare Email Sending, with production sending enabled. The previous binding allowed only the administrator recipient; it now restricts the sender instead. Verify delivery to a real customer-controlled mailbox before launching corrections. No live email delivery has been tested by the local automated tests.

The ten included audio files are stored in `public/music/`. Their source links, artist and licence are recorded in `music-catalog.js` and `public/music/CREDITS.txt`. Invitations automatically display the selected track's CC BY 4.0 credit. Uploaded music remains limited to the first 30 seconds.

Run `npm test` for the security and correction/hosting integration checks, and `npm run build` for the production build. Automated checks use an in-memory SQLite database; they do not charge a payment or send email.

## Admin privacy and 99% coupons update

Apply `migrations/0017_coupon_discount_99.sql` before deploying the updated Worker and assets. It rebuilds the coupon table to permit 0–99% discounts, preserving all existing columns and recreating its indexes. Commission remains capped at 50%. Run the normal `npm run db:remote` then `npm run cf:deploy` release steps; the GitHub deployment workflow already uses this order.

Publication emails include a thank-you message, an Open invitation button, and the full selectable invitation URL in both HTML and plain text. Sending still happens after verified payment and successful publication through the existing EMAIL binding. Local tests verify the send call and content, not delivery to a real inbox.

## PayPal international checkout

India remains ₹999 through Razorpay. Outside India defaults to US$14 through PayPal, using Cloudflare's country metadata. The checkout region selector lets visitors correct detection; prices and coupon amounts are calculated on the server. Missing country data defaults to India. Settings responses are private and uncached. The Vite-only preview can show both prices but cannot take payments.

Apply migration `0018_paypal.sql` (after `0017`) before deploying. It adds separate PayPal order/provider fields and currency-specific payout records, preserving existing purchases and INR payouts. The historical `*_paise` column names now mean currency minor units: paise for INR, cents for USD. No conversion is performed. Admin revenue shows both totals; coupon and partner reporting use a currency selector. USD commission settlements must be recorded in USD equivalents, with the actual transfer reference.

Live activation requires the rotated PayPal secret. The previously shared secret has not been saved or used. Configure `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, and `PAYPAL_WEBHOOK_ID` as Worker secrets. `PAYPAL_ENVIRONMENT=live` is configured in wrangler.jsonc. PayPal stays unavailable until all three secrets exist. Never put the secret in browser code or source control.

In the **same Live PayPal app**, register `https://diy.invitestory.in/api/webhooks/paypal` for `CHECKOUT.ORDER.APPROVED` and `PAYMENT.CAPTURE.COMPLETED`; save that webhook's ID as `PAYPAL_WEBHOOK_ID`. Complete PayPal business-account verification and international receipt setup. For sandbox tests, use separate Sandbox credentials/webhook ID and `PAYPAL_ENVIRONMENT=sandbox`. A local Worker can use `PAYPAL_RETURN_ORIGIN=http://localhost:8787`; receiving PayPal webhooks requires an HTTPS test deployment. The local return override is ignored in live mode.

Checkout prepares and uploads the invitation before redirecting to PayPal. Server-to-server capture verifies the stored order ID, draft binding, USD currency, exact amount and COMPLETED capture status. Browser return parameters are not payment proof. The stored draft token authorizes browser verification; it stays in the originating tab's sessionStorage. Customers can retry verification without paying again. Signed webhooks and scheduled reconciliation recover payments when the browser is closed. Unresolved PayPal orders are retained instead of deleting potentially paid invitations; support should review long-pending orders.

Test coverage uses mocked PayPal responses and real local SQLite migrations; no live charge or live PayPal credential has been used. Before launch, verify an end-to-end Sandbox checkout and receipt, cancellation, browser closure/webhook recovery, and the production webhook delivery status after activation. Existing Razorpay checkout and paid invitation correction/hosting behavior remain covered by regression tests.

## October 2026 validity update

Apply `migrations/0019_validity_options.sql` to D1 before deploying the Worker and built assets together. Orders store a server-owned 6- or 12-month term. Coupon discounts apply to the invitation base price, not the fixed extension. Deadlines use calendar months with month-end clamping. Existing payment records and addresses stay unchanged. Guest routes no longer enforce the guaranteed-hosting deadline, but inactive/deleted invitations remain unavailable. Editing writes still enforce the effective included deadline and ownership.

## Sign in with Google (December 2026)

Customers (studio account card), partners (`/partners`) and the admin (`/admin`) can sign in with Google as well as with an email code. The button stays hidden until a client ID is configured, so nothing changes until you finish these steps.

1. In [Google Cloud Console](https://console.cloud.google.com/), create or pick a project.
2. **APIs & Services → OAuth consent screen**: choose **External**, app name `InviteStory`, support email, logo optional, and add `invitestory.in` as an authorised domain. Only the default `openid`, `email` and `profile` scopes are used, so Google does not need to review the app. Click **Publish app** so anyone can sign in (in testing mode only listed test users can).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**.
   - **Authorised JavaScript origins**: `https://diy.invitestory.in` (add `http://localhost:8787` and `http://localhost:3000` for local testing).
   - **Authorised redirect URIs**: leave empty. The popup flow does not use redirects.
4. Copy the client ID (ends in `.apps.googleusercontent.com`) into `GOOGLE_CLIENT_ID` in `wrangler.jsonc` and deploy. It is public, so it lives in `vars`, not secrets. No client secret is needed.

How it works: the page loads Google Identity Services, Google returns a signed ID token, and the Worker (`worker/google-auth.js`) verifies the RS256 signature against Google's published keys and checks the audience, issuer, expiry and that Google has verified the email. Accounts are matched by email, so a customer or partner who used email codes before lands on the same account.

- **Customers**: `POST /api/auth/google` opens the same session as an email code.
- **Partners**: `POST /api/partners/auth/google` signs in an existing partner. A Google email with no partner account goes to the sign-up form with the email already verified; `POST /api/partners/register/google` then creates the coupon with the payout details and accepted terms.
- **Admin**: `POST /api/admin/google` only admits the Google account whose email matches `ADMIN_EMAIL`. Make sure that address is a Google account (a Gmail or Google Workspace address, or a Google account created for it).

## Partner-chosen coupon codes (December 2026)

Partner sign-up is quick: one click with Google, or name, email and the terms by email. Each new partner gets a suggested code of at most 5 characters (up to three letters from their name, then random characters), and then picks their own code once, inside the dashboard (`POST /api/partners/coupon-code`). A chosen code is 4 to 12 letters or numbers, stored in capitals, and cannot be changed after it is saved. The dashboard checks availability as they type (`GET /api/partners/code-available?code=`). A code is unique across every coupon, including promotion and archived coupons, and an unexpired sign-up still verifying its email holds its code against other people. Words that could pass for official offers (for example INVITESTORY, FREE, PROMO) are reserved. If the suggested code was already used at checkout, the partner keeps it. Migration `0022_partner_code_choice.sql` adds `influencer_accounts.code_chosen`; existing partners default to 1 and keep their current codes.

## Admin dashboard

`/admin` is organised into tabs, each with its own address (`#overview`, `#sales`, `#customers`, `#promotions`, `#partners`, `#designs`, `#sections`, `#operations`):

- **Overview**: revenue for 7, 30 or 90 days or a year, compared with the previous period (India and international totals are kept separate). It also has a daily sales chart, KPI cards, a "Needs attention" list that opens the matching filtered view, top coupons, latest purchases, and partner payouts owed.
- **Sales**: server-side paging, search, date range, currency, status (active, archived, support, refund, refunded, coupon, music) and sort. Each sale opens in a side drawer to edit, archive, track refunds or delete (deleting needs the slug typed in). CSV export covers up to 5,000 rows.
- **Customers**: one row per buyer email, with orders, spend, open support and refunds. You can search, sort, page, export to CSV, and jump to that customer's sales.
- **Promotions / Partners**: filter, sort and page the lists. The partner drawer shows stats, transactions, payout recording and monthly statements.
- **Designs, Sections, Operations**: door designs (paged), section toggles, payment recovery and business settings.

New admin-only endpoints: `GET /api/admin/overview?days=30` and `GET /api/admin/customers?q=&sort=recent&limit=&offset=`. `GET /api/admin/purchases` also accepts `status`, `currency`, `email` and `sort`. They need no new migration.

## Partner manager portal

`/manager` is a separate console for the person who runs the partner programme. It signs in only the address in `MANAGER_EMAIL` (set in `wrangler.jsonc`, currently `themelon.in@gmail.com`), with Google or an emailed one-time code. Its session cookie is separate from the admin's, so a manager session gets 401 from every `/api/admin/*` route. An admin session also opens `/manager`, and changing `MANAGER_EMAIL` signs the old manager out. Like `/admin`, it is served on the studio host only.

The manager can:

- **Partners**: search, filter (active, paused, owed, no UPI ID, code not picked, open disputes), sort, page and export. They can add a partner, edit name, UPI ID, Instagram, notes and rates, and pause, resume or remove a partner. Discount and commission are capped at 50% each, and promotions can't be seen or changed. Removing a partner archives them; sales and payouts are kept.
- **Payouts**: see what each partner earned per month (India time, net of refunds) against what was recorded as paid. They can record payouts, which need a UPI reference when marked paid, and export to CSV. The current month shows as "in progress" until it ends.
- **Disputes**: partners raise these from their dashboard ("Report a problem") about a missing sale, commission, payout, refund or their account. The manager replies, moves the dispute to in review, resolved or closed, and writes the outcome. The partner is emailed and sees the thread in their dashboard. A partner reply reopens a closed dispute. Each partner can have up to 5 open disputes.
- **Activity**: a log of every change made by the manager or the admin. Payout changes record the previous values.

Statements can be emailed from a partner's panel. Monthly statements still go out automatically.

Before deploying, apply `migrations/0023_partner_manager.sql` with `npm run db:remote`. It adds `manager_sessions`, `manager_login_codes`, `partner_disputes`, `partner_dispute_messages` and `manager_activity`. Google sign-in uses the same origin, so the Google client needs no change. New dispute and reply emails go to `MANAGER_EMAIL` through the existing `EMAIL` binding.
