/** The names of Windows, each with that of Temporal. */
export type Zones = Readonly<Record<string, string>>;
// Most layers have no other name of Windows.
const USUAL: Zones = { UTC: 'Etc/UTC' };

const nameOf = (reference: unknown): unknown => {
  const { timeZone, timeZoneIANA } = (reference ?? {}) as Record<string, unknown>;
  return timeZoneIANA ?? timeZone;
};
/** Those that the names of a layer ask for. The whole table comes on demand: it may fail. */
export async function zonesFor(references: readonly unknown[]): Promise<Zones> {
  const isOther = (name: unknown) =>
    typeof name === 'string' && !name.includes('/') && !Object.hasOwn(USUAL, name);
  if (!references.map(nameOf).some(isOther)) return USUAL;
  return (await import('./windows-zones.json', { with: { type: 'json' } })).default;
}

/**
 * Time zone of the dates of a layer, for Temporal. ArcGIS names it as Windows does, or null for UTC.
 * Without summer time, the zone becomes its fixed standard offset. Null: a name we do not know.
 */
export function layerTimeZone(reference: unknown, zones = USUAL): string | null {
  if (reference === null || reference === undefined) return 'UTC';
  const name = nameOf(reference);
  if (typeof name !== 'string') return null;
  const zone = Object.hasOwn(zones, name) ? (zones[name] as string) : name;
  try {
    const offsets = ['2026-01-01T12:00Z', '2026-07-01T12:00Z'].map(
      (moment) => Temporal.Instant.from(moment).toZonedDateTimeISO(zone).offset,
    );
    const { respectsDaylightSaving } = reference as Record<string, unknown>;
    // Equal offsets do not make the zone a fixed one: it may have had summer time in the past.
    if (respectsDaylightSaving !== false || zone === 'Etc/UTC') return zone;
    return offsets.toSorted((a, b) => Number(a.replace(':', '')) - Number(b.replace(':', '')))[0] ?? null;
  } catch {
    return null;
  }
}
