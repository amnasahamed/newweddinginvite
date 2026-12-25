// Older editor versions labelled every PM time as evening, including noon.
// Only repair the exact generated wording; preserve custom time descriptions.
export function normalizeInvitationTime(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/^AT (12|[1-4])(?::([0-5]\d))? IN THE EVENING$/i,
    (_, hour, minutes) => `AT ${hour}${minutes ? `:${minutes}` : ''} IN THE AFTERNOON`);
}

// Calendar date-only ranges have an exclusive end. Use UTC for date arithmetic
// so a local DST change cannot shift either day.
export function allDayRange(date) {
  const start = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== date) return null;
  const compact = day => day.toISOString().slice(0, 10).replaceAll('-', '');
  return [compact(start), compact(new Date(start.getTime() + 86400000))];
}
