export const IMPORT_FIELDS = Object.freeze({
  groom: ['Your name', 'inputGroom', 60], bride: ['Partner’s name', 'inputBride', 60],
  eventDate: ['Event date', 'smartDatePicker', 10], eventTime: ['Start time', 'smartTimePicker', 5],
  venue: ['Venue', 'inputVenue', 120], address: ['Address', 'inputLocation', 240],
  mapUrl: ['Google Maps link', 'inputMapUrl', 500], rsvpPhone: ['WhatsApp RSVP number', 'inputRsvpPhone', 20],
  occasionType: ['Occasion', 'inputOccasionType', 20], occasionLabel: ['Occasion name', 'inputOccasionLabel', 40],
  greeting: ['Family greeting', 'inputGreeting', 300], tagline: ['Invitation message', 'inputTagline', 300],
  dressCode: ['Dress code', 'inputDressCode', 120], dietaryNotes: ['Guest notes', 'inputDietaryNotes', 240]
});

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
    const text = value[key].replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
    if (!text) continue;
    if (key === 'eventDate' && !validEventDate(text)) continue;
    if (key === 'eventTime' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) continue;
    if (key === 'occasionType' && !['wedding', 'engagement', 'nikah', 'walima', 'reception', 'anniversary', 'other'].includes(text)) continue;
    if (key === 'rsvpPhone' && !/^\+?[\d ()-]{7,20}$/.test(text)) continue;
    if (key === 'mapUrl') {
      try {
        const url = new URL(text);
        if (url.protocol !== 'https:' || url.username || url.password || !['maps.app.goo.gl', 'goo.gl', 'maps.google.com', 'www.google.com', 'google.com'].includes(url.hostname)) continue;
      } catch { continue; }
    }
    fields[key] = text;
  }
  if (Array.isArray(value.itinerary)) {
    const events = value.itinerary.slice(0, 12).map(event => {
      const clean = {};
      for (const [key, max] of [['time', 60], ['title', 120], ['description', 240]]) {
        clean[key] = typeof event?.[key] === 'string' ? event[key].trim().slice(0, max) : '';
      }
      return clean;
    }).filter(event => event.title);
    if (events.length) fields.itinerary = events;
  }
  return fields;
}
