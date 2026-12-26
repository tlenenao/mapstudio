import {
  type Action,
  type DataResult,
  type Definition,
  type Fact,
  pageOf,
  parseDefinition,
  prepareCharts,
  type Subject,
  type Variant,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resultOf } from '../../../core/src/charts/testing/index.ts';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { dataBlock } from '../blocks/data-blocks.ts';
import type { BlockData } from '../data/bindings.ts';
import { definitionOf, textBlock } from '../editor/testing.ts';
import { ready } from '../page/testing.ts';
import { type ListTools, stableIds } from './apply.ts';
import type { Names } from './names.ts';
import {
  changesOf,
  createLook,
  isLoading,
  isOutdated,
  LOOK_MS,
  marksOf,
  type Shown,
  settledOf,
  stepsOf,
} from './preview.ts';

beforeAll(() => prepareCharts(['bar', 'line']));

const SUBJECT = { id: 'workshop', name: 'Réparations', icon: null } as Subject;
const tools = {
  settings: {
    indicators: [REPAIRS],
    subjects: [SUBJECT],
    zonings: [],
    skins: [],
    timeZone: 'UTC',
    thresholds: [],
  },
  entities: new Map(),
  facts: new Map(),
  page: 0,
  settle: ({ definition }: Variant) => definition,
};
const base = parseDefinition(
  definitionOf(
    textBlock('text-1', 'banner', 0),
    dataBlock('kpi', 'kpi-1', REPAIRS),
    dataBlock('chart', 'chart-1', REPAIRS),
  ),
);
const proposal = (...actions: Action[]) => {
  let count = 0;
  const idOf = stableIds(() => `new-${++count}`);
  return (page: Definition, more: Partial<ListTools> = {}, isOff?: (index: number) => boolean) =>
    stepsOf(actions, page, { ...tools, idOf, ...more }, isOff);
};
const YEAR: Action = { do: 'set-period', target: 'page', period: { kind: 'year', year: 2023 } };
const ADD: Action = { do: 'add-text', role: 'body' };
const REMOVE: Action = { do: 'remove', blocks: ['text-1'] };
const GONE: Action = { do: 'remove', blocks: ['gone'] };
const refusals = (steps: readonly object[]) => steps.map((step) => ('refused' in step ? step.refused : null));

describe('the steps', () => {
  it('leave the page as it was, and make the new one', () => {
    const before = JSON.stringify(base);
    const { definition } = proposal(YEAR, ADD, REMOVE)(base, tools);
    expect(JSON.stringify(base)).toBe(before);
    expect(definition.parameters.period).toEqual({ kind: 'year', year: 2023 });
    expect(pageOf(definition).blocks.map(({ id }) => id)).toEqual(['kpi-1', 'chart-1', 'new-1']);
  });
  it('go on after one that is refused, or left out', () => {
    const three = proposal(YEAR, GONE, ADD);
    expect(refusals(three(base, tools).steps)).toEqual([null, 'gone', null]);
    const { steps, definition } = three(base, tools, (index) => index === 0);
    expect(refusals(steps)).toEqual(['off', 'gone', null]);
    expect(definition.parameters.period).toEqual(base.parameters.period);
  });
  it('refuse what depends on a step left out', () => {
    const twice = proposal(REMOVE, REMOVE);
    expect(refusals(twice(base, tools).steps)).toEqual([null, 'gone']);
    expect(refusals(twice(base, tools, (index) => index === 0).steps)).toEqual(['off', null]);
  });
  it('give the same blocks each time, whatever is left out before them', () => {
    const stepsOf = proposal(ADD, ADD);
    const ids = (isOff?: (index: number) => boolean) =>
      pageOf(stepsOf(base, tools, isOff).definition)
        .blocks.map(({ id }) => id)
        .filter((id) => id.startsWith('new'));
    expect(ids()).toEqual(['new-1', 'new-2']);
    expect(ids((index) => index === 0)).toEqual(['new-2']);
    expect(ids()).toEqual(['new-1', 'new-2']);
  });
});

const hidden = resultOf({ total: null, totalMasked: true, points: [] });

describe('what changes', () => {
  const after = proposal(YEAR, ADD, REMOVE)(base, tools);
  const change = (from: DataResult, to: DataResult, names: Names = tools) =>
    changesOf(
      base,
      after,
      { before: new Map([['kpi-1', ready(from)]]), after: new Map([['kpi-1', ready(to)]]) },
      names,
    );
  it('is named: added, changed, removed', () => {
    const { shown, removed } = marksOf(base, after);
    expect([...shown]).toEqual([
      ['kpi-1', 'changed'],
      ['chart-1', 'changed'],
      ['new-1', 'added'],
    ]);
    expect(removed.map(({ id }) => id)).toEqual(['text-1']);
  });
  it('gives the totals as the page writes them', () => {
    expect(change(resultOf({ total: 1240 }), resultOf({ total: 980 }))).toMatchObject([
      { block: 'kpi-1', value: { before: '1\u202f240', after: '980' } },
    ]);
    expect(change(resultOf({ total: 980 }), resultOf({ total: 980 }))).toEqual([]);
    expect(change(resultOf({ total: 980 }), resultOf({ total: null }))).toMatchObject([
      { value: { after: 'Non disponible' } },
    ]);
  });
  it('gives no value of a layer with a threshold: its difference would tell a small number', () => {
    // Of the catalogue only: no indicator of the page has a threshold.
    const thresholds = [{ layer: REPAIRS.source.layerUrl, threshold: 11 }];
    const names = { settings: { ...tools.settings, thresholds } };
    for (const [from, to] of [
      [hidden, resultOf({ total: 1240 })],
      [resultOf({ total: 1240 }), hidden],
      [resultOf({ total: 1240 }), resultOf({ total: 1237 })],
    ] as const) {
      const changes = change(from, to, names);
      expect(changes).toMatchObject([{ block: 'kpi-1', value: null }]);
      expect(JSON.stringify(changes)).not.toMatch(/12/);
    }
    const unread = { settings: { ...tools.settings, indicators: [] } };
    expect(change(resultOf({ total: 9 }), resultOf({ total: 8 }), unread)).toMatchObject([{ value: null }]);
  });
  it('gives no value of a statistic of the author: nobody judged its layer', () => {
    const own = (definition: Definition) => {
      const next = structuredClone(definition);
      for (const block of next.pages[0]?.blocks ?? [])
        if (block.id === 'kpi-1' && block.type === 'kpi') block.data = ownData('kpi-1');
      return next;
    };
    const results = (total: number) => new Map([['kpi-1', ready(resultOf({ total }))]]);
    expect(
      changesOf(
        own(base),
        { ...after, definition: own(after.definition) },
        { before: results(9), after: results(8) },
        tools,
      ),
    ).toMatchObject([{ block: 'kpi-1', value: null }]);
  });
  it('says nothing of data that are not there', () => {
    const results = new Map<string, BlockData>([['kpi-1', { status: 'loading' }]]);
    expect(changesOf(base, after, { before: results, after: results }, tools)).toEqual([]);
    expect(isLoading(base, results)).toBe(true);
    const failed: BlockData = { status: 'error', message: 'non' };
    expect(
      isLoading(
        base,
        new Map([
          ['kpi-1', failed],
          ['chart-1', failed],
        ]),
      ),
    ).toBe(false);
  });
});

it('chooses the forms of a new page from its data, under the same blocks', () => {
  const create: Action = {
    ...{ do: 'create', subject: SUBJECT.id, entity: null, format: 'square', angle: null },
    period: { kind: 'last-complete', unit: 'year' },
  };
  const stepsOf = proposal(create);
  const seen = vi.fn();
  const first = stepsOf(base, {
    ...tools,
    settle: (variant) => {
      seen(Object.keys(variant.wants).every((id) => id.startsWith('new-')));
      return settledOf(variant, new Map());
    },
  });
  expect(seen).toHaveBeenCalledWith(true);
  const again = stepsOf(base, { ...tools, settle: () => first.definition });
  expect(pageOf(again.definition).blocks).toEqual(pageOf(first.definition).blocks);
});

describe('the look of the next turn', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const keys = { entities: new Map(), facts: new Map() };
  const without = { definition: base, facts: [] };
  const lookWith = (shown: Promise<Shown>) => {
    const contextOf = vi.fn();
    return { contextOf, look: createLook({ change: () => ({ definition: base, shown }), contextOf }) };
  };
  it('waits ten seconds for the data at most, then goes on without them', async () => {
    const { contextOf, look } = lookWith(new Promise(() => {}));
    const looking = look([], keys);
    await vi.advanceTimersByTimeAsync(LOOK_MS - 1);
    expect(contextOf).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await looking;
    expect(contextOf).toHaveBeenCalledWith(without, keys);
  });
  it('goes on when they fail, and leaves no timer', async () => {
    const { contextOf, look } = lookWith(Promise.reject(new Error('no')));
    await look([], keys);
    expect(contextOf).toHaveBeenCalledWith(without, keys);
    expect(vi.getTimerCount()).toBe(0);
  });
});

it('marks, counts and names what changes on every page', () => {
  const pages = parseDefinition({
    ...base,
    pages: [base.pages[0], { id: 'page-2', grid: null, blocks: [dataBlock('kpi', 'second-1', REPAIRS)] }],
  });
  const after = proposal(YEAR, ADD)(pages, { page: 1 });
  expect([...marksOf(pages, after).shown]).toEqual([
    ['kpi-1', 'changed'],
    ['chart-1', 'changed'],
    ['second-1', 'changed'],
    ['new-1', 'added'],
  ]);
  expect(after.definition.pages[1]?.blocks.map(({ id }) => id)).toEqual(['second-1', 'new-1']);
  const total = (value: number) => new Map([['second-1', ready(resultOf({ total: value }))]]);
  expect(changesOf(pages, after, { before: total(3), after: total(5) }, tools)).toMatchObject([
    { block: 'second-1', value: { before: '3', after: '5' } },
  ]);
  const all = new Map(['kpi-1', 'chart-1'].map((id) => [id, ready(resultOf())]));
  expect(isLoading(after.definition, all)).toBe(true);
  expect(isLoading(after.definition, new Map([...all, ...total(5)]))).toBe(false);
});

describe('the facts of the texts that are written', () => {
  const fact: Fact = {
    ...{ id: 'change:repairs@1', kind: 'change', indicator: 'repairs@1', word: 'up', sense: 'neutral' },
    ...{ subject: { name: 'Réparations', sentence: null }, provisional: false, score: 1 },
    values: {
      change: { kind: 'number', value: 12, unit: '%', decimals: 0 },
      compared: { kind: 'name', text: 'previous-period' },
    },
  };
  const text = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  const { steps } = proposal(YEAR, { do: 'write-text', block: 'text-1', text })(base, {
    facts: new Map([['f1', fact]]),
  });
  it('are still those of the page', () => {
    expect(refusals(steps)).toEqual([null, null]);
    // Its rank may change with the others.
    expect(isOutdated(steps, [{ ...fact, score: 0.5 }])).toBe(false);
    const other = { ...fact.values, change: { ...fact.values.change, value: 13 } } as Fact['values'];
    expect(isOutdated(steps, [{ ...fact, values: other }])).toBe(true);
    // Masked since, or without its block.
    expect(isOutdated(steps, [])).toBe(true);
    expect(isOutdated(steps.slice(0, 1), [])).toBe(false);
  });
});
