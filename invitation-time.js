// Older editor versions labelled every PM time as evening, including noon.
// Only repair the exact generated wording; preserve custom time descriptions.
export function normalizeInvitationTime(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/^AT (12|[1-4])(?::([0-5]\d))? IN THE EVENING$/i,
    (_, hour, minutes) => `AT ${hour}${minutes ? `:${minutes}` : ''} IN THE AFTERNOON`);
}
