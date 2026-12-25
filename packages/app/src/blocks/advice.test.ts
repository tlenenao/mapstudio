import {
  type BlockOf,
  blockSchema,
  chartKindSchema,
  type DataRequest,
  type DataResult,
  type Indicator,
  prepareCharts,
  type Question,
  questionOf,
} from '@mapstudio/core';
import { REPAIRS, ZONES } from '@mapstudio/data/testing';
import { beforeAll, expect, test } from 'vitest';
import { byMonth, groups, masked, resultOf } from '../../../core/src/charts/testing/index.ts';
import { shapesOf, square } from '../../../core/src/charts/testing/zones.ts';
import type { Loaded } from '../data/bindings.ts';
import { adviceFor, askAgain, blockFor, obstacleTo, QUESTIONS } from './advice.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));
const DRAWN = [{ ...ZONES, hasShapes: true }];
const PAGE = { period: { kind: 'year', year: 2024 }, entity: null, zonings: DRAWN } as const;
const bare: Indicator = { ...REPAIRS, date: null, dimensions: [] };
const mean: Indicator = { ...REPAIRS, additivity: 'none', measure: { kind: 'mean', field: 'wait' } };
const chartFor = (question: Question, indicator = REPAIRS) =>
  blockFor(question, 'c', indicator, PAGE) as BlockOf<'chart'>;
const loadedOf = (result: DataResult, others: DataResult[] = []): Loaded => ({
  ...{ result, others, reference: null },
});
const kindsOf = (question: Question, loaded?: Loaded) =>
  adviceFor(question, chartFor(question), loaded, REPAIRS, DRAWN).map(({ kind }) => kind);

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
  expect(of(REPAIRS)).toEqual({ ...of(REPAIRS), where: null, 'over-time': null, 'what-share': null });
  expect(of(bare)).toEqual({
    ...{ 'how-much': null, 'over-time': 'no-date', 'who-leads': 'no-group', 'what-share': 'no-group' },
    ...{ 'how-spread': 'no-group', related: 'no-group', where: 'no-zone', against: 'no-group' },
    detail: 'no-group',
  });
  expect(obstacleTo('where', REPAIRS, { ...PAGE, zonings: [ZONES] })).toBe('no-contours');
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
  const month = { ...PAGE, period: { kind: 'last-complete', unit: 'month' } } as const;
  expect(blockFor('over-time', 'a', REPAIRS, month)).toMatchObject({
    data: { request: { period: { kind: 'last-months', count: 12 } } },
  });
});

const nine = loadedOf(resultOf({ points: groups(9, 8, 7, 6, 5, 4, 3, 2), total: 44 }));
test('the share of many groups: the bar first, and the ring refused with its reason', () => {
  const advice = adviceFor('what-share', chartFor('what-share'), nine, REPAIRS, DRAWN);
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
    if (question === 'detail' || question === 'how-much') continue;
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
    expect(
      adviceFor('over-time', chartFor('over-time'), loaded, REPAIRS, DRAWN).every(({ problem }) => !problem),
    ).toBe(true);
});
test('a second indicator is what a cloud of points waits for', () => {
  const problemOf = (others: DataResult[]) =>
    adviceFor('related', chartFor('related'), loadedOf(resultOf(), others), REPAIRS, DRAWN).find(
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

const few = loadedOf(resultOf({ points: groups(5, 4, 3), total: 12 }));
const mapsFor = (block: BlockOf<'chart'>, loaded: Loaded, zonings = DRAWN) =>
  adviceFor('where', block, loaded, REPAIRS, zonings);
test('a map is not refused because its contours are not read yet, and only for that', () => {
  const bars = chartFor('who-leads');
  // The bars never read them.
  expect(mapsFor(bars, few)).toEqual([
    { kind: 'schematic-map', problem: null },
    // All the zones, and none to show.
    { kind: 'locator-map', problem: 'needs-entity' },
  ]);
  bars.options.highlight = 'Z01';
  expect(mapsFor(bars, few).map(({ problem }) => problem)).toEqual([null, null]);
  const none = loadedOf(resultOf({ points: [], total: null }));
  for (const loaded of [few, none]) {
    const refused = [{ problem: 'needs-zones' }, { problem: 'needs-zones' }];
    expect(mapsFor(bars, loaded, [ZONES])).toMatchObject(refused);
    expect(mapsFor(chartFor('over-time'), loaded)).toMatchObject(refused);
  }
  // Read, they say what is wrong.
  const far = { ...few, shapes: shapesOf(['01', square(0, 0, 10)]) };
  expect(mapsFor(chartFor('where'), far)).toContainEqual({ kind: 'schematic-map', problem: 'codes-differ' });
});
test('from a map to bars and back, without what the contours were', () => {
  const block = chartFor('where');
  expect(block).toMatchObject({
    ...{ type: 'chart', kind: 'schematic-map' },
    data: { request: { groupBy: { kind: 'dimension', dimension: 'zone' } } },
  });
  askAgain(block, 'who-leads', REPAIRS, PAGE, few);
  expect(questionOf(block.kind)).toBe('who-leads');
  // The same groups: the figures on the page are those of the map.
  Object.assign(block.data.from === 'catalogue' ? block.data.request : {}, { normaliseBy: 'residents' });
  const { data } = structuredClone(block);
  askAgain(block, 'where', REPAIRS, PAGE, few);
  expect(block.kind).toBe('schematic-map');
  expect(block.data).toEqual(data);
  askAgain(block, 'over-time', REPAIRS, PAGE, few);
  askAgain(block, 'where', REPAIRS, PAGE, loadedOf(byMonth([3, 5, 4])));
  expect(block).toMatchObject({
    kind: 'schematic-map',
    data: { request: { groupBy: { dimension: 'zone' } } },
  });
});
test('from a map that did not read the second grouping, no form is refused for the lack of it', () => {
  const block = chartFor('where');
  if (block.data.from !== 'catalogue') throw new Error('typed');
  const problemOf = () =>
    adviceFor('related', block, few, REPAIRS, DRAWN).find(({ kind }) => kind === 'heatmap')?.problem;
  expect(problemOf()).toBe('needs-series');
  const splitBy = { kind: 'dimension', dimension: 'outcome', limit: 5 } as const;
  block.data.request.splitBy = splitBy;
  expect(problemOf()).toBeNull();
  // Read, and there is none.
  const split = { kind: 'dimension', dimension: 'outcome', name: 'Issue' } as const;
  const none = loadedOf({ ...few.result, split, series: [] });
  expect(
    adviceFor('related', block, none, REPAIRS, DRAWN).find(({ kind }) => kind === 'heatmap')?.problem,
  ).toBe('no-data');
  askAgain(block, 'who-leads', REPAIRS, PAGE, few);
  expect(block).toMatchObject({ data: { request: { splitBy } } });
});
test('a map takes the first grouping that has contours', () => {
  const [zone] = REPAIRS.dimensions as [Indicator['dimensions'][number]];
  const sector = { ...zone, id: 'sector', zoning: 'sector', field: 'sector_code' };
  const indicator = { ...REPAIRS, dimensions: [sector, zone] };
  const page = { ...PAGE, zonings: [{ ...ZONES, id: 'sector' }, ...DRAWN] };
  expect(blockFor('where', 'c', indicator, page)).toMatchObject({
    data: { request: { groupBy: { dimension: 'zone' } } },
  });
});
