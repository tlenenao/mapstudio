import { expect, test } from 'vitest';
import { layerTimeZone } from './time-zone.ts';
import { zonesFor } from './zones.ts';

test.each<[unknown, string | null]>([
  [null, 'UTC'],
  [undefined, 'UTC'],
  [{ timeZone: 'UTC', respectsDaylightSaving: false }, 'Etc/UTC'],
  [{ timeZone: 'W. Europe Standard Time', respectsDaylightSaving: true }, 'Europe/Berlin'],
  [{ timeZone: 'W. Europe Standard Time', respectsDaylightSaving: false }, '+01:00'],
  [{ timeZone: 'Eastern Standard Time', respectsDaylightSaving: false }, '-05:00'],
  [{ timeZone: 'Any name', timeZoneIANA: 'Asia/Tokyo' }, 'Asia/Tokyo'],
  // South of the equator, summer time is in January.
  [{ timeZone: 'AUS Eastern Standard Time', respectsDaylightSaving: false }, '+10:00'],
  // Both had summer time in the past, which such a layer never applied.
  [{ timeZone: 'E. South America Standard Time', respectsDaylightSaving: false }, '-03:00'],
  [{ timeZone: 'Tokyo Standard Time', respectsDaylightSaving: false }, '+09:00'],
  [{ timeZone: 'Imaginary Standard Time' }, null],
  [{ timeZone: 'constructor' }, null],
  [{ timeZone: null, timeZoneIANA: null }, null],
  [{ timeZone: { toString: 1 } }, null],
  [{}, null],
  ['UTC', null],
])('%j', async (reference, expected) => {
  expect(layerTimeZone(reference, await zonesFor([null, reference]))).toBe(expected);
});
