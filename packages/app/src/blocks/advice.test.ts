import {
  type BlockOf,
  blockSchema,
  chartKindSchema,
  type DataRequest,
  type DataResult,
  type Indicator,
  prepareCharts,
  type Question,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { beforeAll, expect, test } from 'vitest';
import { byMonth, groups, masked, resultOf } from '../../../core/src/charts/testing/index.ts';
import type { Loaded } from '../data/bindings.ts';
import { adviceFor, askAgain, blockFor, obstacleTo, QUESTIONS } from './advice.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));
const PAGE = { period: { kind: 'year', year: 2024 }, entity: null } as const;
const bare: Indicator = { ...REPAIRS, date: null, dimensions: [] };
const mean: Indicator = { ...REPAIRS, additivity: 'none', measure: { kind: 'mean', field: 'wait' } };
const chartFor = (question: Question, indicator = REPAIRS) =>
  blockFor(question, 'c', indicator, PAGE) as BlockOf<'chart'>;
const loadedOf = (result: DataResult, others: DataResult[] = []): Loaded => ({
  ...{ result, others, reference: null },
});
const kindsOf = (question: Question, loaded?: Loaded) =>
  adviceFor(question, chartFor(question), loaded).map(({ kind }) => kind);

test('each question gives a valid block, or says why it cannot', () => {
  for (const indicator of [REPAIRS, mean, bare, { ...REPAIRS, date: null }]) {
    for (const question of QUESTIONS) {
      const block = blockFor(question, 'one', indicator, PAGE);
      expect(block === null).toBe(obstacleTo(question, indicator, PAGE) !== null);
      if (block) expect(blockSchema.safeParse(block).success).toBe(true);
    }
  }
});
test('the reasons, from the indicator alone', () => {
  const of = (indicator: Indicator) =>
    Object.fromEntries(QUESTIONS.map((question) => [question, obstacleTo(question, indicator, PAGE)]));
  expect(of(REPAIRS)).toEqual({ ...of(REPAIRS), where: 'maps', 'over-time': null, 'what-share': null });
  expect(of(bare)).toEqual({
    ...{ 'how-much': null, 'over-time': 'no-date', 'who-leads': 'no-group', 'what-share': 'no-group' },
    ...{ 'how-spread': 'no-group', related: 'no-group', where: 'maps', against: 'no-group' },
    detail: 'no-group',
  });
  expect(obstacleTo('what-share', mean, PAGE)).toBe('no-share');
  const [zone] = REPAIRS.dimensions;
  const undated: Indicator = { ...REPAIRS, date: null, dimensions: zone ? [zone] : [] };
  expect(obstacleTo('over-time', undated, PAGE)).toBe('no-date');
  expect(obstacleTo('against', undated, PAGE)).toBe('nothing-beside');
  expect(obstacleTo('related', undated, PAGE)).toBe('one-group');
});
test('a figure, a chart or a table', () => {
  expect(blockFor('how-much', 'a', REPAIRS, PAGE)).toMatchObject({ type: 'kpi', kind: 'figure' });
  expect(chartFor('over-time')).toMatchObject({ type: 'chart', kind: 'line' });
  expect(blockFor('detail', 'a', REPAIRS, PAGE)).toMatchObject({ type: 'table', title: null });
  // A single point says nothing of a change: the curve has a period of its own.
  const month = { period: { kind: 'last-complete', unit: 'month' }, entity: null } as const;
  expect(blockFor('over-time', 'a', REPAIRS, month)).toMatchObject({
    data: { request: { period: { kind: 'last-months', count: 12 } } },
  });
});

const nine = loadedOf(resultOf({ points: groups(9, 8, 7, 6, 5, 4, 3, 2), total: 44 }));
test('the share of many groups: the bar first, and the ring refused with its reason', () => {
  const advice = adviceFor('what-share', chartFor('what-share'), nine);
  expect(advice[0]).toEqual({ kind: 'stacked-bar-100', problem: null });
  expect(advice).toContainEqual({ kind: 'donut', problem: 'too-many-slices' });
  // Those that can be drawn come first.
  const problems = advice.map(({ problem }) => problem !== null);
  expect(problems).toEqual(problems.toSorted((a, b) => Number(a) - Number(b)));
});
test('the form already chosen is the first one, whatever its rank', () => {
  const few = loadedOf(resultOf({ points: groups(5, 4, 3), total: 12 }));
  expect(kindsOf('what-share', few).slice(0, 2)).toEqual(['stacked-bar-100', 'donut']);
  for (const question of QUESTIONS) {
    if (question === 'detail' || question === 'how-much' || question === 'where') continue;
    expect(kindsOf(question)[0]).toBe(chartFor(question).kind);
  }
});
test('without data, or with nothing to show, no form is refused', () => {
  const none = [
    undefined,
    loadedOf(resultOf({ points: [], total: null })),
    loadedOf(resultOf({ points: [masked('A'), masked('B')], total: null, totalMasked: true })),
  ];
  for (const loaded of none)
    expect(adviceFor('over-time', chartFor('over-time'), loaded).every(({ problem }) => !problem)).toBe(true);
});
test('a second indicator is what a cloud of points waits for', () => {
  const problemOf = (others: DataResult[]) =>
    adviceFor('related', chartFor('related'), loadedOf(resultOf(), others)).find(
      ({ kind }) => kind === 'scatter',
    )?.problem;
  expect(problemOf([])).toBe('needs-two-measures');
  expect(problemOf([resultOf({ name: 'Pièces' })])).toBeNull();
});

test('another question keeps the data that answer it', () => {
  const block = chartFor('who-leads');
  const { data } = structuredClone(block);
  askAgain(block, 'what-share', REPAIRS, PAGE, loadedOf(resultOf({ points: groups(5, 4), total: 9 })));
  expect(block.kind).toBe('stacked-bar-100');
  expect(block.data).toEqual(data);
});
test('another question asks for what it lacks, and keeps what was chosen beside', () => {
  const block = chartFor('over-time');
  if (block.data.from !== 'catalogue') throw new Error('typed');
  const period = { kind: 'year', year: 2020 } as const;
  Object.assign(block, { title: 'Le titre' });
  Object.assign(block.options, { highlight: 'Z01' });
  Object.assign(block.data.request, { period, entity: null });
  askAgain(block, 'who-leads', REPAIRS, PAGE, loadedOf(byMonth([3, 5, 4, 8])));
  expect(block).toMatchObject({
    ...{ kind: 'bar', title: 'Le titre', options: { highlight: 'Z01' } },
    data: { request: { groupBy: { kind: 'dimension', dimension: 'zone' }, period, entity: null } },
  });
  // The comparison is not there: it is asked for.
  askAgain(block, 'against', REPAIRS, PAGE, loadedOf(resultOf()));
  expect(block).toMatchObject({ kind: 'grouped-bar', data: { request: { compare: 'previous-year' } } });
});
test('another question keeps the period and the entity of the block, not those of the page', () => {
  const page = { ...PAGE, entity: { level: 'zone', code: 'Z01' } } as const;
  const own = { period: { kind: 'year', year: 2020 }, entity: { level: 'zone', code: 'Z02' } } as const;
  const block = chartFor('over-time');
  for (const question of ['who-leads', 'what-share', 'related', 'against', 'over-time'] as const) {
    if (block.data.from !== 'catalogue') throw new Error('typed');
    Object.assign(block.data.request, own);
    askAgain(block, question, REPAIRS, page, undefined);
    expect(block, question).toMatchObject({ data: { request: own } });
  }
});
test('small charts stay when the new groups can be cut the same way, and only then', () => {
  const multiplesOf = (splitBy: DataRequest['splitBy']) => {
    const block = chartFor('who-leads');
    if (block.data.from !== 'catalogue') throw new Error('typed');
    block.options.multiples = true;
    block.data.request.splitBy = splitBy;
    askAgain(block, 'over-time', REPAIRS, PAGE, undefined);
    return [block.options.multiples, block.data.request.splitBy];
  };
  const outcome = { kind: 'dimension', dimension: 'outcome', limit: 5 } as const;
  expect(multiplesOf(outcome)).toEqual([true, outcome]);
  expect(multiplesOf({ kind: 'time', unit: 'year' })).toEqual([false, null]);
  expect(multiplesOf(null)).toEqual([false, null]);
});
