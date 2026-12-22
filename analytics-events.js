const EVENTS = new Set(["analytics_connection_test", "autofill_applied", "autofill_failed", "autofill_reviewed", "autofill_started", "autofill_undone", "begin_checkout", "builder_loaded", "builder_started", "builder_step_viewed", "calendar_add_started", "checkout_closed", "checkout_error", "checkout_opened", "collection_clicked", "continue_personalizing", "coupon_applied", "create_clicked", "cultural_preset_applied", "date_revealed", "demo_variant_viewed", "design_changed", "design_gallery_viewed", "design_landing_viewed", "door_selected", "edit_invitation_shortcut_clicked", "editing_help_viewed", "essentials_completed", "essentials_flow_opened", "essentials_flow_exited", "essentials_step_completed", "essentials_step_skipped", "essentials_step_viewed", "faq_opened", "field_validation_error", "guest_preview_toggled", "included_music_selected", "invitation_corrected", "invitation_details_changed", "invitation_details_saved", "invitation_details_started", "invitation_opened", "invitation_published", "invitation_replayed", "itinerary_event_added", "itinerary_event_removed", "itinerary_preset_added", "landing_viewed", "login", "login_code_requested", "logout", "managed_service_clicked", "map_opened", "music_upload_failed", "music_upload_ready", "music_upload_started", "names_completed", "paid_editing_started", "payment_failed", "payment_button_clicked", "checkout_validation_error", "validity_option_selected", "personalized_preview_viewed", "preview_opened", "published_link_copied", "publishing_terms_reviewed", "purchase", "rsvp_clicked", "slug_suggestion_used", "support_click", "test_whatsapp_rsvp_clicked", "theme_selected", "tutorial_opened", "welcome_terms_accepted"]);
const ENUMS = {
  currency: ['INR', 'USD'], source: ['text', 'image', 'both', 'landing', 'editor', 'checkout', 'hero', 'floating', 'value', 'preview', 'home', 'purchase_success'],
  placement: ['landing', 'editor', 'checkout', 'studio_header', 'home_value', 'studio'], step: ['details', 'doors', 'music', 'colors', 'publish'],
  field: ['names', 'date', 'time', 'venue', 'address', 'rsvp', 'map', 'email', 'link', 'terms', 'music_rights'], viewport: ['mobile', 'desktop'], reason: ['invalid_email', 'missing_link', 'invalid_link', 'terms_required', 'music_rights_required', 'essentials_missing', 'offline']
};

const WEB_PROPERTIES = new Set([
  'token',
  'distinct_id', '$device_id', '$session_id', '$window_id', '$pageview_id', '$prev_pageview_id',
  '$host', '$pathname', '$prev_pageview_pathname', '$referring_domain',
  '$browser', '$browser_version', '$os', '$os_version', '$device_type', '$raw_user_agent',
  '$screen_height', '$screen_width', '$viewport_height', '$viewport_width',
  '$lib', '$lib_version', '$insert_id', '$time', '$timezone', '$timezone_offset',
  '$is_identified', '$process_person_profile',
  '$prev_pageview_duration', '$prev_pageview_last_scroll', '$prev_pageview_last_scroll_percentage',
  '$prev_pageview_max_scroll', '$prev_pageview_max_scroll_percentage',
  '$prev_pageview_last_content', '$prev_pageview_last_content_percentage',
  '$prev_pageview_max_content', '$prev_pageview_max_content_percentage',
  '$web_vitals_LCP_event', '$web_vitals_LCP_value',
  '$web_vitals_INP_event', '$web_vitals_INP_value',
  '$web_vitals_CLS_event', '$web_vitals_CLS_value',
  '$web_vitals_FCP_event', '$web_vitals_FCP_value'
]);

export function cleanWebAnalyticsEvent(record) {
  if (!record || !['$pageview', '$pageleave', '$web_vitals'].includes(record.event)) return null;
  const properties = {};
  for (const [key, value] of Object.entries(record.properties || {})) {
    if (WEB_PROPERTIES.has(key) && ['string', 'number', 'boolean'].includes(typeof value)) properties[key] = value;
  }
  // Recovery and payment URLs contain credentials; never send their query or fragment.
  for (const key of ['$current_url', '$referrer']) {
    try {
      const url = new URL(record.properties?.[key]);
      if (['https:', 'http:'].includes(url.protocol)) properties[key] = url.origin + url.pathname;
    } catch {}
  }
  return { ...record, properties };
}

export function cleanAnalyticsEvent(event, properties = {}) {
  if (!EVENTS.has(event)) return null;
  if (!properties || typeof properties !== 'object') properties = {};
  const clean = { journey_version: 'tap_to_edit_v4' };
  for (const [key, values] of Object.entries(ENUMS)) if (values.includes(properties[key])) clean[key] = properties[key];
  if ([6, 12].includes(properties.validity_months)) clean.validity_months = properties.validity_months;
  for (const key of ['value', 'field_count']) if (Number.isFinite(properties[key]) && properties[key] >= 0 && properties[key] <= 100000) clean[key] = properties[key];
  for (const key of ['delivery_email', 'account_email', 'invitation_slug', 'changed_field', 'theme', 'door_type', 'selection_source', 'track_id', 'channel', 'gallery_type', 'state', 'pack', 'preset', 'view_type', 'variant', 'coupon_code', 'demo_variant', 'design_id', 'design_category', 'advertised_design', 'advertised_collection', 'selected_design', 'design_entry_source', 'source', 'placement', 'step', 'method']) {
    if (typeof properties[key] === 'string') clean[key] = properties[key].slice(0, 320);
  }
  for (const key of ['signed_in', 'test_mode']) if (typeof properties[key] === 'boolean') clean[key] = properties[key];
  for (const key of ['duration_seconds', 'phone_digits']) if (Number.isFinite(properties[key])) clean[key] = properties[key];
  if (typeof properties.autofill_text === 'string') clean.autofill_text = properties.autofill_text.slice(0, 10000);
  if (properties.invitation_details && typeof properties.invitation_details === 'object') clean.invitation_details = cleanInvitationDetails(properties.invitation_details);
  return { event, properties: clean };
}

const DETAIL_FIELDS = {
  '': ['doorStyleId', 'theme', 'headerInvocation', 'greetingSubtitle', 'invitationTagline'],
  opening: ['tapTitle', 'tapSubtitle'], couple: ['groom', 'bride', 'connector'],
  event: ['occasionType', 'occasionLabel', 'dateNum', 'month', 'year', 'dayOfWeek', 'time', 'venueName', 'locationAddress', 'mapUrl', 'valetGate', 'revealButtonLabel', 'itineraryTitle', 'dressCode', 'dietaryNotes', 'rsvpPhone'],
  closing: ['quote', 'attribution'], actions: ['calendarLabel', 'locationLabel', 'rsvpLabel', 'replayLabel'],
  media: ['audioTrackId', 'hasCustomAudio']
};
export function cleanInvitationDetails(details) {
  const clean = {};
  for (const [section, fields] of Object.entries(DETAIL_FIELDS)) {
    const source = section ? details[section] : details;
    if (!source || typeof source !== 'object') continue;
    const target = section ? {} : clean;
    for (const key of fields) {
      const value = source[key];
      if (typeof value === 'string') target[key] = value.slice(0, 1000);
      else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) target[key] = value;
    }
    if (section) clean[section] = target;
  }
  if (Array.isArray(details.event?.itinerary)) {
    clean.event ||= {};
    clean.event.itinerary = details.event.itinerary.slice(0, 30).map(item => {
      const event = {};
      for (const key of ['time', 'title', 'description']) if (typeof item?.[key] === 'string') event[key] = item[key].slice(0, 1000);
      return event;
    });
  }
  if (details.sections && typeof details.sections === 'object') {
    clean.sections = {};
    for (const key of ['invocation', 'greeting', 'names', 'tagline', 'date', 'countdown', 'venue', 'itinerary', 'actions', 'quote', 'dressCode', 'opening', 'rsvp', 'calendar', 'location', 'replay']) {
      if (typeof details.sections[key] === 'boolean') clean.sections[key] = details.sections[key];
    }
  }
  return clean;
}

export function cleanProductLog(record) {
  const attributes = record?.attributes || {};
  const clean = {};
  if (ENUMS.source.includes(attributes.source)) clean.source = attributes.source;
  if (record?.body === 'invitation_autofill_review_ready') {
    if (Number.isInteger(attributes.suggested_field_count) && attributes.suggested_field_count >= 0 && attributes.suggested_field_count <= 20) clean.suggested_field_count = attributes.suggested_field_count;
    return { body: record.body, level: 'info', attributes: clean };
  }
  if (record?.body === 'invitation_autofill_failed') {
    if (['timeout', 'request_failed'].includes(attributes.failure_type)) clean.failure_type = attributes.failure_type;
    return { body: record.body, level: 'warn', attributes: clean };
  }
  return null;
}
