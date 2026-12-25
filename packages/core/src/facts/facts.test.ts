import { expect, test } from 'vitest';
import { marksOf, partsOf } from '../charts/points.ts';
import { byMonth, groups, masked, resultOf } from '../charts/testing/index.ts';
import type { DataResult } from '../schema/index.ts';
import { candidatesOf, type FactInput, type FactKind, factsOf } from './facts.ts';
import { expectedOf, inputOf, kindsOf, months, plainOf, randomInput } from './testing/index.ts';

// Before the notes: a fact left out by its note, or by the others, is still there.
const found = (kind: FactKind, input: FactInput) =>
  candidatesOf(input).find(({ fact }) => fact.kind === kind)?.fact;
const number = (value: number, unit: string, decimals = 1) => ({ kind: 'number', value, unit, decimals });

test('a rise is bad news when the indicator should go down', () => {
  const [fact] = factsOf(
    [inputOf({ direction: 'down-is-good', compare: 'previous-year', total: 24, previousTotal: 20 })],
    'change',
  );
  expect(fact).toMatchObject({
    kind: 'change',
    word: 'up',
    sense: 'bad',
    values: { change: number(20, '%'), compared: { kind: 'name', text: 'previous-year' } },
  });
});
test.each([
  ['up-is-good', 24, 'good'],
  ['up-is-good', 16, 'bad'],
  ['down-is-good', 16, 'good'],
  ['neutral', 24, 'neutral'],
  ['up-is-good', 20, 'neutral'],
] as const)('%s, from 20 to %d: %s', (direction, total, sense) => {
  expect(found('change', inputOf({ direction, total, previousTotal: 20 }))?.sense).toBe(sense);
});
test.each<[string, Partial<DataResult>]>([
  ['the previous total is 0', { previousTotal: 0 }],
  ['the previous rate is 0', { previousTotal: 0, unit: '%', additivity: 'ratio' }],
  ['the previous total is null', { previousTotal: null }],
  ['there is no previous total', {}],
  ['the previous total is negative', { previousTotal: -20 }],
  ['the total is null', { total: null, previousTotal: 20 }],
  ['the total is masked', { total: null, totalMasked: true, previousTotal: 20 }],
  // The total minus the others would give it.
  ['one value is masked', { points: [...groups(100, 50), masked('9')], previousTotal: 200 }],
])('no change when %s', (_, changes) => {
  expect(found('change', inputOf(changes))).toBeUndefined();
});
test('no change and no gap when the result is about all the peers of an entity', () => {
  // The total is that of all of them, not that of the entity.
  const average = {
    ...rate,
    points: groups(50, 40, 30),
    previousTotal: 20,
    total: 24,
    reference: against(20),
  };
  const kinds = (self: string | null) =>
    kindsOf(candidatesOf(inputOf({ ...average, self })).map(({ fact }) => fact));
  expect(kinds(null)).toEqual(['change', 'gap']);
  expect(kinds('G1')).toEqual([]);
});
test('the word is "stable" when the change is written 0', () => {
  const rate = { unit: '%', additivity: 'ratio', decimals: 1 } as const;
  const still = found('change', inputOf({ ...rate, total: 12.01, previousTotal: 12.04 }));
  expect(still).toMatchObject({ word: 'stable', sense: 'neutral' });
  // Written "−0,2 %" beside the figure: the word says the same.
  expect(found('change', inputOf({ decimals: 1, total: 12.01, previousTotal: 12.04 }))?.word).toBe('down');
});
test('a rate changes by points', () => {
  const rate = inputOf({ unit: '%', additivity: 'ratio', total: 84, previousTotal: 80 });
  expect(found('change', rate)?.values.change).toEqual(number(4, 'point'));
});

const trendOf = (values: (number | null)[], changes: Partial<DataResult> = {}) =>
  found('trend', inputOf({ trend: months(values, changes) }));
test('a trend over the last five periods', () => {
  const fact = trendOf([90, 10, 12, 11, 15, 18]);
  expect(fact).toMatchObject({
    word: 'up',
    values: {
      periods: { kind: 'count', value: 5 },
      from: { kind: 'period', key: '2020-02' },
      to: { kind: 'period', key: '2020-06' },
    },
  });
  expect(fact?.values.pace).toMatchObject({ value: expect.closeTo((1.9 / 13.2) * 100, 9), unit: '%' });
  expect(trendOf([18, 15, 11])?.word).toBe('down');
});
test.each<[string, (number | null)[]]>([
  ['the values go up and down', [10, 18, 9, 17, 11]],
  ['one step back is half of the largest', [10, 14, 12, 16, 20]],
  ['there are two periods', [10, 20]],
  ['a period is missing', [10, 12, null, 15, 18]],
  ['every value is 0', [0, 0, 0, 0]],
  ['a value is negative', [-5, 0, 5, 10]],
])('no trend when %s', (_, values) => {
  expect(trendOf(values)).toBeUndefined();
});
test('no trend when a period or the total is masked', () => {
  const series = months([10, 12, 14, 16]);
  const points = series.points.map((point, i) => (i === 1 ? masked(point.key) : point));
  expect(found('trend', inputOf({ trend: { ...series, points } }))).toBeUndefined();
  expect(trendOf([10, 12, 14, 16], { total: null, totalMasked: true })).toBeUndefined();
  expect(found('trend', inputOf({ trend: resultOf({ points: groups(10, 12, 14) }) }))).toBeUndefined();
});
test('below 2 % for each period, the trend is stable', () => {
  expect(trendOf([100, 101, 102, 103])).toMatchObject({ word: 'stable', sense: 'neutral' });
  expect(trendOf([100, 103, 106, 109])?.word).toBe('up');
  // A step of 0 is not a step back.
  expect(trendOf([100, 100, 100, 100, 101])?.word).toBe('stable');
  // A sum of these would not be exactly 0.
  expect(trendOf([0.1, 0.1, 0.1, 0.1, 0.1])?.word).toBe('stable');
});
test('not stable when the values are far apart, by 5 % of the mean', () => {
  expect(trendOf([100, 100, 100, 100, 109])).toBeUndefined();
  expect(trendOf([100, 101.5, 103, 104.5, 106])).toBeUndefined();
  expect(trendOf([97.5, 98, 100, 102, 102.5])).toBeUndefined();
  expect(trendOf([100, 100, 100, 100, 104])?.word).toBe('stable');
  // A rise is one, whatever the values.
  expect(trendOf([100, 103, 106, 109])?.word).toBe('up');
});

const recordOf = (values: (number | null)[], changes: Partial<DataResult> = {}) =>
  found('record', inputOf({ trend: months(values, changes) }));
test('the highest value for some periods', () => {
  expect(recordOf([50, 20, 10, 30, 40], { decimals: 2, unit: 'h' })).toMatchObject({
    word: 'highest',
    values: {
      value: number(40, 'h', 2),
      period: { kind: 'period', key: '2020-05' },
      periods: { kind: 'count', value: 3 },
    },
  });
  expect(recordOf([20, 10, 30, 40])?.values.periods).toEqual({ kind: 'count', value: 3 });
});
test.each<[string, (number | null)[]]>([
  ['only two periods are lower', [50, 10, 30, 40]],
  ['an equal value is near', [10, 10, 40, 20, 40]],
  ['the values are written the same', [39.9, 39.8, 40.01, 40.04, 40.1]],
  ['three periods are known', [10, 20, 30]],
  ['the last one is missing', [10, 20, 30, 40, null]],
  // "For at least three periods" would be a careful fact.
  ['a missing one ends the run', [null, 10, 20, 30, 40]],
])('no record when %s', (_, values) => {
  expect(recordOf(values)).toBeUndefined();
});
test('no record when a masked period ends the run, or when the total is masked', () => {
  const series = months([90, 10, 20, 30, 40]);
  const points = series.points.map((point, i) => (i === 0 ? masked(point.key) : point));
  expect(found('record', inputOf({ trend: series }))).toBeDefined();
  expect(found('record', inputOf({ trend: { ...series, points } }))).toBeUndefined();
  expect(recordOf([10, 20, 30, 40], { total: null, totalMasked: true })).toBeUndefined();
});

// What the queries of `packages/data` give for repairs of invented zones, with a threshold of 5.
const years = (values: (number | null)[], total: number | null, changes: Partial<DataResult> = {}) =>
  resultOf({
    grouping: { kind: 'time', unit: 'year' },
    period: { from: '2021-01-01', to: '2024-12-31' },
    points: values.map((value, i) => {
      const key = `${2021 + i}`;
      return value === null ? { ...masked(key), label: key } : { key, label: key, value };
    }),
    total,
    ...changes,
  });
const kindsIn = (input: FactInput) => kindsOf(candidatesOf(input).map(({ fact }) => fact));
test('the periods do not give a masked total', () => {
  // Two zones of 4 repairs in 2024: "the highest, 8" would give both.
  const trend = years([5, 6, 7, 8], 26);
  const points = [masked('A'), masked('B')];
  expect(kindsIn(inputOf({ points, total: null, totalMasked: true, trend }))).toEqual([]);
  expect(kindsIn(inputOf({ points: [...groups(9, 9), masked('A')], total: 22, trend }))).toEqual([]);
  expect(kindsIn(inputOf({ points: [], total: 8, trend }))).toEqual(['trend', 'record']);
});
test('the periods do not give a masked comparison', () => {
  // Two zones of 4 repairs in 2023: the pace over three years, whose other two are known, would give 8.
  const points = groups(60, 60).map((point) => ({ ...point, previous: null }));
  const changes = {
    points,
    total: 120,
    compare: 'previous-year',
    trend: years([20, 30, 8, 120], 178),
  } as const;
  expect(kindsIn(inputOf({ ...changes, previousTotal: null }))).toEqual([]);
  expect(kindsIn(inputOf({ ...changes, previousTotal: 8 }))).toEqual(['change', 'trend', 'record']);
});
test('a total does not give a masked period', () => {
  const period = { from: '2023-01-01', to: '2023-12-31' };
  const compared: Partial<DataResult> = {
    points: [],
    period,
    total: 50,
    previousTotal: 40,
    compare: 'previous-year',
  };
  // 3 repairs in 2021, 40 in 2022: 153 - 60 - 50, and "+25 %", would give the 3.
  expect(kindsIn(inputOf({ ...compared, trend: years([null, null, 50, 60], 153) }))).toEqual([]);
  const hidden = years([9, 40, 50, 60], null, { totalMasked: true });
  expect(kindsIn(inputOf({ ...compared, trend: hidden }))).toEqual([]);
  expect(kindsIn(inputOf({ ...compared, trend: years([9, 40, 50, 60], 159) }))).toContain('change');
});
test('neither a gap nor a share gives the total of a masked period', () => {
  const period = { from: '2022-01-01', to: '2022-12-31' };
  const wait = { additivity: 'ratio', unit: 'min', decimals: 1, period } as const;
  const reference = { label: 'Ensemble', result: resultOf({ ...wait, points: [], total: 4 }) };
  const waits = (first: number | null) =>
    years([first, first, 5, 5], 5, { additivity: 'ratio', unit: 'min' });
  const gap = (first: number | null) =>
    kindsIn(inputOf({ ...wait, points: [], total: 5, reference, trend: waits(first) }));
  expect(gap(null)).toEqual([]);
  expect(gap(5)).toContain('gap');
  const parts = (first: number | null) =>
    kindsIn(
      inputOf({
        period,
        points: groups(14, 9, 6, 5, 3, 3),
        total: 40,
        trend: years([first, first, 50, 60], 153),
      }),
    );
  expect(parts(null)).toEqual([]);
  expect(parts(40)).toEqual(expect.arrayContaining(['share', 'concentration']));
});

test.each<[string, Partial<DataResult>]>([
  ['the period asked for ends inside it', { period: { from: '2020-01-01', to: '2020-06-14' } }],
  ['it is not over', { source: { label: '', updatedAt: null, queriedAt: '2020-06-14T10:00:00Z' } }],
  // Somewhere, it is still the last day of the month.
  ['it is hardly over', { source: { label: '', updatedAt: null, queriedAt: '2020-07-01T09:00:00Z' } }],
])('the last month is left out when %s', (_, changes) => {
  const trend = months([10, 20, 30, 40, 50, 3], changes);
  const input = inputOf({ trend });
  expect(found('trend', input)).toMatchObject({ word: 'up', values: { to: { key: '2020-05' } } });
  expect(found('record', input)?.values.period).toEqual({ kind: 'period', key: '2020-05' });
});
test('the first month is left out when the period asked for begins inside it', () => {
  const trend = months([1, 20, 30, 40], { period: { from: '2020-01-20', to: '2020-04-30' } });
  expect(found('trend', inputOf({ trend }))?.values.from).toEqual({ kind: 'period', key: '2020-02' });
  expect(found('record', inputOf({ trend }))).toBeUndefined();
});
test.each([
  ['quarter', ['2023-Q3', '2023-Q4', '2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4'], '2024-11-30', '2024-Q3'],
  ['quarter', ['2023-Q3', '2023-Q4', '2024-Q1', '2024-Q2', '2024-Q3', '2024-Q4'], '2024-12-31', '2024-Q4'],
  ['year', ['2020', '2021', '2022', '2023', '2024'], '2024-12-30', '2023'],
  ['year', ['2020', '2021', '2022', '2023', '2024'], '2024-12-31', '2024'],
] as const)('by %s, %j until %s: the last whole one is %s', (unit, keys, to, last) => {
  const points = keys.map((key, i) => ({ key, label: key, value: 10 + 5 * i }));
  const period = { from: `${keys[0].slice(0, 4)}-01-01`, to };
  const trend = resultOf({ grouping: { kind: 'time', unit }, points, period });
  expect(found('trend', inputOf({ trend }))?.values.to).toEqual({ kind: 'period', key: last });
});
test('an indicator whose period is not known keeps its periods, but not a key that is not one', () => {
  const trend = { ...byMonth([10, 20, 30, 40]), period: null };
  expect(found('trend', inputOf({ trend }))?.values.to).toEqual({ kind: 'period', key: '2020-04' });
  const points = groups(10, 20, 30, 40);
  expect(found('trend', inputOf({ trend: { ...trend, points } }))).toBeUndefined();
});

test('the rank of an entity among its peers', () => {
  const points = groups(50, 40, 40, 10, 5);
  const rank = (self: string) => found('rank', inputOf({ points, self, direction: 'up-is-good' }));
  expect(rank('G1')).toMatchObject({
    word: null,
    sense: 'neutral',
    values: {
      rank: { kind: 'count', value: 2 },
      of: { kind: 'count', value: 5 },
      tied: { kind: 'count', value: 2 },
      entity: { kind: 'name', text: 'Zone 1' },
    },
  });
  expect(rank('G3')?.values.rank).toEqual({ kind: 'count', value: 4 });
  expect(rank('G0')).toMatchObject({ word: 'highest', sense: 'good' });
  expect(rank('G4')).toMatchObject({ word: 'lowest', sense: 'bad' });
});
test('peers are equal when their values are written the same', () => {
  const rank = (points: DataResult['points'], decimals: number) =>
    found('rank', inputOf({ points, self: 'G1', decimals }))?.values;
  const close = groups(84.4, 84.1, 20, 10, 5);
  expect(rank(close, 0)).toMatchObject({ rank: { value: 1 }, tied: { value: 2 } });
  expect(rank(close, 1)).toMatchObject({ rank: { value: 2 }, tied: { value: 1 } });
  // Written in scientific notation, with three decimals.
  expect(rank(groups(2.0001e15, 2e15, 3, 2, 1), 0)).toMatchObject({ rank: { value: 1 }, tied: { value: 2 } });
  expect(rank(groups(0.1 + 0.2, 0.3, 0.2, 0.1, 0), 1)).toMatchObject({
    rank: { value: 1 },
    tied: { value: 2 },
  });
});
test('a masked peer gives no rank', () => {
  const points = [...groups(50, 40, 30, 20, 10), masked('9')];
  expect(kindsOf(factsOf([inputOf({ points, self: 'G1' })], 'ranking'))).not.toContain('rank');
  expect(kindsOf(factsOf([inputOf({ points: points.slice(0, 5), self: 'G1' })], 'ranking'))).toContain(
    'rank',
  );
});
const other = (key: '__none__' | '__others__', value: number) => ({ key, label: key, value });
test.each<[string, Partial<DataResult> & { self: string | null }]>([
  ['the entity is not known', { points: groups(5, 4, 3, 2, 1), self: null }],
  ['the entity is not there', { points: groups(5, 4, 3, 2, 1), self: 'G9' }],
  ['there are four peers', { points: [...groups(5, 4, 3, 2), other('__none__', 1)], self: 'G1' }],
  ['three are equal', { points: groups(5, 4, 4, 4, 1), self: 'G1' }],
  ['a peer has no value', { points: groups(5, 4, 3, 2, 1, null), self: 'G1' }],
  [
    'peers are together in the others',
    { points: [...groups(5, 4, 3, 2, 1), other('__others__', 1)], self: 'G1' },
  ],
  [
    'the entity is what is not known',
    { points: [...groups(5, 4, 3, 2, 1), other('__none__', 9)], self: '__none__' },
  ],
  ['the total is masked', { points: groups(5, 4, 3, 2, 1), self: 'G1', total: null, totalMasked: true }],
])('no rank when %s', (_, input) => {
  expect(found('rank', inputOf(input))).toBeUndefined();
});

test('the share is that of the largest named category', () => {
  const points = [...groups(30, 60), other('__others__', 90), other('__none__', 20)];
  expect(found('share', inputOf({ points, total: 200 }))).toMatchObject({
    word: null,
    sense: 'neutral',
    values: {
      category: { kind: 'name', text: 'Zone 1' },
      share: number(30, '%'),
      breakdown: { kind: 'name', text: 'Zone' },
    },
  });
});
test('no largest category when as much is not known', () => {
  const kinds = (unknown: number, decimals = 0) =>
    kindsIn(inputOf({ points: [...groups(51, 40, 30), other('__none__', unknown)], total: 400, decimals }));
  expect(kinds(50)).toContain('share');
  expect(kinds(51)).not.toContain('share');
  expect(kinds(200)).not.toContain('share');
  // Written the same.
  expect(kinds(50.8)).not.toContain('share');
  expect(kinds(50.8, 1)).toContain('share');
});
test('a masked group gives no share, whatever its size: its absence says nothing of it', () => {
  for (const key of ['__none__', '__others__', 'G9'])
    expect(kindsIn(inputOf({ points: [...groups(51, 40, 30), masked(key)], total: 400 }))).toEqual([]);
});
test('the share is the one that a donut writes', () => {
  // 33.44 and twice 33.28: 33.4, 33.3 and 33.3 add up to 100.
  const points = groups(1, 1, 1).map((point, i) => ({ ...point, value: [2, 1.99, 1.99][i] as number }));
  const input = inputOf({ points, total: 5.98, decimals: 2 });
  const [part] = partsOf(marksOf(input.result), 5.98) ?? [];
  expect(found('share', input)?.values.share).toEqual(number((part?.tenths ?? 0) / 10, '%'));
  // Not when it would be written 0 or 100.
  const most = inputOf({ points: groups(99990, 1, 1), total: 99992 });
  expect(found('share', most)?.values.share).toEqual(number((99990 * 100) / 99992, '%'));
  // Nor beyond the eight parts that a chart shows.
  const many = groups(20, 1, 1, 1, 1, 1, 1, 1, 1);
  expect(found('share', inputOf({ points: many, total: 28 }))?.values.share).toEqual(number(2000 / 28, '%'));
  // Nor when the groups are not all of the total.
  const some = inputOf({ points: groups(30, 20), total: 90 });
  expect(found('share', some)?.values.share).toEqual(number(3000 / 90, '%'));
});
test.each<[string, Partial<DataResult>]>([
  ['the values are averages', { additivity: 'ratio' }],
  ['the values are not additive', { additivity: 'none' }],
  ['the total is null', { total: null }],
  ['the total is masked', { total: null, totalMasked: true }],
  ['the total is 0', { points: groups(0, 0, 0, 0, 0, 0), total: 0 }],
  ['a category is masked', { points: [...groups(90, 80, 5, 5, 5, 5), masked('9')] }],
  ['two categories are masked', { points: [...groups(90, 80, 5, 5, 5, 5), masked('8'), masked('9')] }],
  ['a category has no value', { points: groups(90, 80, 5, 5, 5, 5, null) }],
  ['a value is negative', { points: groups(90, 80, 5, 5, 5, -5) }],
  ['the values are more than the total', { points: groups(90, 80, 5, 5, 5, 5), total: 100 }],
  ['the points are periods', months([90, 80, 5, 5, 5, 5], { total: 190 })],
  ['no category is named', { points: [other('__none__', 240)] }],
  ['one category holds everything', { points: groups(240, 0, 0, 0, 0, 0) }],
])('neither share nor concentration when %s', (_, changes) => {
  const kinds = kindsOf(candidatesOf(inputOf(changes)).map(({ fact }) => fact));
  expect(kinds).not.toContain('share');
  expect(kinds).not.toContain('concentration');
});
test('a sum of decimal numbers may be above the total by a hair', () => {
  const share = found('share', inputOf({ points: groups(0.1, 0.2, 0.3), total: 0.6, decimals: 1 }))?.values
    .share;
  expect(share).toMatchObject({ value: expect.closeTo(50, 9) });
});
test('two equal categories: none is the largest', () => {
  const share = (points: DataResult['points'], decimals: number, total = 240) =>
    found('share', inputOf({ points, decimals, total }));
  expect(share(groups(60, 60, 20), 0)).toBeUndefined();
  expect(share(groups(84.4, 84.1, 20), 0)).toBeUndefined();
  expect(share(groups(84.4, 84.1, 20), 1)?.values.category).toEqual({ kind: 'name', text: 'Zone 0' });
  expect(share(groups(0.1 + 0.2, 0.3), 1, 0.6)).toBeUndefined();
});
test('when the others may hold a larger category, the share says how many are shown', () => {
  const shown = (value: number) =>
    found('share', inputOf({ points: [...groups(30, 60), other('__others__', value)] }))?.values.shown;
  expect(shown(90)).toEqual({ kind: 'count', value: 2 });
  expect(shown(60)).toEqual({ kind: 'count', value: 2 });
  expect(shown(59)).toBeUndefined();
  expect(found('share', inputOf({ points: groups(30, 60) }))?.values.shown).toBeUndefined();
});

test('a few categories hold half of the total', () => {
  const points = groups(30, 25, 10, 9, 8, 7, 6, 5);
  expect(found('concentration', inputOf({ points, total: 100 }))).toMatchObject({
    word: null,
    values: {
      categories: { kind: 'count', value: 2 },
      share: number(55, '%'),
      breakdown: { kind: 'name', text: 'Zone' },
    },
  });
});
test.each<[string, number[]]>([
  ['there are five', [90, 5, 2, 2, 1]],
  // The share says it.
  ['one is enough', [60, 10, 10, 10, 5, 5]],
  ['they are more than a third', [20, 20, 20, 20, 10, 10]],
  ['they are more than three', [15, 15, 12, 8, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5]],
])('no concentration when %s', (_, values) => {
  expect(found('concentration', inputOf({ points: groups(...values), total: 100 }))).toBeUndefined();
});

const rate = { additivity: 'ratio', unit: '%', direction: 'down-is-good' } as const;
const against = (total: number | null, changes: Partial<DataResult> = {}) => ({
  label: 'Ensemble',
  result: resultOf({ ...rate, total, ...changes }),
});
test('the gap to a reference', () => {
  expect(found('gap', inputOf({ ...rate, total: 24, reference: against(20) }))).toMatchObject({
    word: 'above',
    sense: 'bad',
    values: { gap: number(4, 'point'), reference: { kind: 'name', text: 'Ensemble' } },
  });
  const days = { ...rate, unit: 'j' };
  expect(found('gap', inputOf({ ...days, total: 15, reference: against(20, days) }))).toMatchObject({
    word: 'below',
    sense: 'good',
    values: { gap: number(-25, '%') },
  });
  expect(found('gap', inputOf({ ...rate, total: 20.01, reference: against(20) }))).toMatchObject({
    word: 'stable',
    sense: 'neutral',
  });
});
test.each<[string, Partial<DataResult>, ReturnType<typeof against> | null]>([
  ['there is no reference', rate, null],
  ['the reference has no value', rate, against(null)],
  ['the reference is masked', rate, against(null, { totalMasked: true })],
  ['the reference has one masked value', rate, against(20, { points: [masked('9')] })],
  ['the units differ', rate, against(20, { unit: 'j' })],
  ['the values add up', { ...rate, additivity: 'sum' }, against(20)],
  ['the values of the reference add up', rate, against(20, { additivity: 'sum' })],
  ['the total is null', { ...rate, total: null }, against(20)],
  ['the reference is another indicator', rate, against(20, { indicator: 'delays@1' })],
  [
    'the reference is about another period',
    rate,
    against(20, { period: { from: '2023-01-01', to: '2023-12-31' } }),
  ],
  ['the reference begins later', rate, against(20, { period: { from: '2024-02-01', to: '2024-12-31' } })],
  ['the reference has no period', rate, against(20, { period: null })],
  // The distinct values of one entity are fewer than those of all.
  ['the values are distinct counts', { ...rate, additivity: 'none' }, against(20, { additivity: 'none' })],
  ['the reference is 0', { ...rate, unit: 'j' }, against(0, { unit: 'j' })],
])('no gap when %s', (_, changes, reference) => {
  expect(found('gap', inputOf({ total: 24, ...changes, reference }))).toBeUndefined();
});

test('what the sentence needs is kept', () => {
  const sentence = { subject: 'Les réparations', plural: true };
  const fact = found('change', inputOf({ sentence, provisional: true, previousTotal: 200 }));
  expect(fact).toMatchObject({
    indicator: 'repairs@1',
    subject: { name: 'Réparations', sentence },
    provisional: true,
  });
});
test('every number is finite, whatever the values', () => {
  const extremes = [1e15, 0, -5, 5e-324, 1.7e308, -1.7e308];
  let facts = 0;
  for (const a of extremes)
    for (const b of extremes)
      for (const c of extremes)
        for (const additivity of ['sum', 'ratio'] as const) {
          const common = { additivity, unit: additivity === 'sum' ? '' : '%' };
          const input = inputOf({
            ...common,
            points: groups(a, b, c, a, b, c),
            total: a,
            previousTotal: b,
            self: 'G0',
            trend: months([a, b, c, b, a], common),
            reference: { label: 'Ensemble', result: resultOf({ ...common, total: c }) },
          });
          for (const { score, values } of factsOf([input], 'overview')) {
            facts++;
            expect(Number.isFinite(score)).toBe(true);
            for (const value of Object.values(values))
              if (value.kind === 'number') expect(Number.isFinite(value.value)).toBe(true);
          }
        }
  expect(facts).toBeGreaterThan(100);
  // Their sum is not.
  expect(trendOf([1.1e308, 1.2e308, 1.3e308, 1.4e308])).toBeUndefined();
});

test('a second, direct method finds the same facts', () => {
  const seen = new Map<FactKind, number>();
  for (let seed = 1; seed <= 200; seed++) {
    const input = randomInput(seed);
    const facts = candidatesOf(input).map(({ fact }) => fact);
    for (const { kind } of facts) seen.set(kind, (seen.get(kind) ?? 0) + 1);
    expect(Object.fromEntries(facts.map((fact) => [fact.kind, plainOf(fact)])), `seed ${seed}`).toEqual(
      expectedOf(input),
    );
  }
  // Each kind is met, and often enough.
  for (const kind of ['change', 'trend', 'rank', 'share', 'gap', 'record', 'concentration'] as const)
    expect(seen.get(kind), kind).toBeGreaterThan(9);
});

test('groups that share a value say no rank, share, record or trend', () => {
  const points = groups(50, 30, 20).map((one, i) => (i === 0 ? { ...one, members: ['G0', 'G9'] } : one));
  const plain = months([90, 10, 12, 11, 15, 18]);
  const trend = {
    ...plain,
    points: plain.points.map((one, i) => (i === 5 ? { ...one, members: [one.key, 'x'] } : one)),
  };
  const whole = kindsIn(inputOf({ points: groups(50, 30, 20), total: 100, trend: plain }));
  const grouped = kindsIn(inputOf({ points, total: 100, trend }));
  expect(whole.length).toBeGreaterThan(grouped.length);
  for (const kind of ['trend', 'record', 'rank', 'share', 'concentration'])
    expect(grouped).not.toContain(kind);
});
