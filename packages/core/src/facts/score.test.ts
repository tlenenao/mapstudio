import { expect, test } from 'vitest';
import { groups } from '../charts/testing/index.ts';
import { factsOf } from './facts.ts';
import { type Angle, scoreOf } from './score.ts';
import { inputOf, kindsOf, months, random, randomInput } from './testing/index.ts';

const change = (total: number, changes: Parameters<typeof inputOf>[0] = {}) =>
  inputOf({ points: [], total, previousTotal: 100, compare: 'previous-year', ...changes });
const scoreFor = (...args: Parameters<typeof change>) => factsOf([change(...args)], 'change')[0]?.score;

test('half for the size, 0.3 for how sure it is, 0.2 for the angle', () => {
  expect(scoreFor(125)).toBeCloseTo(1);
  expect(scoreFor(300)).toBeCloseTo(1);
  expect(scoreFor(110)).toBeCloseTo(0.5 * 0.4 + 0.3 + 0.2);
  expect(scoreFor(90)).toBeCloseTo(0.5 * 0.4 + 0.3 + 0.2);
  // Ten points, not ten percent of something.
  expect(scoreFor(110, { unit: '%', additivity: 'ratio' })).toBeCloseTo(0.5 * 0.4 + 0.3 + 0.2);
});
test('less sure when it is provisional, or when a count is small', () => {
  expect(scoreFor(125, { provisional: true })).toBeCloseTo(1 - 0.3 * 0.4);
  expect(scoreFor(36, { previousTotal: 29 })).toBeCloseTo(0.5 * (7 / 29 / 0.25) + 0.3 * 0.7 + 0.2);
  expect(scoreFor(36, { previousTotal: 30 })).toBeCloseTo(0.5 * 0.8 + 0.3 + 0.2);
  // An average is not a count.
  expect(scoreFor(5, { previousTotal: 4, unit: 'j', additivity: 'ratio' })).toBeCloseTo(1);
});
test.each([
  ['change', 0.25],
  ['gap', 0.25],
  ['trend', 0.1],
  ['rank', 1],
  ['share', 0.5],
  ['record', 12],
  ['concentration', 1],
] as const)('%s: the size counts up to %d', (kind, full) => {
  const score = (size: number) => scoreOf({ kind, provisional: false }, size, false, 'overview');
  expect(score(full) - score(0)).toBeCloseTo(0.5);
  expect(score(-full)).toBe(score(full));
  expect(score(full * 2)).toBe(score(full));
  expect(score(full / 2) - score(0)).toBeCloseTo(0.25);
});
test.each<[Angle, string]>([
  ['change', 'change'],
  ['ranking', 'rank'],
  ['comparison', 'gap'],
])('%s puts %s first', (angle, kind) => {
  // With an entity, the total is that of its peers: neither change nor gap.
  const self = kind === 'rank' ? 'G0' : null;
  const input = inputOf({
    additivity: 'ratio',
    unit: 'j',
    points: groups(90, 60, 50, 40, 30),
    self,
    total: 60,
    previousTotal: 40,
    reference: { label: 'Ensemble', result: inputOf({ additivity: 'ratio', unit: 'j', total: 40 }).result },
  });
  expect(factsOf([input], angle)[0]?.kind).toBe(kind);
});

test('a fact with a note under 0.25 is not given', () => {
  const still = (provisional: boolean) => factsOf([change(100, { provisional })], 'ranking');
  expect(kindsOf(still(false))).toEqual(['change']);
  expect(still(true)).toEqual([]);
});

// Five kinds for one indicator, all of them strong.
const strong = (indicator: string) =>
  inputOf({
    indicator,
    points: groups(500, 450, 100, 90, 80, 80),
    total: 1300,
    self: 'G0',
    trend: months([100, 200, 300, 400, 500], { indicator }),
  });
test('at most two facts of an indicator among the first five', () => {
  const alone = factsOf([strong('repairs@1')], 'overview');
  expect(alone).toHaveLength(2);
  const three = factsOf([strong('repairs@1'), strong('delays@1'), strong('visits@1')], 'overview');
  for (const indicator of ['repairs@1', 'delays@1', 'visits@1'])
    expect(three.slice(0, 5).filter((fact) => fact.indicator === indicator).length).toBeLessThanOrEqual(2);
  // The others come after, the best first.
  expect(three).toHaveLength(15);
  const rest = three.slice(5).map(({ score }) => score);
  expect(rest).toEqual(rest.toSorted((a, b) => b - a));
});
test('equal notes: the order of the kinds, then the identifier', () => {
  const both = ['b@1', 'a@1'].map((indicator) =>
    change(200, { indicator, trend: months([100, 200, 300], { indicator }) }),
  );
  const facts = factsOf(both, 'change');
  expect(facts.map(({ kind, indicator }) => [kind, indicator])).toEqual([
    ['change', 'a@1'],
    ['change', 'b@1'],
    ['trend', 'a@1'],
    ['trend', 'b@1'],
  ]);
  expect(new Set(facts.map(({ score }) => score)).size).toBe(1);
});
test('equal notes: a trend comes before a record', () => {
  const trend = months(Array.from({ length: 13 }, (_, i) => 100 * 1.3 ** i));
  const facts = factsOf([inputOf({ points: [], trend })], 'reference');
  expect(kindsOf(facts)).toEqual(['trend', 'record']);
  expect(facts[0]?.score).toBe(facts[1]?.score);
});
test('two blocks with the same trend say it once, whatever their own periods', () => {
  const trend = months([100, 200, 300]);
  const block = (from: string) => inputOf({ points: [], trend, period: { from, to: '2020-03-31' } });
  expect(factsOf([block('2020-01-01'), block('2020-03-01')], 'change')).toHaveLength(1);
});
test('two blocks with the same data say it once, and identifiers are unique', () => {
  expect(factsOf([change(125), change(125)], 'change')).toHaveLength(1);
  const entities = [change(125, { entity: 'A' }), change(125, { entity: 'B' })];
  expect(factsOf(entities, 'change')).toHaveLength(2);
  // The best of the two, at its place.
  const between = change(110, { indicator: 'delays@1' });
  const facts = factsOf([change(101), between, change(125)], 'change');
  expect(facts.map(({ indicator }) => indicator)).toEqual(['repairs@1', 'delays@1']);
  const periods = [change(125), change(125, { compare: 'previous-period' })];
  expect(factsOf(periods, 'change')).toHaveLength(2);
  const before = { from: '2023-01-01', to: '2023-12-31' };
  expect(factsOf([change(125), change(125, { period: before })], 'change')).toHaveLength(2);
  const by = (dimension: string) =>
    inputOf({ points: groups(200, 40), grouping: { kind: 'dimension', dimension, name: '' } });
  expect(factsOf([by('zone'), by('outcome')], 'ranking')).toHaveLength(2);
});

test('the order of the inputs does not count', () => {
  // The last two have the same notes, but not the same values.
  const inputs = [
    ...Array.from({ length: 12 }, (_, i) => {
      const input = randomInput(i + 1);
      return { ...input, result: { ...input.result, indicator: `repairs-${i % 4}@1` } };
    }),
    change(200, { entity: 'A' }),
    change(300, { entity: 'B' }),
  ];
  const expected = factsOf(inputs, 'overview');
  expect(expected.length).toBeGreaterThan(5);
  const { next } = random(7);
  for (let turn = 0; turn < 100; turn++) {
    for (let i = inputs.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [inputs[i], inputs[j]] = [inputs[j] as (typeof inputs)[number], inputs[i] as (typeof inputs)[number]];
    }
    expect(factsOf(inputs, 'overview')).toEqual(expected);
  }
});
test('twenty results of a thousand points', () => {
  const values = Array.from({ length: 1000 }, (_, i) => i);
  const inputs = Array.from({ length: 20 }, (_, i) =>
    inputOf({ indicator: `repairs-${i}@1`, points: groups(...values), total: 499_500, self: 'G999' }),
  );
  expect(factsOf(inputs, 'ranking')).toHaveLength(40);
});

test('a count has no trend when one of its values is below 30', () => {
  const kinds = (values: number[], changes = {}) => {
    const result = months(values, changes);
    return kindsOf(factsOf([inputOf({ ...{ points: [], trend: result }, ...changes })], 'reference'));
  };
  expect(kinds([1, 1, 1, 0, 0])).not.toContain('trend');
  expect(kinds([60, 50, 40, 35, 29])).not.toContain('trend');
  expect(kinds([60, 50, 40, 35, 30])).toContain('trend');
  // An average is not a count.
  expect(kinds([5, 4, 3, 2, 1], { additivity: 'ratio' })).toContain('trend');
});
