import {
  type Action,
  type Block,
  chartKindSchema,
  contextOf,
  type Definition,
  type GroupBy,
  type Indicator,
  newDefinition,
  type Period,
  pageOf,
  parseDefinition,
  prepareCharts,
  type Subject,
  type Variant,
} from '@mapstudio/core';
import { judgePage } from '@mapstudio/data';
import { FAILURE_RATE, LOCATED, PARTS, SECTORS, ZONES } from '@mapstudio/data/testing';
import { beforeAll, describe, expect, it } from 'vitest';
import { groups, resultOf } from '../../../core/src/charts/testing/index.ts';
import { dataBlock, refOf } from '../blocks/data-blocks.ts';
import { type BlockData, isData } from '../data/bindings.ts';
import { todayIn } from '../data/today.ts';
import { autoTexts } from '../page/auto-text.ts';
import { ready } from '../page/testing.ts';
import { applierOf, applyActions, type ListTools, stableIds, toolsAt } from './apply.ts';
import { isApplied, stepsOf } from './preview.ts';
import { suggestionsFor } from './suggest.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));

const { entityFields, dimensions, references } = LOCATED;
const located = (one: Indicator): Indicator => ({ ...one, entityFields, dimensions, references });
// The number of different persons is never shown with a threshold.
const PEOPLE = { ...LOCATED, id: 'people', measure: { kind: 'distinct', field: 'person' } } as Indicator;
const indicators = [LOCATED, located(PARTS), located(FAILURE_RATE), PEOPLE];
// Said by the catalogue alone.
const thresholds = [{ layer: LOCATED.source.layerUrl, threshold: 11 }];
const settings = {
  ...{ indicators, thresholds, zonings: [ZONES, SECTORS], skins: [], timeZone: 'UTC' },
  subjects: [{ id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null }] as Subject[],
};
const tools = (): ListTools => {
  let count = 0;
  return {
    ...{ page: 0, settings, facts: new Map(), idOf: stableIds(() => `new-${++count}`) },
    entities: new Map([['e1', { level: ZONES.id, code: 'Z01' }]]),
    settle: ({ definition }: Variant) => definition,
  };
};
const MONTHS: GroupBy = { kind: 'time', unit: 'month' };
const BY_ZONE: GroupBy = { kind: 'dimension', dimension: 'zone', limit: 10 };
const YEAR: Period = { kind: 'year', year: 2024 };

/** A figure, and one or two charts that ask this. */
function page(request: object, period: Period = YEAR, charts = 1): Definition {
  const definition = newDefinition('page-1');
  Object.assign(definition.parameters, { period, subject: 'workshop' });
  const blocks: Block[] = [dataBlock('kpi', 'kpi-1', LOCATED)];
  for (let i = 1; i <= charts; i++) {
    const block = dataBlock('chart', `chart-${i}`, LOCATED);
    if (block.data.from === 'catalogue') Object.assign(block.data.request, request);
    blocks.push(block);
  }
  pageOf(definition).blocks = blocks;
  return parseDefinition(definition);
}
/** Why each block is refused, by the rule itself. */
function refusedIn(definition: Definition): string[] {
  const blocks = pageOf(definition).blocks.flatMap((block) => {
    if (!isData(block) || block.data.from !== 'catalogue') return [];
    const { request } = block.data;
    return [
      [{ indicator: indicators.find((one) => refOf(one) === request.indicator) as Indicator, request }],
    ];
  });
  const scope = { ...definition.parameters, today: todayIn('UTC').toString(), timeZone: 'UTC' };
  return judgePage(blocks, scope, thresholds).flatMap((one) => ('reason' in one ? [one.reason] : []));
}
const run = (base: Definition, ...actions: Action[]) => stepsOf(actions, base, tools());

const PAGES = [YEAR, { kind: 'last-months', count: 24 } as const].flatMap((period) =>
  [{ groupBy: MONTHS }, { groupBy: BY_ZONE }, { groupBy: MONTHS, compare: 'previous-period' }].map(
    (request) => page(request, period),
  ),
);
const ACTIONS: Action[] = [
  ...indicators.flatMap((one): Action[] => [
    { do: 'add-data', as: 'chart', indicator: refOf(one), slot: null, kind: null },
    { do: 'add-data', as: 'kpi', indicator: refOf(one), slot: null, kind: null },
    { do: 'set-indicator', block: 'chart-1', indicator: refOf(one) },
  ]),
  ...[MONTHS, BY_ZONE, { ...BY_ZONE, dimension: 'sector' }].map(
    (by): Action => ({ do: 'set-grouping', block: 'chart-1', by }),
  ),
  ...(['none', 'previous-year', 'previous-period'] as const).flatMap((compare): Action[] => [
    { do: 'set-compare', block: 'kpi-1', compare },
    { do: 'set-compare', block: 'chart-1', compare },
  ]),
  ...['page', 'kpi-1'].flatMap((target): Action[] => [
    { do: 'set-period', target, period: { kind: 'last-months', count: 36 } },
    { do: 'set-entity', target, entity: 'e1' },
  ]),
  { do: 'remove', blocks: ['kpi-1'] },
  { do: 'create', subject: 'workshop', entity: null, period: YEAR, format: 'square', angle: 'change' },
];

describe('whatever is applied to a page that the thresholds accept, they accept it still', () => {
  const reasons = new Set<string>();
  let applied = 0;
  // One by one: together, they come near the time of a test on a slow machine.
  it.each(PAGES.map((base, index) => ({ base, index })))('page $index', ({ base }) => {
    expect(refusedIn(base)).toEqual([]);
    for (const first of ACTIONS)
      for (const second of ACTIONS) {
        const { steps, definition } = run(base, first, second);
        const about = JSON.stringify([base.parameters.period, first, second]);
        expect(refusedIn(definition), about).toEqual([]);
        applied += steps.filter(isApplied).length;
        for (const step of steps) if ('refused' in step) reasons.add(step.refused);
      }
  });
  it('enough was applied, and refused for each reason', () => {
    expect(applied).toBeGreaterThan(1000);
    expect([...reasons]).toEqual(
      expect.arrayContaining(
        ['compare', 'entity', 'grouping', 'measure', 'period'].map((one) => `protected-${one}`),
      ),
    );
  });
});
it('what the thresholds refuse is left out with its reason, and the rest is applied', () => {
  const [base] = PAGES as [Definition];
  const actions: Action[] = [
    { do: 'add-data', as: 'chart', indicator: refOf(PEOPLE), slot: null, kind: null },
    { do: 'add-text', role: 'body' },
  ];
  const [refused, text] = run(base, ...actions).steps;
  const protection = { refused: 'protected-measure', label: 'Ajouter le graphique « Réparations »' };
  expect(refused).toEqual({ index: 0, ...protection });
  expect(text).toMatchObject({ blocks: [expect.any(String)] });
  const all = applyActions(actions, base, tools());
  expect(all.refused).toEqual([{ index: 0, ...protection }]);
  expect(all.applied?.blocks).toHaveLength(1);
  // Nothing is left to apply.
  expect(applyActions(actions.slice(0, 1), base, tools()).applied).toBeNull();
});
it('two charts are regrouped one after the other, and neither alone', () => {
  const base = page({ groupBy: MONTHS }, YEAR, 2);
  const both = ['chart-1', 'chart-2'].map((block): Action => ({ do: 'set-grouping', block, by: BY_ZONE }));
  const { steps, definition } = run(base, ...both);
  expect(steps.every(isApplied)).toBe(true);
  expect(refusedIn(definition)).toEqual([]);
  expect(applyActions(both, base, tools()).refused).toEqual([]);
  expect(run(base, ...both.slice(0, 1)).steps[0]).toMatchObject({ refused: 'protected-grouping' });
});
it('a page that was refused before can still be changed, and mended', () => {
  const base = page({ groupBy: MONTHS }, YEAR, 2);
  const last = pageOf(base).blocks[2];
  if (last && isData(last) && last.data.from === 'catalogue') last.data.request.groupBy = { ...BY_ZONE };
  expect(refusedIn(base)).toEqual(['protected-grouping']);
  const mend: Action = { do: 'set-grouping', block: 'chart-2', by: MONTHS };
  const { steps, definition } = run(base, { do: 'add-text', role: 'body' }, mend);
  expect(steps.every(isApplied)).toBe(true);
  expect(refusedIn(definition)).toEqual([]);
});
it('a comparison is only suggested where the thresholds accept it', () => {
  const months = resultOf({ total: 400, grouping: { kind: 'time', unit: 'month' }, points: [] });
  const compares = PAGES.map((definition) => {
    const results = new Map([
      ['kpi-1', ready(resultOf({ total: 400 }))],
      ['chart-1', ready(months)],
    ]);
    const found = suggestionsFor({
      ...{ definition, page: 0, selection: [], results, settings },
      canApply: (action) => 'recipe' in applierOf(action, definition, toolsAt(0, tools())),
    });
    for (const { label, actions } of found)
      expect(refusedIn(run(definition, ...actions).definition), label).toEqual([]);
    return found.some(({ actions }) => actions.some((one) => one.do === 'set-compare'));
  });
  // Over a year only: over 24 months a day would count twice, and one comparison excludes the other.
  expect(compares).toEqual([true, true, false, false, false, false]);
});
it('the facts of a layer with a threshold leave without any of its numbers', () => {
  const [, base] = PAGES as [Definition, Definition];
  const results = new Map<string, BlockData>([
    ['kpi-1', ready(resultOf({ total: 7391, indicator: refOf(LOCATED) }))],
    [
      'chart-1',
      ready(resultOf({ total: 7391, points: groups(4217, 2153, 1021), indicator: refOf(LOCATED) })),
    ],
  ]);
  const versions = new Map([
    [refOf(LOCATED), { status: 'ready', indicator: LOCATED, retired: false, isRaised: true } as const],
  ]);
  const { facts } = autoTexts(base, pageOf(base).blocks.filter(isData), results, {
    ...{ versions, subjects: settings.subjects },
  });
  expect(JSON.stringify(facts)).toContain('57.1');
  const { context } = contextOf({
    ...{ definition: base, page: 0, selection: [], request: 'résume', settings, entities: [], templates: [] },
    ...{ can: ['add-text'], kinds: [], facts },
  });
  expect(context.facts.length).toBeGreaterThan(0);
  expect(JSON.stringify(context)).not.toMatch(/7391|4217|2153|1021|57[.,]1/);
});
