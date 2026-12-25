import { beforeAll, expect, test } from 'vitest';
import { describeChart as describeInput, describeKpi } from './describe.ts';
import { inputOf, prepareCharts } from './registry.ts';
import { byMonth, groups, masked, resultOf, ZONES } from './testing/index.ts';

beforeAll(() => prepareCharts(['bar']));
const describeChart = (kind: Parameters<typeof describeInput>[0], result: ReturnType<typeof resultOf>) =>
  describeInput(kind, inputOf(result));

test('key figure', () => {
  const compared = resultOf({ compare: 'previous-period', previousTotal: 200 });
  expect(describeKpi('Réparations', compared)).toBe(
    'Réparations : 240, année 2024. Hausse de 20\u202f% par rapport à la période précédente.',
  );
  expect(
    describeKpi('Taux', {
      ...compared,
      additivity: 'ratio',
      unit: '%',
      total: 5.2,
      previousTotal: 6.7,
      decimals: 1,
      compare: 'previous-year',
    }),
  ).toBe(
    'Taux : 5,2\u202f%, année 2024. Baisse de 1,5\u00a0point par rapport à la même période de l’année précédente.',
  );
  expect(describeKpi('Réparations', { ...compared, previousTotal: 240 })).toBe(
    'Réparations : 240, année 2024. Stable par rapport à la période précédente.',
  );
  expect(describeKpi('', { ...compared, previousTotal: null })).toBe('Réparations : 240, année 2024.');
  expect(describeKpi('Réparations', resultOf({ total: null }))).toBe(
    'Réparations, année 2024. Aucune donnée pour cette période.',
  );
});
test('a masked total gives neither a figure nor a change', () => {
  const hidden = resultOf({ total: null, totalMasked: true, compare: 'previous-period', previousTotal: 200 });
  expect(describeKpi('Réparations', hidden)).toBe('Réparations, année 2024. Donnée protégée.');
  expect(describeChart('bar', hidden)).toBe(
    'Graphique en barres. Réparations par zone, année 2024. Donnée protégée.',
  );
});
test('chart: "Non renseigné" is neither a value, nor the lowest, but is said', () => {
  expect(describeChart('bar', resultOf())).toBe(
    'Graphique en barres. Réparations par zone, année 2024, 6 valeurs. Maximum : Indigo, 51. Minimum : Amber, 29. Non renseigné : 6. Total : 240.',
  );
});
test('equal values: the one named is not alone', () => {
  const text = (...values: number[]) => describeChart('bar', resultOf({ points: groups(...values) }));
  expect(text(51, 51, 12)).toContain('Maximum : Zone 0, 51 (à égalité). Minimum : Zone 2, 12. ');
  expect(text(51, 0, 0)).toContain('Maximum : Zone 0, 51. Minimum : Zone 1, 0 (à égalité). ');
});
test('"Autres" may hold the highest value of an average, and holds the lowest', () => {
  const points = [...ZONES.slice(0, 3), { key: '__others__', label: 'Autres', value: 107 }];
  expect(describeChart('bar', resultOf({ points }))).toBe(
    'Graphique en barres. Réparations par zone, année 2024, 3 valeurs. Maximum affiché : Indigo, 51. Autres : 107. Total : 240.',
  );
  const hidden = [...ZONES.slice(0, 3), { ...masked('__others__'), label: 'Autres' }];
  expect(describeChart('bar', resultOf({ points: hidden }))).not.toContain('Minimum');
});
test.each([
  ['__none__', 'Non renseigné'],
  ['__others__', 'Autres'],
])('%s without a value is drawn, so it is said', (key, label) => {
  const points = [...groups(20, 40), { key, label, value: null }];
  expect(describeChart('bar', resultOf({ points }))).toContain(' 1 valeur non disponible.');
});
test('periods, an average, a comparison', () => {
  expect(
    describeChart('line', byMonth([26, 22, null, 32], { total: 12.5, decimals: 1, additivity: 'ratio' })),
  ).toBe(
    'Courbe. Réparations par mois, année 2024, 3 valeurs. Maximum : avril 2020, 32,0. Minimum : février 2020, 22,0. 1 valeur non disponible. Ensemble : 12,5.',
  );
  const points = groups(4, 6).map((point) => ({ ...point, previous: 5 }));
  expect(describeChart('grouped-bar', resultOf({ points, total: 10, compare: 'previous-year' }))).toContain(
    'Réparations par zone, année 2024, par rapport à la même période de l’année précédente, 2 valeurs.',
  );
});
test('one masked value: no total, which would give it by subtraction', () => {
  const points = [...groups(20, 40), masked('G9')];
  expect(describeChart('bar', resultOf({ points, total: 67 }))).toBe(
    'Graphique en barres. Réparations par zone, année 2024, 2 valeurs. Maximum affiché : Zone 1, 40. Minimum affiché : Zone 0, 20. 1 valeur protégée.',
  );
  const two = resultOf({ points: [...points, masked('G8')], total: 90 });
  expect(describeChart('bar', two)).toContain('2 valeurs protégées. Total : 90.');
});
test('no problem of the drawing is hidden', () => {
  expect(describeChart('donut', resultOf())).toMatch(/Trop de parts pour cette forme de graphique\.$/);
  expect(describeChart('bar', resultOf({ points: [], total: null }))).toMatch(
    /Aucune donnée pour cette période\.$/,
  );
});
test('stays within a text alternative, whatever the names', () => {
  const long = `NOM\u0000\u202e ${'très long '.repeat(500)}`;
  const points = groups(1, 2, 3).map((point) => ({ ...point, label: long }));
  const result = resultOf({
    name: long,
    unit: long,
    points,
    grouping: { kind: 'dimension', dimension: 'zone', name: long },
  });
  for (const text of [describeChart('bar', result), describeKpi(long, result)]) {
    expect(text.length).toBeLessThan(2000);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: what must not be there
    expect(text).not.toMatch(/[\u0000-\u001f\u202e]/);
  }
});
test('without a date, no period is named', () => {
  const result = { ...resultOf(), period: null };
  expect(describeKpi('Réparations', result)).toBe('Réparations : 240.');
  expect(describeChart('bar', result)).toContain('Réparations par zone, 6 valeurs.');
  expect(describeChart('bar', { ...result, points: [], total: null })).toMatch(/ Aucune donnée\.$/);
});
