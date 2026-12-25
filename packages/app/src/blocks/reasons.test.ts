import {
  type BlockOf,
  type ChartProblem,
  chartKindSchema,
  chartRefusal,
  type DataPoint,
  type DataRequest,
  type DataResult,
  type Entity,
  type GroupBy,
  type Indicator,
  monthsOf,
  prepareCharts,
  type Question,
  questionOf,
  type Zoning,
} from '@mapstudio/core';
import { PARTS, REPAIRS, WAIT_TIME } from '@mapstudio/data/testing';
import { beforeAll, describe, expect, test } from 'vitest';
import { resultOf } from '../../../core/src/charts/testing/index.ts';
import { shapesOf, square } from '../../../core/src/charts/testing/zones.ts';
import { chartInputOf, type Loaded } from '../data/bindings.ts';
import {
  type Answers,
  adviceFor,
  blockFor,
  changeQuestion,
  draw,
  type OfPage,
  obstacleTo,
  pageFor,
  QUESTIONS,
} from './advice.ts';
import { changeIndicator, knows, refOf, tidy } from './data-blocks.ts';
import { type Fix, isCutByOwn, reasonOf, splitsOf } from './reasons.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));

const ZONING = { id: 'zone', name: 'Zone', denominators: [], hasShapes: true } as unknown as Zoning;
const ENTITY: Entity = { level: 'zone', code: 'Z01' };
const [ZONE, OUTCOME] = REPAIRS.dimensions as [
  Indicator['dimensions'][number],
  Indicator['dimensions'][number],
];
const wider = { id: 'all', label: 'La ville', level: null } as unknown as Indicator['references'][number];
const CATALOGUE: Indicator[] = [
  REPAIRS,
  PARTS,
  WAIT_TIME,
  { ...REPAIRS, id: 'undated', date: null },
  { ...REPAIRS, id: 'one-way', dimensions: [ZONE] },
  { ...REPAIRS, id: 'alone', dimensions: [OUTCOME], date: null },
  { ...REPAIRS, id: 'time-only', dimensions: [] },
  { ...REPAIRS, id: 'aged', dimensions: [{ ...OUTCOME, id: 'age', name: 'Âge', field: 'age' }, OUTCOME] },
  {
    ...REPAIRS,
    id: 'yearly',
    date: { field: 'year', precision: 'day', finest: 'year' },
    dimensions: [ZONE],
  },
  { ...WAIT_TIME, id: 'compared', references: [wider] },
  { ...WAIT_TIME, id: 'compared-undated', references: [wider], date: null },
  { ...WAIT_TIME, id: 'rate', measure: { kind: 'rate' } as never, additivity: 'ratio', unit: '%' },
];
const PAGES: OfPage[] = (
  [
    { period: { kind: 'year', year: 2024 }, entity: null },
    { period: { kind: 'year', year: 2024 }, entity: ENTITY },
    { period: { kind: 'last-complete', unit: 'month' }, entity: null },
    { period: { kind: 'last-complete', unit: 'quarter' }, entity: ENTITY },
    { period: { kind: 'last-complete', unit: 'year' }, entity: null },
    { period: { kind: 'last-months', count: 36 }, entity: null },
    { period: { kind: 'between', from: '2022-01-01', to: '2024-12-31' }, entity: null },
  ] as const
).map((page) => ({ ...page, zonings: [ZONING] }));

// --- Data as a client would bring them, all of them positive and none of them protected.

const MONTHS = { month: 1, quarter: 3, year: 12 };
type By = GroupBy | NonNullable<DataRequest['splitBy']>;
function keysOf(by: By, indicator: Indicator, page: OfPage): string[] {
  if (by.kind === 'none') return [];
  if (by.kind === 'time') {
    const count = Math.max(1, Math.floor(monthsOf(page.period) / MONTHS[by.unit]));
    return Array.from({ length: count }, (_, i) => {
      if (by.unit === 'year') return `${2000 + i}`;
      const size = by.unit === 'quarter' ? 4 : 12;
      const rank = (i % size) + 1;
      return `${2000 + Math.floor(i / size)}-${by.unit === 'quarter' ? `Q${rank}` : `${rank}`.padStart(2, '0')}`;
    });
  }
  const { entity } = page;
  const dimension = indicator.dimensions.find(({ id }) => id === by.dimension);
  if (entity && dimension?.zoning === entity.level) return [entity.code];
  return Array.from({ length: Math.min(by.limit, 30) }, (_, i) => `K${i}`);
}
const contours = new Map<string, Loaded['shapes']>();
function contoursOf(keys: readonly string[]) {
  const name = keys.join();
  const known =
    contours.get(name) ??
    shapesOf(...keys.map((key, i) => [key, square(10 * i, 0, 10)] as [string, [number, number][]]));
  contours.set(name, known);
  return known;
}
function load(request: DataRequest, page: OfPage): Loaded {
  const own = pageFor({ data: { from: 'catalogue', request } }, page);
  const compute = (indicator: Indicator, asked: DataRequest): DataResult => {
    // Only some groups are slices.
    const isAge = asked.groupBy.kind === 'dimension' && asked.groupBy.dimension === 'age';
    const point = (key: string, i: number): DataPoint => ({
      ...{ key, label: isAge ? `${5 * i}–${5 * i + 4} ans` : key, value: 10 + i },
      ...(asked.compare !== 'none' && { previous: 8 + i }),
      ...(asked.spread && { spread: { low: 1, q1: 2, median: 3, q3: 4, high: 5 } }),
    });
    const points = keysOf(asked.groupBy, indicator, own).map(point);
    const { groupBy, splitBy } = asked;
    return resultOf({
      ...{ indicator: refOf(indicator), name: indicator.name, unit: indicator.unit },
      ...{ additivity: indicator.additivity, compare: asked.compare, points },
      grouping: groupBy.kind === 'dimension' ? { ...pick(groupBy), name: 'Groupe' } : groupBy,
      total: points.reduce((sum, { value }) => sum + (value ?? 0), 0) || 50,
      ...(splitBy && {
        split: splitBy.kind === 'dimension' ? { ...pick(splitBy), name: 'Série' } : splitBy,
        series: keysOf(splitBy, indicator, own).map((key) => ({
          ...{ key, label: key },
          points: points.map(({ key, label }, i) => ({ key, label, value: 1 + i })),
        })),
      }),
    });
  };
  const indicatorOf = (ref: string) => CATALOGUE.find((one) => refOf(one) === ref) as Indicator;
  const main = indicatorOf(request.indicator);
  return {
    result: compute(main, request),
    others: request.with.map((ref) =>
      compute(indicatorOf(ref), { ...request, splitBy: null, spread: false }),
    ),
    // As the client: nothing is wider than no entity.
    reference:
      request.reference !== null && own.entity
        ? compute({ ...main, name: 'La ville' }, { ...request, groupBy: { kind: 'none' }, splitBy: null })
        : null,
    // Read once a map is chosen: the ones that are not are in `advice.test.ts`.
    shapes: contoursOf(keysOf(request.groupBy, main, own)),
  };
}
const pick = ({ dimension }: { dimension: string }) => ({ kind: 'dimension' as const, dimension });
const requestIn = ({ data }: BlockOf<'chart'>) => {
  if (data.from !== 'catalogue') throw new Error('typed');
  return data.request;
};
const refusalOf = (block: BlockOf<'chart'>, page: OfPage) =>
  chartRefusal(block.kind, chartInputOf(load(requestIn(block), page), block.options));
const charts = QUESTIONS.filter((one): one is Question => !['detail', 'how-much'].includes(one));

/** Every question that can be asked of an indicator on a page. */
function eachChart(
  visit: (block: BlockOf<'chart'>, indicator: Indicator, page: OfPage, name: string) => void,
  pages = PAGES,
) {
  for (const indicator of CATALOGUE)
    for (const [i, page] of pages.entries())
      for (const question of charts) {
        const block = blockFor(question, 'c', indicator, page);
        expect(block === null).toBe(obstacleTo(question, indicator, page) !== null);
        if (block?.type === 'chart') visit(block, indicator, page, `${indicator.id}, page ${i}, ${question}`);
      }
}

test('no question leads to an empty chart', () => {
  eachChart((block, _, page, name) => expect(refusalOf(block, page), name).toBeNull());
});
test('no change of question leads to an empty chart, whatever was chosen before', { timeout: 30_000 }, () => {
  const answers = (): Answers => ({ byQuestion: new Map(), asked: null });
  let seen = 0;
  eachChart((first, indicator, page, name) => {
    const ways = [null, ...splitsOf(indicator, requestIn(first))];
    for (const splitBy of ways)
      for (const own of [undefined, { kind: 'year', year: 2020 } as const])
        for (const entity of [undefined, null, ENTITY])
          for (const next of charts) {
            const block = structuredClone(first);
            Object.assign(block.options, { multiples: splitBy !== null, highlight: 'K1' });
            Object.assign(requestIn(block), { splitBy, ...(splitBy && { spread: false }) });
            if (own) requestIn(block).period = own;
            if (entity !== undefined) requestIn(block).entity = entity;
            if (next === questionOf(block.kind) || obstacleTo(next, indicator, pageFor(block, page)))
              continue;
            // Only from a chart that is there.
            if (refusalOf(block, page)) continue;
            const said = `${name} > ${next}, ${JSON.stringify([splitBy, own, entity])}`;
            const known = answers();
            const before = structuredClone(block);
            const previous = questionOf(block.kind) as Question;
            changeQuestion(known, block, next, indicator, page, load(requestIn(block), page));
            expect(questionOf(block.kind), said).toBe(next);
            expect(refusalOf(block, page), said).toBeNull();
            // And back: the settings are those of before.
            changeQuestion(known, block, previous, indicator, page, load(requestIn(block), page));
            expect(block, said).toEqual(before);
            seen++;
          }
  });
  expect(seen).toBeGreaterThan(1000);
});

// --- Following an advice

type State = { block: BlockOf<'chart'>; page: OfPage; indicators: readonly Indicator[]; zonings: Zoning[] };
const indicatorIn = ({ block }: State) =>
  CATALOGUE.find((one) => refOf(one) === requestIn(block).indicator) as Indicator;
/** What the author does. Undefined: the setting is not in the panel. */
const FOLLOW: Record<Fix, (state: State, kind: BlockOf<'chart'>['kind']) => boolean | undefined> = {
  period: (state) => FOLLOW.longer(state, 'bar'),
  longer: (state) =>
    dated(state, (request) => {
      request.period = { kind: 'between', from: '2020-01-01', to: '2024-12-31' };
    }),
  shorter: (state) =>
    dated(state, (request) => {
      const isByMonth = request.groupBy.kind === 'time' && request.groupBy.unit === 'month';
      request.period = isByMonth ? { kind: 'last-months', count: 5 } : { kind: 'year', year: 2023 };
    }),
  fewer: ({ block }) => {
    const { groupBy } = requestIn(block);
    if (groupBy.kind !== 'dimension' || groupBy.limit <= 3) return undefined;
    groupBy.limit = 3;
    return true;
  },
  fewerSeries: ({ block }) => {
    const { splitBy } = requestIn(block);
    if (splitBy?.kind !== 'dimension' || splitBy.limit <= 2) return undefined;
    splitBy.limit = 2;
    return true;
  },
  groups: (state) => {
    const request = requestIn(state.block);
    const { groupBy } = request;
    const other = indicatorIn(state).dimensions.find(
      ({ id }) => groupBy.kind !== 'dimension' || id !== groupBy.dimension,
    );
    if (!other) return undefined;
    request.groupBy = { kind: 'dimension', dimension: other.id, limit: 10 };
    tidy(request, indicatorIn(state));
    return true;
  },
  zones: (state) => {
    const request = requestIn(state.block);
    const zone = indicatorIn(state).dimensions.find(
      ({ id, zoning }) =>
        zoning && (request.groupBy.kind !== 'dimension' || id !== request.groupBy.dimension),
    );
    if (!zone) return undefined;
    request.groupBy = { kind: 'dimension', dimension: zone.id, limit: 10 };
    tidy(request, indicatorIn(state));
    return true;
  },
  byDate: (state) =>
    dated(state, (request) => {
      request.groupBy = { kind: 'time', unit: indicatorIn(state).date?.finest === 'year' ? 'year' : 'month' };
      tidy(request, indicatorIn(state));
    }),
  split: (state) => splitWith(state),
  splitByGroup: (state) => splitWith(state),
  otherSplit: (state) => splitWith(state),
  plain: ({ block }) => {
    const request = requestIn(block);
    if (!request.splitBy && request.normaliseBy === null) return undefined;
    Object.assign(request, { splitBy: null, normaliseBy: null });
    return true;
  },
  compare: (state) =>
    dated(state, (request) => {
      if (request.compare !== 'none') throw new Error('already compared');
      request.compare = 'previous-year';
    }),
  periods: (state, kind) => FOLLOW.compare(state, kind),
  groupsAndPeriods: (state, kind) => FOLLOW.groups(state, kind) && FOLLOW.compare(state, kind),
  indicator: (state) => {
    // One of those that would do: the words say what is missing.
    const now = indicatorIn(state);
    const other = state.indicators.find(
      (one) => one.id !== now.id && one.additivity === 'sum' && one.measure.kind === 'sum' && one.date,
    );
    if (!other) return undefined;
    changeIndicator(requestIn(state.block), other);
    return true;
  },
  second: (state) => beside(state, 0),
  third: (state) => beside(state, 1),
  secondAndThird: (state) => beside(state, 0) && beside(state, 1),
  reference: (state) => {
    const [first] = indicatorIn(state).references;
    if (!first) return undefined;
    requestIn(state.block).reference = first.id;
    return true;
  },
  entity: ({ block, zonings }) => {
    if (zonings.length === 0) return undefined;
    // Of a wider level than the groups: they stay as many.
    requestIn(block).entity = { level: 'sector', code: 'S1' };
    return true;
  },
  referenceAndEntity: (state, kind) => FOLLOW.reference(state, kind) && FOLLOW.entity(state, kind),
  target: ({ block }) => {
    block.options.target = { value: 30, label: 'Objectif' };
    return true;
  },
  highlight: ({ block, page }) => {
    const [first] = load(requestIn(block), page).result.points;
    if (!first) return undefined;
    block.options.highlight = first.key;
    return true;
  },
  event: ({ block, page }) => {
    const { grouping, points } = load(requestIn(block), page).result;
    if (grouping.kind !== 'time' || !points[0]) return undefined;
    block.options.annotations.push({ kind: 'event', key: points[0].key, label: 'Fête' });
    return true;
  },
  onePanel: ({ block }) => {
    if (!block.options.multiples) return undefined;
    block.options.multiples = false;
    return true;
  },
  again: (state, kind) => {
    draw(state.block, kind, indicatorIn(state));
    return true;
  },
  // By someone else.
  codes: () => true,
  reload: () => true,
};
function dated(state: State, recipe: (request: DataRequest) => void) {
  if (!indicatorIn(state).date) return undefined;
  recipe(requestIn(state.block));
  return true;
}
function splitWith(state: State) {
  const request = requestIn(state.block);
  const { entity } = pageFor(state.block, state.page);
  const by = splitsOf(indicatorIn(state), request).find(
    (one) =>
      JSON.stringify(one) !== JSON.stringify(request.splitBy) && !isCutByOwn(one, indicatorIn(state), entity),
  );
  if (!by) return undefined;
  Object.assign(request, { splitBy: by, spread: false });
  return true;
}
function beside(state: State, rank: number) {
  const request = requestIn(state.block);
  const main = indicatorIn(state);
  // The panel offers each indicator once, for the same groups.
  const others = state.indicators.filter(
    (one) => one.id !== main.id && !request.with.includes(refOf(one)) && knows(one, request.groupBy),
  );
  const other = others.find(({ unit }) => unit === main.unit) ?? others[0];
  if (!other) return undefined;
  request.with[rank] = refOf(other);
  return true;
}

describe('each advice, once followed, makes the form possible or gives another one', () => {
  const said = new Set<string>();
  test.each([
    ['alone in the catalogue, without territories', true, []],
    ['with the others, without territories', false, []],
    ['with the others, and territories', false, [ZONING]],
  ] as const)('%s', { timeout: 30_000 }, (_, isAlone, zonings) => {
    const seen = new Set<string>();
    // A single quarter with an entity, and years.
    const pages = ([PAGES[3], PAGES[6]] as OfPage[]).map((page) => ({ ...page, zonings }));
    eachChart((first, indicator, page, name) => {
      const starts = [
        first,
        ...splitsOf(indicator, requestIn(first))
          .slice(0, 2)
          .map((by) => splitFrom(first, by)),
      ];
      for (const start of starts) {
        if (refusalOf(start, page)) continue;
        const others = CATALOGUE.filter(
          (one) => one.id !== indicator.id && knows(one, requestIn(start).groupBy),
        );
        const beside = structuredClone(start);
        requestIn(beside).with = others.slice(0, 1).map(refOf);
        visit(beside);
        const panels = structuredClone(start);
        panels.options.multiples = true;
        visit(panels);
        const wider = structuredClone(start);
        requestIn(wider).reference = indicator.references[0]?.id ?? null;
        visit(wider);
        const spreadless = structuredClone(start);
        spreadless.kind = 'box-plot';
        requestIn(spreadless).spread = false;
        visit(spreadless);
        visit(start);
      }
      function visit(start: BlockOf<'chart'>) {
        const key = JSON.stringify([start, indicator.id, page]);
        if (seen.has(key)) return;
        seen.add(key);
        for (const question of QUESTIONS) {
          if (question === 'detail') continue;
          for (const { kind, problem } of adviceFor(
            question,
            start,
            load(requestIn(start), page),
            indicator,
            zonings,
          )) {
            if (!problem && kind !== 'box-plot') continue;
            const state: State = {
              ...{ block: structuredClone(start), page, zonings: [...zonings] },
              indicators: isAlone ? [indicator] : CATALOGUE,
            };
            const heard: string[] = [];
            for (;;) {
              const { block } = state;
              const now = indicatorIn(state);
              const loaded = load(requestIn(block), page);
              const advice = adviceFor(question, block, loaded, now, zonings).find(
                (one) => one.kind === kind,
              );
              const where = `${name} > ${kind} : ${heard.join(' > ')}`;
              if (!advice) throw new Error(where);
              if (!advice.problem) {
                // It is as possible as it is said to be.
                draw(block, kind, now);
                expect(refusalOf(block, page), where).toBeNull();
                break;
              }
              const reason = reasonOf(
                ...([kind, advice.problem, requestIn(block)] as const),
                { options: block.options, result: loaded.result },
                {
                  ...{ indicator: now, indicators: state.indicators, zonings: state.zonings },
                  entity: pageFor(block, page).entity,
                },
              );
              if (!reason.fix) break;
              const words = `${reason.why ?? advice.problem} ${reason.fix}`;
              expect(heard, where).not.toContain(words);
              heard.push(words);
              said.add(reason.fix);
              expect(FOLLOW[reason.fix](state, kind), `not in the panel: ${where} > ${words}`).toBe(true);
            }
          }
        }
      }
    }, pages);
  });
  test('and most of them are heard', () => {
    // These come from what is not there: no value, no common code, or no file.
    const missing = (Object.keys(FOLLOW) as Fix[]).filter((fix) => !said.has(fix));
    expect(missing).toEqual(['period', 'codes', 'reload']);
  });
});
test('a map says what to do in the settings that are there, or whom to ask', () => {
  const block = blockFor('where', 'a', REPAIRS, { ...(PAGES[6] as OfPage), zonings: [ZONING] });
  if (block?.type !== 'chart') throw new Error('no map');
  const reason = (kind: 'schematic-map' | 'locator-map', problem: ChartProblem, points: DataPoint[]) =>
    reasonOf(
      ...([kind, problem, requestIn(block)] as const),
      { options: block.options, result: resultOf({ points }) },
      { indicator: REPAIRS, indicators: [REPAIRS], zonings: [ZONING], entity: null },
    );
  const [seen, hidden] = [
    { key: 'Z1', label: 'Z1', value: 9 },
    { key: 'Z2', label: 'Z2', value: null, masked: true as const },
  ];
  expect(reason('schematic-map', 'codes-differ', [seen])).toEqual({ fix: 'codes' });
  expect(reason('locator-map', 'needs-entity', [seen, hidden])).toEqual({ why: 'shown', fix: 'highlight' });
  // Nothing to choose: the setting is not there.
  expect(reason('locator-map', 'needs-entity', [hidden, hidden])).toEqual({ why: 'shown', fix: 'longer' });
});
const splitFrom = (block: BlockOf<'chart'>, by: DataRequest['splitBy']) => {
  const split = structuredClone(block);
  Object.assign(requestIn(split), { splitBy: by, spread: false });
  return split;
};
