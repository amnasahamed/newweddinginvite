// Keep saved drafts, hosted invitations and the editor on the same limits.
export const MAX_GUEST_NOTES = 12;
export const NOTE_LENGTH = 240;

export const NOTE_ICONS = ['parking', 'food', 'accommodation', 'travel', 'accessibility', 'photography'];
export const TITLE_LENGTH = 60;

export function guestNotes(event) {
  const notes = Array.isArray(event?.guestNotes) ? event.guestNotes : [event?.dietaryNotes];
  return notes.slice(0, MAX_GUEST_NOTES)
    .map(note => {
      const body = typeof note === 'string' ? note : note?.text;
      const text = typeof body === 'string' ? body.trim().slice(0, NOTE_LENGTH) : '';
      const title = typeof note?.title === 'string' ? note.title.trim().slice(0, TITLE_LENGTH) : '';
      const icon = NOTE_ICONS.includes(note?.icon) ? note.icon : '';
      if (!text && !title) return null;
      return title || icon ? {title, icon, text} : text;
    })
    .filter(Boolean);
}

export function guestNoteEnabled(event) {
  return !guestNotes(event).length || event.showGuestNote === true;
}
