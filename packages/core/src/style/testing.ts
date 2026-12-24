// Invented layers of repair workshops, for the tests of maps.
import type { LayerFacts } from '../map/index.ts';

const number = (name: string, alias: string) => ({ name, alias, kind: 'number' as const });
export const ZONES: LayerFacts = {
  key: 'zones',
  url: 'https://gis.example/server/rest/services/zones/FeatureServer/0',
  title: 'Zones',
  geometry: 'polygon',
  fields: [
    { name: 'name', alias: 'Nom', kind: 'text' },
    { name: 'opened', alias: 'Ouverture', kind: 'date' },
    number('repairs', 'Réparations'),
    number('rate', 'Part des réparations réussies'),
    number('cost', 'Coût moyen'),
    number('people', 'Population'),
  ],
  nameField: 'name',
  sublayers: [],
  problem: null,
};
export const POINTS: LayerFacts = { ...ZONES, key: 'workshops', title: 'Ateliers', geometry: 'point' };
export const LINES: LayerFacts = { ...ZONES, key: 'rounds', title: 'Tournées', geometry: 'line' };

const RATIOS: Record<string, boolean> = { repairs: false, people: false, rate: true, cost: true };
/** What the catalogue says of these fields. */
export const isRatio = (field: string): boolean | null =>
  Object.hasOwn(RATIOS, field) ? (RATIOS[field] as boolean) : null;

/** Numbers from 0 to 1 that only depend on the seed. */
export function randomOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}
