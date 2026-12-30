import { expect, test } from 'vitest';
import type { Indicator } from '../schema/index.ts';
import { floorOf, isGuarded, mayWriteOn, ofFewRows, thresholdsOf, withPageThreshold } from './threshold.ts';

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
  withPageThreshold(page.map(plain), []).map(({ disclosureThreshold }) => disclosureThreshold);

test('a layer is guarded by any threshold of its service', () => {
  const published = [{ layer: LAYER, threshold: 5 }];
  expect(isGuarded(LAYER, published)).toBe(true);
  expect(isGuarded(LAYER.replace('Feature', 'Map').replace('https', 'http'), published)).toBe(true);
  // The whole service holds the layer.
  expect(isGuarded(LAYER.slice(0, -2), published)).toBe(true);
  // Another layer of the service may show the same rows, and that of maps may number them in another way.
  expect(isGuarded(LAYER.replace(/0$/, '3'), published)).toBe(true);
  expect(isGuarded(LAYER.replace(/Repairs.*/, 'REPAIRS/mapserver/3'), published)).toBe(true);
  expect(isGuarded(OTHER, published)).toBe(false);
  // One that nobody can read may be any of them.
  expect(isGuarded(OTHER, [{ layer: '', threshold: 5 }])).toBe(true);
  expect(isGuarded('', published)).toBe(true);
});
test('an author writes a statistic on the layer of an offered indicator without a threshold, and on no other', () => {
  const offered = [at(LAYER, null), at(OTHER, null)];
  expect(mayWriteOn(OTHER, offered, [])).toBe(true);
  expect(mayWriteOn(OTHER, [], [])).toBe(false);
  // Not even another writing of its address: the panel copies it.
  for (const url of [OTHER.replace('Feature', 'Map'), OTHER.replace(/0$/, '1'), `${OTHER}/`, '', 'x'])
    expect(mayWriteOn(url, offered, []), url).toBe(false);
  expect(mayWriteOn(OTHER, [at(OTHER, 5)], [])).toBe(false);
  expect(mayWriteOn(LAYER, offered, [{ layer: LAYER.replace(/0$/, '7'), threshold: 5 }])).toBe(false);
});
test('a filter, a least, a greatest and a deviation are of few rows: none in a service with a threshold', () => {
  const published = [{ layer: LAYER.replace(/0$/, '7'), threshold: 5 }];
  const filter = { match: 'all' as const, groups: [] };
  const least = { kind: 'min', field: 'price' } as const;
  const rate = { kind: 'rate', numerator: least, denominator: { kind: 'count' }, per: 1 } as const;
  const all = { id: 'all', label: 'Tout', level: null, source: { layerUrl: LAYER, label: 'Atelier' } };
  expect(ofFewRows(at(LAYER, null), null, published)).toBeNull();
  expect(ofFewRows(at(LAYER, null), filter, published)).toBe('filter');
  for (const measure of [least, { ...least, kind: 'max' }, { ...least, kind: 'stddev' }, rate] as const) {
    expect(ofFewRows(at(LAYER, null, { measure }), null, published)).toBe('measure');
    expect(ofFewRows(at(OTHER, null, { measure, references: [all] }), null, published)).toBe('measure');
    expect(ofFewRows(at(OTHER, null, { measure }), filter, published)).toBeNull();
  }
});
test('a statistic of the author hides as much as the strictest indicator, and never less than five rows', () => {
  expect(floorOf([])).toBe(5);
  expect(floorOf([{ layer: LAYER, threshold: 3 }])).toBe(5);
  expect(floorOf([{ layer: LAYER, threshold: 11 }])).toBe(11);
});

test('the highest threshold of a layer holds for all that read it, whatever their conditions', () => {
  const page = [at(LAYER, null), at(LAYER, 5), at(LAYER, 11, { where: "kind = 'x'" }), at(OTHER, 3)];
  expect(thresholds(...page)).toEqual([11, 11, 11, 3]);
});

test('nothing changes without any threshold, nor where it is already the one of the page', () => {
  const page = [REPAIRS, at(OTHER, null), at(LAYER, 5), at(LAYER, 5)];
  const after = withPageThreshold(page.map(plain), []);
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
    withPageThreshold(
      [plain(at(LAYER, own)), { indicator: at(LAYER, beside), spread: true }, plain(at(OTHER, 3))],
      [],
    ).map(({ disclosureThreshold }) => disclosureThreshold);
  expect(page(5, null)).toEqual([7, 7, 3]);
  expect(page(null, 3)).toEqual([7, 7, 3]);
  expect(page(11, 5)).toEqual([11, 11, 3]);
  // Nothing is hidden on a layer without any threshold.
  expect(page(null, null)).toEqual([null, null, 3]);
});

test.each([
  [5, 11, 11],
  [11, 5, 11],
  [null, 5, 5],
  [5, null, 5],
  [null, null, null],
])('a version with the threshold %s, the last one with %s: %s applies', (asked, latest, applied) => {
  const published = thresholdsOf([at(LAYER, asked), at(LAYER, latest, { version: 2 })]);
  const [read] = withPageThreshold([plain(at(LAYER, asked))], published);
  expect(read?.disclosureThreshold).toBe(applied);
});

test('a threshold whose layer cannot be read may be that of any layer', () => {
  const applied = (content: unknown) =>
    withPageThreshold([plain(at(LAYER, 5))], thresholdsOf([at(LAYER, 5), content]))[0]?.disclosureThreshold;
  for (const source of [undefined, null, 'x', { url: LAYER }])
    expect(applied({ id: 'repairs', source, disclosureThreshold: 11 })).toBe(11);
  // What is no threshold changes nothing.
  for (const disclosureThreshold of [null, undefined])
    expect(applied({ id: 'repairs', disclosureThreshold })).toBe(5);
});
test('a threshold that cannot be read closes its layer', () => {
  const source = { layerUrl: OTHER };
  for (const disclosureThreshold of ['5', 'beaucoup', undefined, 5.5, 0, -3, [5], {}]) {
    const published = thresholdsOf([at(LAYER, 5), { id: 'broken', source, disclosureThreshold }]);
    const [other, layer] = [OTHER, LAYER].map(
      (url) => withPageThreshold([plain(at(url, null))], published)[0]?.disclosureThreshold,
    );
    expect(other, JSON.stringify(disclosureThreshold)).toBeGreaterThan(1e9);
    expect(layer).toBe(5);
  }
  const [any] = withPageThreshold([plain(at(LAYER, 5))], thresholdsOf([{ disclosureThreshold: '5' }]));
  expect(any?.disclosureThreshold).toBeGreaterThan(1e9);
});

test('the thresholds of the catalogue: every version counts, and what cannot be read otherwise', () => {
  const reference = { id: 'all', label: 'Tout', level: null, source: { layerUrl: OTHER, label: 'Vélos' } };
  const far = 'https://portal.example/server/rest/services/Far/FeatureServer/0';
  const published = thresholdsOf([
    at(LAYER, 11),
    // Lowered since, then without any.
    at(LAYER, 5, { version: 2 }),
    at(LAYER.toUpperCase().replace('HTTPS', 'http'), null, { version: 3 }),
    at(LAYER, null, { id: 'linked', references: [reference] }),
    at(far, null),
    // Written by another version of the service.
    ...[{ source: { layerUrl: `${far}7` }, disclosureThreshold: 3, measure: 'new' }, null, {}],
  ]);
  expect(published.map(({ threshold }) => threshold)).toEqual([11, 11, 3]);
  const alone = (layerUrl: string, spread = false) =>
    withPageThreshold([{ indicator: at(layerUrl, null), spread }], published)[0]?.disclosureThreshold;
  expect([LAYER, OTHER, far, `${far}7`].map((url) => alone(url))).toEqual([11, 11, null, 3]);
  // Five percentiles ask for more, and nothing where nothing is protected.
  expect([alone(`${far}7`, true), alone(LAYER, true), alone(far, true)]).toEqual([7, 11, null]);
  // In doubt, it is protected: this may be any layer.
  expect(alone('https://portal.example/repairs/0')).toBe(11);
  // A lower one does not open the layer again.
  expect(withPageThreshold([plain(at(LAYER, 20)), plain(at(OTHER, 3))], published)).toMatchObject([
    ...[{ disclosureThreshold: 20 }, { disclosureThreshold: 11 }],
  ]);
});
