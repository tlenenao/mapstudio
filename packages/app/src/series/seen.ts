// In this browser only: what the person has looked at approves nothing, and nobody else is told.
const keyOf = (series: string) => `mapstudio-seen-${series}`;

/** The infographics of a series that were opened from its board. */
export function readSeen(series: string, storage: () => Storage = () => localStorage): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(storage().getItem(keyOf(series)) ?? '[]');
    return new Set(Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}
/** A browser that keeps nothing only loses the mark. */
export function markSeen(series: string, id: string, storage: () => Storage = () => localStorage): void {
  try {
    storage().setItem(keyOf(series), JSON.stringify([...readSeen(series, storage), id]));
  } catch {}
}
