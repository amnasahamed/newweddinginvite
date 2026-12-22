# DIY Amplitude measurement

## Regional collection policy

The advertising market is India. `/api/settings` derives `collectionMode` from Cloudflare `request.cf.country`, never a checkout region, URL or client header. India uses automatic collection without a consent panel under the current policy. The notified DPDP notice/consent tranche starts in May 2027; the policy switches India to opt-in on 13 May 2027. Review the legal policy before that date or after any relevant legislative change. Reference: https://www.meity.gov.in/static/uploads/2025/11/c56ceae6c383460ca69577428d36828b.pdf

EU/EEA and UK visits require opt-in for this implementation. It includes individually linked checkout/purchase measurement and does not assume an audience-measurement exemption. Unknown and unassessed countries have Amplitude disabled, with no speculative consent banner. The browser and event endpoint both enforce the policy. Other analytics integrations remain separate; this is an Amplitude policy, not a universal site compliance assessment.

Automatic journeys use `invitestory:amplitude-automatic:v1` and a fixed 24-hour identifier. Explicit choices use `invitestory:amplitude-consent:v3` and a fixed 30-minute journey. The v3 key requires a fresh choice under the expanded payment notice. Automatic identity cannot silently grant explicit consent. Reloads preserve an unexpired identity; unavailable storage falls back to the page. Browser GPC/DNT stop collection. Published guest invitations are excluded. Expired automatic journeys receive a new ID; expired explicit journeys need another choice.

## Funnel and browser events

Explicit actions pass through `amplitude-analytics.js` to the same-origin Worker, then Amplitude HTTP V2. `amplitude-events.js` is the browser contract and is independently rebuilt by the Worker. Events have `schema_version=diy_amplitude_v2` and `measurement=client_reported`.

Coverage includes current landing/gallery exposure; creation and names; essential-field completion and validation; previews and replay; editor navigation, design and theme changes; music preparation; autofill start/review/apply/undo/errors; sign-in actions; support and tutorials; hosting-duration/discount choices; payment attempts, provider opening/cancellation/failures/recovery; publication confirmation and copied links. A visible landing or editor view is recorded when collection becomes eligible, including consent acceptance. Previously closed views and earlier actions are not replayed.

Common properties are bounded categories: acquisition channel, selected design, payment provider, currency, validity months, discount applied, occasion, viewport, and a fixed QA marker. Unknown source strings map to `other`; arbitrary UTMs, ad IDs and campaign strings are not transmitted. Theme and validation fields use explicit allowlists. Customer names, contact details, invitation text, filenames, source-card contents, URLs, account/order/payment IDs, IP/UA and raw errors are excluded from Amplitude. There is no form autocapture or session recording.

Browser sends retry at most twice after transport failures, HTTP 429 or server errors. Retries preserve the same `insertId` and occurrence time. Withdrawal, privacy blocking and identity changes cancel retries. There is no durable browser queue; browser closure, blockers and offline periods can still lose events. Consecutive identical editor steps are suppressed. The existing anonymous abuse counter permits 300 attempts/hour/identifier.

`publication_confirmed` means the browser received a successful publication response. It is separate from server-verified payment capture and must not be counted as independently verified revenue. Browser `purchase`, `purchase_verified` and monetary payloads remain rejected.

## Verified sales

Apply `migrations/0020_amplitude_sales.sql` before deploying the updated Worker. `AMPLITUDE_SERVER_EVENTS_READY=true` activates this path only alongside the existing Amplitude activation flags/key/region. `/api/settings` exposes only `purchaseAvailable`, not any ingestion credential.

An eligible checkout sends a sanitized measurement snapshot with its anonymous identifier. The Worker verifies the regional policy and explicit choice where required, then stores the checkout context for up to 24 hours. Automatic snapshots are valid for the current 24-hour journey. Explicit snapshots are valid for at most 30 minutes.

`purchase_verified` is emitted only from matching provider-confirmed captured funds: Razorpay is independently fetched using server credentials, or confirmed by a signed capture webhook; PayPal uses the existing verified completed-capture result. Amount, currency and order must match the stored draft. A payment authorization or browser success callback alone cannot create a revenue event. Media/publication failure does not invalidate already captured funds.

The durable outbox uses one deterministic, opaque event ID per draft. It includes verified revenue/currency and bounded context with `measurement=server_verified`; raw payment/order/draft IDs do not go to Amplitude. Immediate delivery and the existing 30-minute maintenance cron provide up to six attempts, with a 24-hour retention bound. HTTP redirects are not followed; permanent 4xx responses are not retried. Pending confirmed Razorpay sales can be recovered by maintenance after a transient verification failure. Missing checkout snapshots cannot be reconstructed, and historical sales are not backfilled.

Explicit withdrawal calls the same-origin revoke endpoint, records a short-lived revocation and deletes pending sales/context. A failed withdrawal network request cannot revoke data already sent or guarantee server receipt. Explicit purchases observed after the consent window are excluded. The business order database remains the source for all sales, including visitors whose analytics is disabled.

## Analysis and verification

Exclude `test_marker=qa_release_validation`, and any journey known to be QA, from production reports. A marker applied later cannot rewrite earlier ingestion. Do not mix client-reported publication outcomes with `server_verified` revenue. Segment revenue by currency; INR and USD must not be summed as a single monetary amount. Distinct device identifiers are observed journeys, not unique people or accounts.

Validation: `npm test`, `npm run build`, `scripts/test-amplitude-browser.cjs`, and `scripts/test-amplitude-funnel.cjs`. Browser scripts mock or block every external request and use `PLAYWRIGHT_MODULE_PATH` and `CHROMIUM_PATH` for installed runtimes. Unit/runtime checks cover regional gating, consent separation, property sanitation, real SQLite outbox behavior, matching capture facts, deduplication, retry, expiry and withdrawal. Local verification does not establish production deployment, live payment capture or live delivery of the new event types.
