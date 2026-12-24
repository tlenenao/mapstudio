import windowsZones from './windows-zones.json' with { type: 'json' };

/**
 * Time zone of the dates of a layer, for Temporal. ArcGIS names it as Windows does, or null for UTC.
 * Without summer time, the zone becomes its fixed standard offset. Null: a name we do not know.
 */
export function layerTimeZone(reference: unknown): string | null {
  if (reference === null || reference === undefined) return 'UTC';
  const { timeZone, timeZoneIANA, respectsDaylightSaving } = reference as Record<string, unknown>;
  const name = timeZoneIANA ?? timeZone;
  if (typeof name !== 'string') return null;
  const zone = Object.hasOwn(windowsZones, name) ? windowsZones[name as keyof typeof windowsZones] : name;
  try {
    const offsets = ['2026-01-01T12:00Z', '2026-07-01T12:00Z'].map(
      (moment) => Temporal.Instant.from(moment).toZonedDateTimeISO(zone).offset,
    );
    // Equal offsets do not make the zone a fixed one: it may have had summer time in the past.
    if (respectsDaylightSaving !== false || zone === 'Etc/UTC') return zone;
    return offsets.toSorted((a, b) => Number(a.replace(':', '')) - Number(b.replace(':', '')))[0] ?? null;
  } catch {
    return null;
  }
}
