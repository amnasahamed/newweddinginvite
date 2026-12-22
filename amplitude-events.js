// Amplitude has a deliberately separate schema from PostHog's richer payloads.
// Browser actions use bounded properties; verified sales use a separate server path.
export const AMPLITUDE_CONTEXT = Object.freeze({
  acquisition_channel: ['meta', 'google', 'whatsapp', 'direct', 'other'],
  selected_design: ['1', '2', '3', '4', '6', 'custom'],
  payment_provider: ['razorpay', 'paypal'], currency: ['INR', 'USD'],
  validity_months: [6, 12], discount_applied: [true, false],
  occasion_type: ['wedding', 'engagement', 'nikah', 'walima', 'reception', 'anniversary', 'other']
});
export const AMPLITUDE_EVENTS = Object.freeze({
  landing_viewed: {}, design_landing_viewed: {},
  design_gallery_viewed: { gallery_type: ['all', 'ad_collection'] },
  create_clicked: { source: ['header', 'floating', 'value', 'edit_names'] },
  builder_started: {}, names_completed: {}, invitation_details_started: {}, essentials_completed: {},
  essentials_flow_opened: { source: ['cta', 'placeholder'] },
  essentials_flow_exited: { state: ['closed', 'full_editor', 'design', 'publish', 'preview'] },
  essentials_step_viewed: { field: ['date', 'time', 'venue', 'address'] },
  essentials_step_completed: { field: ['date', 'time', 'venue', 'address'] },
  essentials_step_skipped: { field: ['time', 'venue', 'address'] },
  field_validation_error: { field: ['names', 'date', 'time', 'venue', 'address'] },
  personalized_preview_viewed: {}, personalized_preview_opened: {},
  demo_opened: {}, invitation_replayed: {}, continue_personalizing: {},
  guest_preview_toggled: { state: ['opened', 'closed'] },
  builder_save_failed: { stage: ['local', 'account_sync'] }, music_prepare_failed: {},
  design_changed: { selected_design: ['1', '2', '3', '4', '6', 'custom'], selection_source: ['gallery', 'editor', 'landing_rail', 'landing_arrow', 'landing_swipe'] },
  builder_step_viewed: { step: ['details', 'design', 'extras', 'support', 'publish'] },
  payment_button_clicked: { phase: ['new_checkout', 'verification_retry', 'paypal_recovery'] },
  begin_checkout: {}, checkout_opened: {}, checkout_closed: {},
  checkout_validation_error: {
    field: ['names', 'date', 'time', 'venue', 'address', 'email', 'link', 'terms', 'music_rights'],
    reason: ['invalid_email', 'missing_link', 'invalid_link', 'terms_required', 'music_rights_required', 'essentials_missing', 'offline']
  },
  checkout_error: { stage: ['prepare', 'finalize', 'verification_retry', 'paypal_recovery'] },
  payment_failed: {},
  publication_confirmed: {}, published_link_copied: {},
  validity_option_selected: {}, coupon_applied: {}, coupon_rejected: {},
  included_music_selected: {}, music_upload_started: {}, music_upload_ready: {},
  theme_selected: {theme: ['gold', 'rosegold', 'emerald', 'sapphire', 'ruby']}, cultural_preset_applied: {},
  itinerary_preset_added: {}, itinerary_event_added: {}, itinerary_event_removed: {},
  login_code_requested: {}, login: {}, logout: {},
  invitation_details_saved: {}, invitation_corrected: {}, paid_editing_started: {},
  editing_help_viewed: {}, support_click: {}, faq_opened: {}, tutorial_opened: {},
  managed_service_clicked: {}, collection_clicked: {},
  map_opened: {}, calendar_add_started: {}, test_whatsapp_rsvp_clicked: {},
  autofill_reviewed: {}, autofill_started: {}, autofill_applied: {}, autofill_undone: {}, autofill_failed: {},
  welcome_terms_accepted: {}, publishing_terms_reviewed: {}, date_revealed: {},
  edit_invitation_shortcut_clicked: {}, slug_suggestion_used: {}, preview_opened: {},
  invitation_details_changed: {changed_field: ['inputGroom', 'inputBride', 'smartDatePicker', 'smartTimePicker',
    'inputVenue', 'inputLocation', 'itinerary', 'page_exit']}, demo_variant_viewed: {variant: ['hindu', 'nikah', 'christian', 'modern']}
});
export const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function cleanAmplitudeEvent(event, properties = {}) {
  if (typeof event !== 'string' || !Object.hasOwn(AMPLITUDE_EVENTS, event) || !properties || typeof properties !== 'object' || Array.isArray(properties)) return null;
  const clean = { schema_version: 'diy_amplitude_v2', measurement: 'client_reported' };
  const schema = { ...AMPLITUDE_CONTEXT, ...AMPLITUDE_EVENTS[event], viewport: ['mobile', 'desktop'], test_marker: ['qa_release_validation'] };
  for (const [key, values] of Object.entries(schema)) if (values.includes(properties[key])) clean[key] = properties[key];
  // Events whose meaning depends on these fields are dropped, not guessed.
  for (const [name, field] of [['create_clicked', 'source'], ['design_gallery_viewed', 'gallery_type'], ['guest_preview_toggled', 'state'], ['builder_save_failed', 'stage'], ['field_validation_error', 'field']]) if (event === name && !clean[field]) return null;
  if (event === 'design_changed' && (!clean.selected_design || !clean.selection_source)) return null;
  if (event === 'builder_step_viewed' && !clean.step) return null;
  if (event === 'payment_button_clicked' && !clean.phase) return null;
  if (event === 'checkout_validation_error' && !clean.reason) return null;
  if (event === 'checkout_error' && !clean.stage) return null;
  return { event, properties: clean };
}
