# Mobile builder, Gemini and managed service

The DIY price is ₹999 / US$14. Managed service is advertised at ₹1,499 / US$22 and sends customers to WhatsApp; it does not create an automated managed-service payment. The collection link is https://www.invitestory.in/. Automatic PostHog tracking was deployed to the production DIY studio on 1 October 2026.

## Activate Gemini

In the Cloudflare dashboard, open the existing `invitestory` Worker → Settings → Variables and Secrets. Add a **secret** named `GEMINI_API_KEY`, then deploy the updated app. Alternatively, from this app directory:

```sh
npx wrangler secret put GEMINI_API_KEY
```

Use a billing-enabled Gemini project for customer content and review Google's data-use terms. The key stays on the Worker. The default model is `gemini-3.5-flash-lite`; override `GEMINI_MODEL` with a supported Gemini model if needed. This implementation uses text/image extraction, not image generation. No customer ChatGPT or Claude account is required.

`GEMINI_DAILY_LIMIT` defaults to 200 attempts per UTC day across the app, with five attempts per hour per connecting IP. These limits bound request counts, not the provider's bill; also configure a budget alert in Google Cloud. Requests accept at most 10,000 text characters and a 2 MB JPG, PNG or WebP. No retries run automatically. Missing credentials, rate limits, timeouts and unreadable output leave the form untouched and keep manual entry available.

Customers explicitly allow processing, then review suggestions. Existing fields start unselected; only selected suggestions replace fields. Dates without a supplied year and ambiguous main events are omitted by the extraction instructions. All AI output still needs human checking. Undo restores autofilled values while keeping subsequent manual edits.

InviteStory does not persist uploaded source cards or pasted source text. The Gemini request sets `store: false`; Google's separate API data-use terms still apply. Only selected extracted details are saved in the normal invitation draft.

## Activate PostHog

Add the project token as the Worker secret `POSTHOG_PROJECT_TOKEN`. This is the **project token**, not a personal API key. Set `POSTHOG_HOST` to the project's ingestion host: `https://us.i.posthog.com` or `https://eu.i.posthog.com`.

```sh
npx wrangler secret put POSTHOG_PROJECT_TOKEN
```

Builder events start automatically when PostHog is configured; no analytics checkbox is required. Browser Do Not Track and Global Privacy Control disable collection. A random browser-session identifier groups events. The event endpoint accepts fixed event names and allowlisted properties, including entered invitation details, delivery and account email, RSVP phone, venue/address, wording, itinerary, invitation slug and pasted autofill text. It excludes authentication codes/tokens, payment identifiers and credentials, and uploaded image/audio content. Personal details are added only to PostHog requests, not to GA4 or Meta action parameters. Server forwarding disables person profiles and IP geolocation. No PostHog session replay is enabled. The previous unconditional Clarity recording snippet was removed.

The browser SDK loads automatically after configuration, subject to GPC/DNT. Automatic pageviews, pageleaves and web vitals are enabled with filtered properties and recovery URL query/fragment removal. Click/form capture, heatmaps, exception capture, surveys and recordings are disabled. Browser events retain the user agent for traffic classification; custom events forward the originating request user agent (bounded to 2,048 characters), with IP geolocation still disabled. Funnel events use the allowlisted Worker endpoint. The SDK exports only two fixed autofill log messages with source type, field count or normalized failure category; it strips the SDK's default page URL so draft recovery tokens cannot appear in logs. Console output is not exported.

Gemini calls with an active analytics context also send `$ai_generation` metrics: model, token counts, latency, HTTP status and fixed error categories. Raw prompts, uploaded cards and completions are excluded from AI-generation metrics, including responses that fail JSON parsing. Pasted source text is separately included in builder events. The installation wizard's original report described content capture; that behavior has been corrected. Its report also omitted the JavaScript funnel events listed below. A focused InviteStory Builder Health dashboard is available; see the October 2 verification below. Production event delivery was subsequently verified with a synthetic test request, which returned 202 after PostHog accepted it.

Create a funnel with `landing_viewed` → `builder_started` → `names_completed` → `continue_personalizing` → `essentials_completed` → `begin_checkout` → `purchase`. Break down by `viewport` to compare mobile and desktop. Create a second report for `managed_service_clicked` and `collection_clicked`, grouped by `placement`. Track `autofill_started`, `autofill_reviewed`, `autofill_applied` and `autofill_failed` to assess whether import helps people finish.

The `purchase` event is sent after the browser receives a verified successful publication. Webhook-only recovery without a returning browser is not counted by this browser funnel. Use the admin purchases report as the sales record. WhatsApp clicks measure leads, not completed managed-service sales. Browser privacy signals and blockers can exclude visits, so these reports are not a complete census of visitors. The Worker returns 202 only after PostHog accepts an event, and 502 when delivery fails.

## Validation and release

Run `npm test`, `npm run build` and a Worker deployment dry run. Then use `npm run cf:dev` to exercise the real Gemini API with your local `.dev.vars` key before deployment. `npm run dev` previews the UI without Worker endpoints and correctly reports autofill as unavailable. Keep all credentials out of source control and chat.

The local checks cover typed details and image uploads using a mocked Gemini response, selective review/apply/Undo, missing-essential validation, persisted blank dates, responsive layout, and old INR/USD purchases. Actual Gemini extraction quality, real phones with their keyboards, live PostHog ingestion and a production checkout require credentials/device testing after setup. This work does not migrate or rewrite existing purchases or reset their price, link, edit window or hosting expiry.

Verification on 1 October 2026: all 70 tests passed, including automatic collection, approved personal fields, credential exclusion, upstream failure reporting and startup-event coverage. The production build and Worker deployment dry run passed. `POSTHOG_PROJECT_TOKEN` was added to the production Worker. The live settings report `analyticsAvailable: true` with the US ingestion host. A marked `analytics_connection_test` event with synthetic invitation and contact details, sent without a consent field, returned 202 after forwarding to PostHog. The live builder shows the updated disclosure and no analytics checkbox. Browser privacy signals are still honored. PostHog dashboard visibility and a real production payment were not tested. `GEMINI_API_KEY` remains absent from production.

References: [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output), [Gemini pricing and data-use tiers](https://ai.google.dev/gemini-api/docs/pricing), [anonymous PostHog events](https://posthog.com/docs/data/anonymous-vs-identified-events), [Cloudflare secrets](https://developers.cloudflare.com/workers/configuration/secrets/).

## PostHog classification fix — 2 October 2026

The browser property filter previously dropped `$raw_user_agent`, and the Worker did not forward it for custom events. PostHog consequently classified the captured traffic as `Automation / no_user_agent`; this did not establish that visitors were bots. Both paths now preserve the originating user agent. GPC/DNT handling, credential filtering, URL stripping and disabled person profiles remain in place. Historical events still lack this metadata and cannot be reliably reclassified from the available data.

All 73 tests, the production build and deployment dry run passed. Deployed Worker version: `66631eee-7025-4f9e-841d-22f4b5832515`. A live browser visit was verified in PostHog: `$pageview`, `$web_vitals`, `landing_viewed`, `builder_loaded`, `design_landing_viewed` and `theme_selected` arrived classified as `Regular / regular`. These verification events are included in analytics totals. No real payment was made. Existing browser-confirmed `purchase` and `invitation_published` tracking already exists; webhook-only sales remain an admin-report concern as described above.

[InviteStory Builder Health](https://us.posthog.com/project/639028/dashboard/2160737) is pinned and contains three verified charts: the ordered landing-to-essentials funnel, validation errors by field, and pageviews by traffic category. Counts include historical traffic and use browser-session identities, so they are provisional rather than unique-customer sales metrics.

Traffic classification reference: [PostHog bot and traffic detection](https://posthog.com/docs/web-analytics/bot-detection).
