# Names-first conversion journey

Implemented: Create Mine → two names → personalised door → Personalise → Publish. Optional opening, colours, music, wording styles and guest features are collapsed. Existing paid invitation corrections and payment verification remain in place.

## Campaign links

- `/?demo=classic`: Aarav & Meera, Classic wording.
- `/?demo=romantic`: Fathima & Shamil, Romantic wording.
- `/?demo=formal`: Maria & Joel, Formal wording.
- `/?demo=modern`: Alex & Jordan, Modern wording (default).

Existing local drafts take precedence over campaign samples. The demo address is an example in Kochi; these examples are not customer endorsements.

## Measurement

## Design-specific ad links

After deployment, use a separate destination per ad, for example:

- Blue Royal Mediterranean door: `https://diy.invitestory.in/?design=2&utm_source=meta&utm_medium=paid_social&utm_campaign=blue_door`
- Montage of designs 1, 2 and 3: `https://diy.invitestory.in/?designs=1,2,3&utm_source=meta&utm_medium=paid_social&utm_campaign=door_collection`
- Combine wording and design: `https://diy.invitestory.in/?design=3&demo=romantic`

Use IDs from the current door catalogue, including custom design IDs. Unknown or removed IDs fall back safely. Existing ads must have their destination URLs updated in Meta; no ad-account changes were made here.

Selection priority: published invitation, saved local draft, remembered choice for this campaign in the current tab, advertised design/collection, then a random available design. Cloud projects and selected paid invitations subsequently restore their own configurations. Query parameters never lock an editor or change a published invitation. A remembered choice prevents refresh from rotating the design. Montage links open a matching gallery for new visitors; returning draft owners can open it without losing their draft.

Additional GA4 events: `design_landing_viewed`, `design_gallery_viewed`, `design_changed`. After catalogue resolution, funnel events carry validated `advertised_design`, `advertised_collection`, `selected_design`, and `design_entry_source`. Use `design_landing_viewed` for the design-specific landing denominator. Purchase events include the design captured at checkout as `purchased_design`, including PayPal browser recovery. Older pending checkouts report unknown rather than guessing. Register the event parameters as GA4 custom dimensions to use them in reports. Delivery still needs production verification.

The compact introduction disappears after opening the door or entering the editor and stays hidden during that page visit. Guest pages continue to hide all marketing sections. Paid corrections retain the existing unlimited changes within five days; the server still enforces ownership and the original deadline. No database schema or backend policy was changed.

## Funnel measurement

New GA4 events: `landing_viewed`, `demo_opened`, `create_clicked`, `builder_started`, `names_completed`, `personalized_preview_viewed`, `personalized_preview_opened`, `continue_personalizing`, `demo_variant_viewed`.

Existing `builder_step_viewed`, `begin_checkout`, `checkout_opened`, `checkout_closed`, `payment_failed`, and `purchase` remain. Events include whitelisted `demo_variant` and `journey_version=names_first`. No entered names, dates, venues or invitation URLs are added. Repeated previews can produce repeated events; compare unique users/sessions, not raw event totals.

GA4 and Meta retain the production hostname restriction; localhost testing does not send funnel events. After deployment, verify delivery in GA4 DebugView and compare the new cohort against the pre-release baseline, split by campaign and device. Baseline data and GA4 report configuration were not available from this workspace. The implementation is a single redesigned flow, not a randomized A/B allocation.

Primary outcome: purchase per landing visitor. Diagnostic measures: personalised preview per Create click, Personalise continuation per personalised preview, Publish reach, and purchase per checkout start. A preview lift alone does not establish a sales lift. The previously proposed 60–70% target was a hypothesis, not a measured baseline or guarantee.

## Remaining external inputs

Add a real-customer gallery only after obtaining approved invitation examples and permission to feature them. No fabricated testimonials or customer counts are included. Production deployment and live payment verification have not been performed.

## Local validation

Production build and 44 tests pass, including ad-link precedence, invalid IDs, montage filtering and repeated paid door corrections without changing the URL or deadlines. Browser checks cover two-name submission, personalised door, refresh restoration, four-stage navigation, optional music controls, checkout fields, montage selection, immediate-refresh persistence and dismissal of the landing introduction. Responsive layout inspected at mobile size; no real payment was made.

## Tap-to-edit essentials (journey_version `tap_to_edit_v4`)

After the names, "Continue editing" no longer opens the full form. It opens a bottom sheet over the opened invitation that asks one question at a time: date → start time → venue → address. Each answer is written into the existing editor fields (with their `input`/`change` events), so autosave, validation, import and paid corrections are unchanged. The door video is skipped while editing; guests still see the full opening. Empty date and venue sections show tappable "＋ Add…" placeholders on the card in editing mode only. "All details" opens the previous editor at any time. Paid corrections and published invitations still go straight to the full editor.

The finished state offers Review & publish, Change design, colours & music, and Watch it open as a guest. The full editor's progress line now counts completed essentials and names the next one instead of warning about payment, and its primary button reads "Review & publish".

New events (PostHog and Amplitude allow-lists): `essentials_flow_opened` (`source`: cta | placeholder), `essentials_step_viewed` and `essentials_step_completed` (`field`: date | time | venue | address), `essentials_flow_exited` (`state`: closed | full_editor | design | publish | preview). Existing event names are unchanged; `continue_personalizing` still fires when the sheet opens. `journey_version` changed from `automatic_builder_v3` (PostHog) and `names_first` (GA4) to `tap_to_edit_v4`, so compare cohorts by release date and this tag. This is a single redesigned flow, not a randomized A/B test.

Reporting caveats: customers who stay in the sheet no longer emit `builder_step_viewed` with `step=details`, so that step's count drops by design; use the `essentials_step_*` events instead. Saved PostHog/GA4 insights filtered on `automatic_builder_v3` or `names_first` must add `tap_to_edit_v4`. The sheet repeats the existing PostHog disclosure. The landing Amplitude choice was already hidden during the personal preview and stays hidden while the sheet is open; Amplitude remains off without consent, so sheet-only visitors who never open the full editor produce fewer Amplitude events.

Not yet verified: real iOS/Android keyboards and native date/time pickers with the sheet (the sheet lifts above the keyboard using `visualViewport`), and production analytics delivery.
