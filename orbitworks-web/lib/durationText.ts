// The one way a minute duration is shown to people (12/02): under an hour
// "45 min", exact hours "2 h", otherwise "5 h 41 min". Whole minutes
// (rounded); negatives count as 0. Settings inputs stay plain minutes.
// Pure - also used by plain-Node tests.
export function formatDurationMin(minutes: number): string {
  const total = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

// Same, from milliseconds.
export function formatDurationMs(ms: number): string {
  return formatDurationMin(ms / 60_000);
}
