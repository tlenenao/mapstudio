import type { Indicator, Subject } from '@mapstudio/core';
import {
  drawn,
  FAILURE_RATE,
  type LayerRow,
  LOCATED,
  PARTS,
  SECTOR_ROWS,
  SECTORS,
  WAIT_TIME,
  ZONE_ROWS,
  ZONES,
} from '@mapstudio/data/testing';
import type { Portal } from './portal.ts';

/** An invented workshop, with the repairs of the 24 months before this one. */
const SHARES = { Z01: 21, Z02: 34, Z03: 9, Z04: 17, Z05: 26, Z06: 13 };
function repairs(end: Date): LayerRow[] {
  const rows: LayerRow[] = [];
  let state = 1;
  const next = (limit: number) => {
    state = (state * 48271) % 2147483647;
    return state % limit;
  };
  const first = end.getUTCMonth() - 24;
  for (let month = 0; month < 24; month++)
    for (const [zone, share] of Object.entries(SHARES)) {
      const home = ZONE_ROWS.find(({ code }) => code === zone);
      // More in spring, and more from one year to the next.
      const season = 1 + 0.35 * Math.sin(((first + month - 2) / 6) * Math.PI);
      const count = Math.round((share * season * (100 + 1.2 * month)) / 200);
      for (let i = 0; i < count; i++) {
        const draw = next(100);
        rows.push({
          OBJECTID: rows.length + 1,
          ...{ zone_code: zone, zone_name: home?.name ?? null, sector_code: home?.sector_code ?? null },
          outcome: draw < 71 ? 'Réparé' : draw < 90 ? 'Remplacé' : 'Échec',
          ...{ parts: next(4), wait_min: 8 + next(20) + month / 6 },
          repaired_on: Date.UTC(end.getUTCFullYear(), first + month, 1 + next(28), 11),
        });
      }
    }
  return rows;
}
const located = { entityFields: LOCATED.entityFields, dimensions: LOCATED.dimensions };
const INDICATORS: Indicator[] = [
  { ...LOCATED, icon: 'wrench' },
  { ...PARTS, ...located },
  { ...WAIT_TIME, ...located, references: LOCATED.references },
  {
    ...{ ...FAILURE_RATE, ...located, references: LOCATED.references },
    measure: {
      ...{ kind: 'rate', numerator: { kind: 'count', where: "outcome = 'Échec'" } },
      ...{ denominator: { kind: 'count' }, per: 100 },
    },
  },
];
const subject = (id: string, name: string, description: string, icon: string | null): Subject => ({
  ...{ id, version: 1, name, description, icon },
});
export const WORKSHOP = 'workshop';
const SUBJECTS = [
  subject(WORKSHOP, 'Atelier vélo', 'Les réparations, les pièces changées et l’attente.', 'wrench'),
  subject('library', 'Bibliothèque', 'Les livres empruntés et les visites.', 'book-open'),
  subject('garden', 'Jardin partagé', '', null),
  subject('empty', 'Sans indicateur', '', null),
];
/** Without a date, that of the clock of the tests. */
export function openWorkshop(portal: Portal, now = new Date('2026-01-15')): void {
  portal.indicators = [
    ...INDICATORS,
    { ...LOCATED, id: 'loans', name: 'Emprunts', subject: 'library' },
    { ...LOCATED, id: 'plots', name: 'Parcelles', subject: 'garden', date: null },
  ];
  portal.settings = () => ({
    ...{ subjects: SUBJECTS, zonings: [{ ...ZONES, hasShapes: true }, SECTORS] },
    projection: 3035,
    ...{ licences: [{ id: 'open', name: 'Licence Exemple' }], defaultLicence: 'open' },
  });
  portal.tables = {
    [LOCATED.source.layerUrl]: repairs(now),
    [ZONES.source.layerUrl]: drawn(ZONE_ROWS),
    [SECTORS.source.layerUrl]: SECTOR_ROWS,
  };
}
