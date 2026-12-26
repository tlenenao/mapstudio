import {
  ACTION_NAMES,
  type Action,
  type Block,
  type BlockOf,
  type ChartKind,
  chartKindSchema,
  chartRefusal,
  contextOf,
  type DataResult,
  type Definition,
  type GroupBy,
  type Indicator,
  inputOf,
  newDefinition,
  pageOf,
  prepareCharts,
  replySchemaFor,
} from '@mapstudio/core';
import { beforeAll, expect, test, vi } from 'vitest';
import { byMonth, groups, resultOf } from '../../../core/src/charts/testing/index.ts';
import { INDICATORS, subjectOf, ZONINGS } from '../../../core/src/create/testing/index.ts';
import { dataBlock, emptyText } from '../blocks/data-blocks.ts';
import type { Loaded } from '../data/bindings.ts';
import type { BlockData } from '../data/useBlockData.ts';
import { type SuggestInput, suggestionsFor } from './suggest.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));

const settings = {
  subjects: ['repairs', 'stock', 'members'].map((id) => subjectOf(id)),
  indicators: INDICATORS,
  zonings: ZONINGS,
  thresholds: [],
};
const indicator = (id: string): Indicator => {
  const found = INDICATORS.find((one) => one.id === id);
  if (!found) throw new Error(`no indicator ${id}`);
  return found;
};
const REPAIRS = indicator('repairs');
// Without a date.
const ITEMS = indicator('items');
const MONTHS: GroupBy = { kind: 'time', unit: 'month' };

function page(blocks: Block[], parameters: Partial<Definition['parameters']> = {}): Definition {
  const definition = newDefinition('page-1');
  Object.assign(definition.parameters, parameters);
  pageOf(definition).blocks = blocks;
  return definition;
}
function chart(kind: ChartKind, one = REPAIRS, request: object = {}, id = 'main-1'): BlockOf<'chart'> {
  const block = dataBlock('chart', id, one) as BlockOf<'chart'>;
  if (block.data.from === 'catalogue') Object.assign(block.data.request, request);
  return { ...block, kind };
}
const loadedOf = (result: DataResult): Loaded => ({ result, others: [], reference: null });
const ready = (result: DataResult, id = 'main-1') =>
  new Map<string, BlockData>([[id, { status: 'ready', loaded: loadedOf(result) }]]);
const suggest = (definition: Definition, more: Partial<SuggestInput> = {}) =>
  suggestionsFor({
    ...{ definition, page: 0, selection: [], results: new Map(), settings, canApply: () => true },
    ...more,
  });
const actionsOf = (...input: Parameters<typeof suggest>) =>
  suggest(...input).flatMap(({ actions }) => actions);
const kindsOf = (actions: readonly Action[]) =>
  actions.flatMap((one) => (one.do === 'set-chart' ? (one.kind as ChartKind) : []));
const angles = (actions: readonly Action[]) =>
  actions.flatMap((one) => (one.do === 'create' ? one.angle : []));

/** What the model would see of this page, with every action. */
const seen = (definition: Definition) =>
  contextOf({
    ...{
      definition,
      page: 0,
      selection: [],
      request: '',
      can: ACTION_NAMES,
      settings: { ...settings, skins: [] },
    },
    ...{ entities: [], templates: [], kinds: chartKindSchema.options, facts: [] },
  }).context;

test('bars by month: a curve first, never the form that is there', () => {
  const block = chart('bar', REPAIRS, { groupBy: MONTHS, compare: 'previous-year' });
  const input = { selection: ['main-1'], results: ready(byMonth([4, 6, 5, 8, 7, 9])) };
  const [first, ...others] = suggest(page([block]), input);
  expect(first).toEqual({
    label: 'Changer de forme : Courbe',
    actions: [{ do: 'set-chart', block: 'main-1', kind: 'line' }],
  });
  expect(kindsOf(others.flatMap(({ actions }) => actions))).not.toContain('bar');
  // From a curve, the others for the same question.
  const line = kindsOf(actionsOf(page([{ ...block, kind: 'line' }]), input));
  expect(line).toEqual(['area']);
});
test('no form is proposed that cannot show these data', () => {
  const results = {
    zones: resultOf(),
    months: byMonth([4, 6, 5, 8, 7, 9]),
    ratio: resultOf({ additivity: 'ratio' }),
    many: resultOf({ points: groups(...Array.from({ length: 30 }, (_, i) => i + 1)) }),
    negative: resultOf({ points: groups(3, -2, 5) }),
    hidden: resultOf({ points: [], total: null, totalMasked: true }),
    empty: resultOf({ points: [], total: null }),
  };
  let seen = 0;
  for (const [name, result] of Object.entries(results))
    for (const kind of chartKindSchema.options) {
      const actions = actionsOf(page([chart(kind, ITEMS)]), {
        selection: ['main-1'],
        results: ready(result),
      });
      for (const other of kindsOf(actions)) {
        seen += 1;
        expect(other, name).not.toBe(kind);
        expect(chartRefusal(other, inputOf(result)), `${name}: ${kind} to ${other}`).toBeNull();
      }
      if (name === 'hidden' || name === 'empty') expect(kindsOf(actions)).toEqual([]);
    }
  expect(seen).toBeGreaterThan(20);
});
test('no form without data of its own: an error, a wait, a block that is not chosen, or two of them', () => {
  const [one, two] = [chart('bar', ITEMS), chart('bar', ITEMS, {}, 'main-2')];
  const kinds = (selection: string[], data: BlockData | undefined, ...blocks: Block[]) =>
    kindsOf(actionsOf(page(blocks), { selection, results: new Map(data ? [['main-1', data]] : []) }));
  const good: BlockData = { status: 'ready', loaded: loadedOf(resultOf()) };
  expect(kinds(['main-1'], good, one)).not.toEqual([]);
  expect(kinds(['main-1'], { status: 'error', message: 'Refusé.' }, one)).toEqual([]);
  // The last value may be that of another question.
  expect(kinds(['main-1'], { status: 'loading', previous: loadedOf(resultOf()) }, one)).toEqual([]);
  expect(kinds(['main-1'], undefined, one)).toEqual([]);
  expect(kinds([], good, one)).toEqual([]);
  expect(kinds(['main-1', 'main-2'], good, one, two)).toEqual([]);
});

const COMPARE: Action = { do: 'set-compare', block: 'main-1', compare: 'previous-year' };
const PAIR: Action = { do: 'set-chart', block: 'main-1', kind: 'grouped-bar' };
const compared = (block: Block, result: DataResult | BlockData = resultOf(), selection = ['main-1']) =>
  suggest(page([block]), {
    selection,
    results: 'status' in result ? new Map([['main-1', result]]) : ready(result),
  }).find(({ actions }) => actions.some((one) => one.do === 'set-compare'));

test('a figure with a date, not compared yet', () => {
  const kpi = dataBlock('kpi', 'main-1', REPAIRS);
  const end = { label: 'Comparer « Indicateur repairs » à l’année précédente', actions: [COMPARE] };
  expect(compared(kpi)).toEqual(end);
  // Without a choice, the page. Its name says which block it is.
  expect(compared(kpi, resultOf(), [])).toEqual(end);
  // Another choice: not this one.
  expect(compared(kpi, resultOf(), ['title-1'])).toBeUndefined();
  expect(compared(kpi, { status: 'error', message: 'Refusé.' })).toBeUndefined();
  if (kpi.data.from === 'catalogue') kpi.data.request.compare = 'previous-period';
  expect(compared(kpi)).toBeUndefined();
});
test('no comparison without a date, nor for an indicator that is not known', () => {
  expect(compared(dataBlock('kpi', 'main-1', ITEMS))).toBeUndefined();
  expect(compared(dataBlock('kpi', 'main-1', { ...REPAIRS, version: 1 }))).toBeUndefined();
});
test('the comparison of a chart takes a form that shows it, and says so', () => {
  const months = byMonth([4, 6, 5, 8, 7, 9]);
  expect(compared(chart('bar'))).toEqual({
    label: 'Comparer « Indicateur repairs » à l’année précédente, en barres groupées',
    actions: [COMPARE, PAIR],
  });
  expect(compared(chart('line', REPAIRS, { groupBy: MONTHS }), months)?.actions).toEqual([COMPARE, PAIR]);
  expect(compared(chart('dumbbell'))).toEqual({
    label: 'Comparer « Indicateur repairs » à l’année précédente',
    actions: [COMPARE],
  });
  // It would change nothing that is seen.
  expect(compared(chart('donut'))).toBeUndefined();
});
test.each<[string, object]>([
  ['a second indicator', { with: ['delay@2'] }],
  ['a second grouping', { splitBy: { kind: 'dimension', dimension: 'kind', limit: 5 } }],
  ['a reference', { reference: 'all' }],
  ['the spread', { spread: true }],
])('a comparison never takes the place of %s', (_, request) => {
  for (const kind of ['bar', 'dumbbell', 'reference-bar', 'box-plot'] as const)
    expect(compared(chart(kind, REPAIRS, request))).toBeUndefined();
});
test('no comparison of a chart that would not hold it, or that is not there', () => {
  const values = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
  const line = chart('line', REPAIRS, { groupBy: MONTHS });
  expect(compared(line, byMonth(values(12)))).toBeDefined();
  expect(compared(line, byMonth(values(13)))).toBeUndefined();
  expect(compared(chart('bar'), resultOf({ points: groups(...values(24)) }))).toBeDefined();
  expect(compared(chart('bar'), resultOf({ points: groups(...values(25)) }))).toBeUndefined();
  const years = { ...byMonth([4, 6, 5]), grouping: { kind: 'time' as const, unit: 'year' as const } };
  expect(compared(line, years)).toBeUndefined();
  expect(compared(chart('bar'), { status: 'loading', previous: loadedOf(resultOf()) })).toBeUndefined();
  expect(compared(chart('bar'), { status: 'error', message: 'Refusé.' })).toBeUndefined();
});

/** The forms that are proposed for this one, whatever the question. */
const others = (kind: ChartKind, more: Partial<Loaded>, options: object = {}) => {
  const block = chart(kind);
  Object.assign(block.options, options);
  const loaded = { ...loadedOf(resultOf()), ...more };
  return kindsOf(
    actionsOf(page([block]), {
      ...{ selection: ['main-1'], canApply: (one) => one.do === 'set-chart' },
      results: new Map([['main-1', { status: 'ready', loaded }]]),
    }),
  );
};
test('another form never loses what is shown', () => {
  const before = (result: DataResult): DataResult => ({
    ...{ ...result, compare: 'previous-year' },
    points: result.points.map((point) => ({ ...point, previous: 3 })),
  });
  const months = byMonth([4, 6, 5, 8, 7, 9]);
  // The year before is drawn: a curve would lose it.
  expect(others('grouped-bar', { result: before(months) })).toEqual([]);
  expect(others('grouped-bar', { result: before(resultOf()) })).toEqual(['dumbbell']);
  // It is asked for, but these bars do not draw it: nothing is lost.
  expect(others('bar', { result: before(months) })).toContain('line');
  const series = ['Vélos', 'Trottinettes'].map((label, i) => ({
    ...{ key: `s${i}`, label, points: months.points },
  }));
  const cut = {
    ...{ ...months, series },
    split: { kind: 'dimension', dimension: 'kind' },
  } as unknown as DataResult;
  // The total alone.
  for (const kind of others('stacked-area', { result: cut })) expect(['line', 'area']).not.toContain(kind);
  // One chart for each series.
  const small = others('line', { result: cut }, { multiples: true });
  for (const kind of small) expect(['bar', 'area', 'lollipop']).toContain(kind);
  // Its line would be lost.
  expect(others('reference-bar', { reference: resultOf() })).toEqual([]);
  // Its second indicator.
  expect(others('dumbbell', { others: [resultOf()] })).toEqual([]);
});

test('an empty page with a subject: two angles, then an indicator', () => {
  const definition = page([emptyText('title', 'title-1')], { subject: 'repairs' });
  expect(suggest(definition)).toEqual(
    [
      {
        label: 'Composer une nouvelle page : évolution',
        actions: [
          {
            ...{ do: 'create', subject: 'repairs', entity: null, format: 'a4-portrait', angle: 'change' },
            period: { kind: 'last-complete', unit: 'year' },
          },
        ],
      },
      { label: 'Composer une nouvelle page : vue d’ensemble', actions: [{ angle: 'overview' }] },
      {
        label: 'Ajouter le chiffre clé « Indicateur repairs »',
        actions: [{ do: 'add-data', as: 'kpi', indicator: 'repairs@2', slot: null, kind: null }],
      },
    ].map((one) =>
      expect.objectContaining({
        label: one.label,
        actions: one.actions.map((a) => expect.objectContaining(a)),
      }),
    ),
  );
});
test('the only subject of the catalogue is that of a page without one', () => {
  const only = { ...settings, subjects: [subjectOf('members')] };
  expect(actionsOf(page([]), { settings: only })).toMatchObject([
    // Alone in its subject: no other page can be made, so none is announced.
    { do: 'create', subject: 'members', angle: 'figure' },
    { do: 'add-data', indicator: 'members@2' },
  ]);
  // The subject of the page has left the catalogue: another one does not take its place.
  expect(suggest(page([], { subject: 'gone' }), { settings: only })).toEqual([]);
  // Among several, only the person can choose.
  expect(suggest(page([]))).toEqual([]);
});
test('a page with data keeps them: no indicator is added', () => {
  const actions = actionsOf(page([dataBlock('kpi', 'main-1', ITEMS)], { subject: 'stock' }));
  expect(actions.map((one) => one.do)).toEqual(['create', 'create']);
});
test('the entity of the page is kept, or no page is composed', () => {
  const definition = page([], { subject: 'repairs', entity: { level: 'sector', code: 'S1' } });
  expect(actionsOf(definition, { entityKey: 'e1' })[0]).toMatchObject({ angle: 'portrait', entity: 'e1' });
  // Without its short key, it would be lost.
  expect(angles(actionsOf(definition))).toEqual([]);
  // The code itself never leaves.
  expect(JSON.stringify(suggest(definition, { entityKey: 'e1' }))).not.toContain('S1');
});
test('an indicator without data for this entity is not suggested', () => {
  const [first, second] = [
    { ...ITEMS, id: 'nowhere', entityFields: {} },
    { ...ITEMS, id: 'somewhere', entityFields: { sector: 'sector' } },
  ];
  const definition = page([], { subject: 'stock', entity: { level: 'sector', code: 'S1' } });
  const actions = actionsOf(definition, { settings: { ...settings, indicators: [first, second] } });
  expect(actions).toMatchObject([{ do: 'add-data', indicator: 'somewhere@2' }]);
});

test('an empty catalogue: nothing', () => {
  const empty = { subjects: [], indicators: [], zonings: [], thresholds: [] };
  expect(suggest(page([], { subject: 'repairs' }), { settings: empty })).toEqual([]);
  expect(suggest(page([]), { settings: empty })).toEqual([]);
  expect(suggest(page([], { subject: 'gone' }))).toEqual([]);
});

const PAGES: [string, Definition, Partial<SuggestInput>][] = [
  ['empty', page([], { subject: 'repairs' }), {}],
  ['entity', page([], { subject: 'repairs', entity: { level: 'zone', code: 'Z1' } }), { entityKey: 'e1' }],
  [
    'bars by month',
    page([chart('bar', REPAIRS, { groupBy: MONTHS })], { subject: 'repairs' }),
    { selection: ['main-1'], results: ready(byMonth([4, 6, 5, 8, 7, 9])) },
  ],
  [
    'bars by zone',
    page([chart('bar', ITEMS)], { subject: 'stock' }),
    { selection: ['main-1'], results: ready(resultOf()) },
  ],
  ['figure', page([dataBlock('kpi', 'main-1', REPAIRS)], { subject: 'repairs' }), {}],
];
test.each(PAGES)('%s: four at most, each one that a reply could hold', (_name, definition, input) => {
  const all = suggest(definition, input);
  expect(all.length).toBeGreaterThan(0);
  expect(all.length).toBeLessThanOrEqual(4);
  expect(new Set(all.map(({ label }) => label)).size).toBe(all.length);
  const schema = replySchemaFor(seen(definition));
  for (const { label, actions } of all) {
    const reply = { say: label, result: { kind: 'act', actions, again: false } };
    expect(schema.safeParse(reply).error).toBeUndefined();
  }
  // Always the same, in the same order.
  expect(suggest(definition, input)).toEqual(all);
});
test.each(PAGES)(
  '%s: nothing that the editor refuses, and the next one takes its place',
  (_name, definition, input) => {
    const all = new Set<string>();
    const canApply = vi.fn((action: Action) => {
      all.add(JSON.stringify(action));
      return true;
    });
    suggest(definition, { ...input, canApply });
    for (const refused of all) {
      const left = actionsOf(definition, { ...input, canApply: (one) => JSON.stringify(one) !== refused });
      expect(left.map((one) => JSON.stringify(one))).not.toContain(refused);
    }
    expect(suggest(definition, { ...input, canApply: () => false })).toEqual([]);
  },
);
test('a refused form or angle leaves its place to the next', () => {
  const definition = page([], { subject: 'repairs' });
  const canApply = (one: Action) => one.do !== 'create' || one.angle !== 'change';
  const left = angles(actionsOf(definition, { canApply }));
  expect(left).toHaveLength(2);
  expect(left).not.toContain('change');
});
test('a check that throws refuses', () => {
  const canApply = () => {
    throw new Error('gone');
  };
  expect(suggest(page([], { subject: 'repairs' }), { canApply })).toEqual([]);
});

test('of several pages, only the blocks of the one shown', () => {
  const bars = (id: string) => ({ ...chart('bar', REPAIRS, { groupBy: MONTHS }), id });
  const pages = page([bars('main-1')]);
  pages.pages.push({ id: 'page-2', grid: null, blocks: [bars('main-2')] });
  const results = new Map([...ready(byMonth([4, 6, 5])), ...ready(byMonth([4, 6, 5]), 'main-2')]);
  const blocks = actionsOf(pages, { page: 1, results }).flatMap((one) => ('block' in one ? [one.block] : []));
  expect(new Set(blocks)).toEqual(new Set(['main-2']));
});
