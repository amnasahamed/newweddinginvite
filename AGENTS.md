# Vowvel developer map

Run `npm run local` for the Worker, local D1 migrations and built frontend at http://127.0.0.1:8787. Rebuild with `npm run build` after frontend edits. `npm run dev` serves the Vite frontend alone. Run `npm test` for the full suite. Start with the relevant modules and tests below. Search for the named functions in the large entry points. Generated files in dist, dependencies, local Wrangler data, archives and screenshots are outside the source tree for normal edits.

| Task | Entry points |
| --- | --- |
| Homepage and card fan | index.html, paper-atelier.css, main.js – renderHeroFan, advanceFan, showAccent |
| Editor navigation and publish requirements | builder-ui.js – essentialRules, PUBLISH_REQUIRED_KEYS, focusDetail. essentials-flow.js handles guided entry |
| Card image or text import | worker/gemini-import.js – validateImportInput, extractInvitation. worker/index.js – /api/invitation-import. Local availability comes from /api/settings |
| Suggestion keys, field IDs and limits | invitation-import.js – IMPORT_FIELDS, EVENT_LIMITS, cleanImportResult, importTasks. import-editor.js handles compare, apply and undo |
| Venue artwork | venue-photo.js – setupVenuePhoto, validVenuePhoto. garden.js supplies design defaults. studio-paper.css styles custom images |
| Draft to guest page | main.js – updateLiveDetails, getClientConfigObject, applyInvitationConfig, saveCloudProject. worker/index.js – sanitiseConfig, createPreviewLink, servePreviewHtml |
| Schedule, wording and guest notes | invitation-time.js, story-editor.js, guest-notes.js, main.js – syncFromSmartDatePicker, collectItineraryEvents |
| Analytics | analytics-events.js, product-analytics.js, amplitude-events.js. Keep image bytes out of events |

The import boundary accepts consented text and/or a card image. Send only source material to the model. Use field keys from IMPORT_FIELDS and optional itinerary rows. Missing means unknown. Keep user edits until the user selects replacements. Never infer an RSVP country, pin or venue photo. Names and date are required for publishing. User-provided artwork belongs to event.venuePhoto, separate from importImage. Test import changes with `node --test tests/invitation-import.test.mjs tests/import-flow.test.mjs tests/preview-links.test.mjs`.
