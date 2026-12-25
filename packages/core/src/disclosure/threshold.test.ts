import { expect, test } from 'vitest';
import type { Indicator } from '../schema/index.ts';
import { withPageThreshold } from './threshold.ts';

const REPAIRS: Indicator = {
  ...{ id: 'repairs', version: 1, subject: 'workshop', name: 'Réparations' },
  ...{ definition: 'Nombre de réparations.', keywords: [], icon: null, updateEvery: null },
  source: { layerUrl: 'https://portal.example/repairs/0', label: 'Atelier' },
  measure: { kind: 'count' },
  ...{ date: null, entityFields: {}, dimensions: [], references: [], sentence: null },
  ...{ unit: '', decimals: 0, additivity: 'sum', direction: 'neutral', disclosureThreshold: 5 },
};
const LAYER = 'https://portal.example/server/rest/services/Repairs/FeatureServer/0';
const OTHER = 'https://portal.example/server/rest/services/Bikes/FeatureServer/0';
const at = (layerUrl: string, disclosureThreshold: number | null, changes: Partial<Indicator> = {}) => ({
  ...REPAIRS,
  source: { layerUrl, label: 'Atelier' },
  disclosureThreshold,
  ...changes,
});
const plain = (indicator: Indicator) => ({ indicator, spread: false });
const thresholds = (...page: Indicator[]) =>
  withPageThreshold(page.map(plain)).map(({ disclosureThreshold }) => disclosureThreshold);

test('the highest threshold of a layer holds for all that read it, whatever their conditions', () => {
  const page = [at(LAYER, null), at(LAYER, 5), at(LAYER, 11, { where: "kind = 'x'" }), at(OTHER, 3)];
  expect(thresholds(...page)).toEqual([11, 11, 11, 3]);
});

test('nothing changes without any threshold, nor where it is already the one of the page', () => {
  const page = [REPAIRS, at(OTHER, null), at(LAYER, 5), at(LAYER, 5)];
  const after = withPageThreshold(page.map(plain));
  for (const [i, one] of page.entries()) expect(after[i]).toBe(one);
});

test('a layer has one name, however its address is written', () => {
  const written = [
    'http://PORTAL.example/server/rest/services/repairs/FeatureServer/0/',
    'https://portal.example:443//server/rest/services/Repairs/MapServer/00',
  ];
  for (const url of written) expect(thresholds(at(LAYER, 5), at(url, null)), url).toEqual([5, 5]);
  for (const url of [LAYER.replace(/0$/, '1'), `${OTHER}/0`, 'https://portal.example/repairs/0'])
    expect(thresholds(at(LAYER, 5), at(url, null)), url).toEqual([5, null]);
  // One that cannot be read is only itself.
  const own = 'https://portal.example/repairs/0';
  expect(thresholds(at(own, 5), at(`${own}/`, null), at('https://portal.example/repairs/1', null))).toEqual([
    ...[5, 5, null],
  ]);
});

test('a reference reads its own layer, with the threshold of the indicator', () => {
  const reference = { id: 'all', label: 'Tout', level: null, source: { layerUrl: OTHER, label: 'Vélos' } };
  const beside = at(LAYER, null, { references: [reference] });
  // From one layer to the other, in both directions.
  expect(thresholds(at(LAYER, 5), beside, at(OTHER, null))).toEqual([5, 5, 5]);
  expect(thresholds(at(OTHER, 7), beside, at(LAYER, 5))).toEqual([7, 7, 7]);
  expect(thresholds(at(OTHER, 7), at(LAYER, 5))).toEqual([7, 5]);
});

test('a spread asks for 7 rows, and then so does all that reads its layer', () => {
  const page = (own: number | null, beside: number | null) =>
    withPageThreshold([
      plain(at(LAYER, own)),
      { indicator: at(LAYER, beside), spread: true },
      plain(at(OTHER, 3)),
    ]).map(({ disclosureThreshold }) => disclosureThreshold);
  expect(page(5, null)).toEqual([7, 7, 3]);
  expect(page(null, 3)).toEqual([7, 7, 3]);
  expect(page(11, 5)).toEqual([11, 11, 3]);
  // Nothing is hidden on a layer without any threshold.
  expect(page(null, null)).toEqual([null, null, 3]);
});
