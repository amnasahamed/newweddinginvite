export const IMPORT_FIELDS = Object.freeze({
  groom: ['Your name', 'inputGroom', 60], bride: ['Partner’s name', 'inputBride', 60],
  eventDate: ['Event date', 'smartDatePicker', 10], eventTime: ['Start time', 'smartTimePicker', 5],
  venue: ['Venue', 'inputVenue', 120], address: ['Address', 'inputLocation', 240],
  mapUrl: ['Google Maps link', 'inputMapUrl', 500], rsvpPhone: ['WhatsApp RSVP number', 'inputRsvpPhone', 20],
  occasionType: ['Occasion', 'inputOccasionType', 20], occasionLabel: ['Occasion name', 'inputOccasionLabel', 40],
  openingLine: ['Opening line', 'inputOpeningLine', 120],
  greeting: ['Family greeting', 'inputGreeting', 120], tagline: ['Invitation message', 'inputTagline', 240],
  dressCode: ['Dress code', 'inputDressCode', 80], dietaryNotes: ['Guest notes', 'inputDietaryNotes', 240]
});

export const OCCASIONS = ['wedding', 'engagement', 'reception', 'anniversary', 'other'];
export const EVENT_LIMITS = { time: 20, title: 80, description: 140 };
export const IMPORT_EVENT_LIMIT = 12;

// No model call for completion checks. Match only the current draft, after review.
export function importTasks(values, hasPhoto, locationChanged = false) {
  const tasks = [];
  for (const key of ['groom', 'bride', 'eventDate']) {
    if (!values[key]) tasks.push([IMPORT_FIELDS[key][1], IMPORT_FIELDS[key][0] + ' · Required']);
  }
  if (!values.eventTime) tasks.push(['smartTimePicker', 'Add a start time · Optional']);
  if (!values.venue && !values.address) tasks.push(['inputVenue', 'Add a venue · Optional']);
  if (!values.mapUrl && (values.venue || values.address)) tasks.push(['inputMapUrl', 'Pin the entrance · Optional']);
  if (locationChanged && values.mapUrl) tasks.push(['inputMapUrl', 'Check that the pin matches this venue']);
  if (locationChanged && hasPhoto) tasks.push(['venuePhotoFile', 'Check the saved venue photo']);
  if (!hasPhoto) tasks.push(['venuePhotoFile', 'Add a venue photo · Optional']);
  tasks.push(['inputRsvpPhone', values.rsvpPhone ? 'Verify WhatsApp number and country code' : 'Add WhatsApp RSVP · Optional']);
  return tasks;
}

export function validEventDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && Number(value.slice(0, 4)) >= 1900;
}

export function cleanImportResult(value) {
  const fields = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fields;
  for (const [key, [, , max]] of Object.entries(IMPORT_FIELDS)) {
    if (typeof value[key] !== 'string') continue;
    if (['mapUrl', 'eventTime', 'eventDate', 'rsvpPhone'].includes(key) && value[key].trim().length > max) continue;
    const text = value[key].replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
    if (!text) continue;
    if (key === 'eventDate' && !validEventDate(text)) continue;
    if (key === 'eventTime' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) continue;
    if (key === 'occasionType' && !OCCASIONS.includes(text)) continue;
    if (key === 'rsvpPhone' && (!/^\+?[\d ()-]{7,20}$/.test(text) || !/^\d{7,15}$/.test(text.replace(/\D/g, '')))) continue;
    if (key === 'mapUrl') {
      try {
        const url = new URL(text);
        if (url.protocol !== 'https:' || url.username || url.password || !['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com'].includes(url.hostname)) continue;
        if (['google.com', 'www.google.com', 'goo.gl'].includes(url.hostname) && !/^\/maps(?:\/|$)/.test(url.pathname)) continue;
      } catch { continue; }
    }
    fields[key] = text;
  }
  if (Array.isArray(value.itinerary)) {
    const events = value.itinerary.slice(0, IMPORT_EVENT_LIMIT).map(event => {
      const clean = {};
      for (const [key, max] of Object.entries(EVENT_LIMITS)) {
        clean[key] = typeof event?.[key] === 'string' ? event[key].trim().slice(0, max) : '';
      }
      return clean;
    }).filter(event => event.title);
    if (events.length) fields.itinerary = events;
  }
  return fields;
}
