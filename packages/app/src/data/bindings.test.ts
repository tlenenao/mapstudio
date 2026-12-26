import {
  type Block,
  type DataPoint,
  type DataRequest,
  type DataResult,
  type Definition,
  type Indicator,
  MAX_ZONES,
  neutralOptions,
  newDefinition,
} from '@mapstudio/core';
import { FAILURE_RATE, PARTS, REPAIRS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { dataBlock } from '../blocks/data-blocks.ts';
import { asksOf, chartInputOf } from './bindings.ts';

const NORTH = { level: 'sector', code: 'S1' };
const known = new Map<string, Indicator>([
  ['repairs@1', REPAIRS],
  ['parts@1', PARTS],
  ['failure-rate@1', FAILURE_RATE],
]);
const block = (request: Partial<DataRequest>): Block => {
  const chart = dataBlock('chart', 'a', REPAIRS);
  if (chart.data.from === 'catalogue') Object.assign(chart.data.request, request);
  return chart;
};
const page = (entity: Definition['parameters']['entity'] = null): Definition => {
  const definition = newDefinition('p');
  return { ...definition, parameters: { ...definition.parameters, entity } };
};
const roles = (request: Partial<DataRequest>, entity: Definition['parameters']['entity'] = null) =>
  asksOf(block(request), page(entity), known).map(({ role, ref }) => `${role} ${ref}`);

test('one to four asks: the block, its other indicators, its reference', () => {
  expect(roles({})).toEqual(['main repairs@1']);
  expect(roles({ with: ['parts@1', 'failure-rate@1'], reference: 'sector' }, NORTH)).toEqual([
    'main repairs@1',
    'with parts@1',
    'with failure-rate@1',
    'reference repairs@1',
  ]);
  expect(asksOf({ ...block({}), type: 'text' } as unknown as Block, page(), known)).toEqual([]);
  const typed = { from: 'table', table: 't', label: 0, value: 1, previous: null, with: [] };
  expect(asksOf({ ...block({}), data: typed } as Block, page(), known)).toEqual([]);
});
test('no reference without an entity, that of the block or that of the page', () => {
  expect(roles({ reference: 'sector' })).toEqual(['main repairs@1']);
  expect(roles({ reference: 'sector', entity: null }, NORTH)).toEqual(['main repairs@1']);
  expect(roles({ reference: 'sector', entity: NORTH })).toHaveLength(2);
});
test('the main ask is that of a block that asks for nothing else', () => {
  const [plain] = asksOf(block({}), page(NORTH), known);
  const [main] = asksOf(block({ with: ['parts@1'], reference: 'sector' }), page(NORTH), known);
  expect(main).toEqual(plain);
  // Said by the block, or by the page.
  const own = { entity: NORTH, period: page().parameters.period };
  expect(asksOf(block(own), page(), known)).toEqual([plain]);
  expect(plain).toMatchObject({ period: page().parameters.period, entity: NORTH });
});
test('another indicator is asked in the same way, less what only the main one can give', () => {
  const by = { kind: 'dimension', dimension: 'zone', limit: 4 } as const;
  const asked = block({
    groupBy: by,
    splitBy: { kind: 'time', unit: 'year' },
    compare: 'previous-year',
    normaliseBy: 'residents',
    with: ['parts@1', 'failure-rate@1'],
  });
  const [main, parts, rate] = asksOf(asked, page(NORTH), known);
  expect(main?.request).toMatchObject({ splitBy: { kind: 'time' }, normaliseBy: 'residents', with: [] });
  const same = { groupBy: by, compare: 'previous-year', splitBy: null, spread: false, with: [] };
  expect(parts).toMatchObject({ entity: NORTH, request: { ...same, indicator: 'parts@1' } });
  expect(parts?.request.normaliseBy).toBe('residents');
  // A rate for a thousand residents means nothing.
  expect(rate?.request).toMatchObject({ ...same, normaliseBy: null });
  const undated = new Map(known).set('parts@1', { ...PARTS, date: null });
  expect(asksOf(asked, page(), undated)[1]?.request.compare).toBe('none');
});
test('a map asks for every zone, whatever limit is saved: the other forms keep theirs', () => {
  const saved = { kind: 'dimension', dimension: 'zone', limit: 4 } as const;
  const chart = block({ groupBy: saved, with: ['parts@1'], reference: 'sector' });
  const limits = (kind: string) =>
    asksOf({ ...chart, kind } as Block, page(NORTH), known).map(
      ({ request: { groupBy } }) => groupBy.kind === 'dimension' && groupBy.limit,
    );
  // Its reference too: it is hidden or not according to the groups that the block shows.
  expect(limits('schematic-map')).toEqual([MAX_ZONES + 1, MAX_ZONES + 1, MAX_ZONES + 1]);
  expect(limits('bar')).toEqual([4, 4, 4]);
  expect(limits('locator-map')).toEqual([4, 4, 4]);
  expect(chart).toMatchObject({ data: { request: { groupBy: saved } } });
  const [series] = asksOf(
    { ...block({ groupBy: { kind: 'time', unit: 'month' } }), kind: 'schematic-map' } as Block,
    page(),
    known,
  );
  expect(series?.request.groupBy).toEqual({ kind: 'time', unit: 'month' });
});
test('a single map does not ask for the second grouping, which stays in the block', () => {
  const splitBy = { kind: 'dimension', dimension: 'outcome', limit: 5 } as const;
  const chart = block({ groupBy: { kind: 'dimension', dimension: 'zone', limit: 4 }, splitBy });
  const splits = (kind: string, multiples: boolean) =>
    asksOf({ ...chart, kind, options: { ...neutralOptions(), multiples } } as Block, page(), known).map(
      ({ request }) => request.splitBy,
    );
  expect(splits('schematic-map', false)).toEqual([null]);
  expect(splits('schematic-map', true)).toEqual([splitBy]);
  // It never draws several.
  expect(splits('locator-map', true)).toEqual([null]);
  expect(splits('bar', false)).toEqual([splitBy]);
  expect(chart).toMatchObject({ data: { request: { splitBy } } });
});
test('an indicator that is not read yet has its ask all the same', () => {
  const [main, other] = asksOf(block({ with: ['parts@1'] }), page(), new Map());
  expect([main?.indicator, other?.indicator, other?.ref]).toEqual([undefined, undefined, 'parts@1']);
});
test('what a chart draws: everything that was loaded, and nothing more', () => {
  const [result, other, reference] = [1, 2, 3].map(
    (total) => ({ total, points: [] as DataPoint[] }) as DataResult,
  ) as [DataResult, DataResult, DataResult];
  const options = { ...neutralOptions(), target: { value: 4, label: 'x' } };
  expect(chartInputOf({ result, others: [other], reference }, options)).toEqual({
    ...{ result, others: [other], reference, options },
    ...{ shapes: null, icon: null },
  });
  const shapes = { zoning: 'zone', zones: [] };
  expect(chartInputOf({ result, others: [], reference: null, shapes }, options).shapes).toBe(shapes);
});
