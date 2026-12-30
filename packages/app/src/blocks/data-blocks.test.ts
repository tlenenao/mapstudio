import {
  type Block,
  blockSchema,
  type DataRequest,
  type Indicator,
  neutralRequest,
  pageOf,
} from '@mapstudio/core';
import { PARTS, REPAIRS } from '@mapstudio/data/testing';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import type { DataBlock } from '../data/bindings.ts';
import { createEditorStore } from '../editor/store.ts';
import { definitionOf, textBlock } from '../editor/testing.ts';
import { DataFields } from './DataFields.tsx';
import {
  addSources,
  append,
  canSplit,
  changeGrouping,
  changeIndicator,
  dataBlock,
  emptyText,
  hasAutoSources,
  insertData,
  tidy,
  updateIndicators,
} from './data-blocks.ts';

const undated: Indicator = { ...REPAIRS, id: 'stock', date: null };
const plain: Indicator = { ...undated, dimensions: [] };
const open = (...blocks: Block[]) =>
  createEditorStore(definitionOf(...blocks), {
    now: () => '2026-01-15T09:00:00.000Z',
    newId: () => 'c',
    author: { kind: 'assistant' },
    onChange: () => {},
  });
type Store = ReturnType<typeof open>;
const blocksOf = (store: Store) => pageOf(store.getState().history.definition).blocks;
const insert = (store: Store, id: string, type: 'kpi' | 'chart' = 'kpi') =>
  store
    .getState()
    .change('insérer', (draft) => insertData(draft, dataBlock(type, id, REPAIRS), `sources-${id}`));

describe('what the client can answer', () => {
  const zone = { kind: 'dimension', dimension: 'zone', limit: 10 } as const;
  const outcome = { kind: 'dimension', dimension: 'outcome', limit: 4 } as const;
  const request = (more: Partial<DataRequest>): DataRequest => ({
    ...neutralRequest(),
    ...{ indicator: 'repairs@1', groupBy: zone, compare: 'none' },
    ...more,
  });
  it('two groupings of different fields', () => {
    expect(canSplit(REPAIRS, zone, outcome)).toBe(true);
    expect(canSplit(REPAIRS, zone, zone)).toBe(false);
    expect(canSplit(REPAIRS, { kind: 'none' }, outcome)).toBe(false);
    expect(canSplit(undated, zone, { kind: 'time', unit: 'month' })).toBe(false);
  });
  it('what became impossible is taken away, and the rest stays', () => {
    const same = request({ splitBy: zone });
    tidy(same, REPAIRS);
    expect(same.splitBy).toBeNull();
    const other = request({ splitBy: outcome });
    tidy(other, REPAIRS);
    expect(other.splitBy).toEqual(outcome);
    const mean = request({ normaliseBy: 'residents' });
    tidy(mean, { ...REPAIRS, measure: { kind: 'mean', field: 'wait_min' } });
    expect(mean.normaliseBy).toBeNull();
  });
  it('other groups keep what goes with them only', () => {
    const own = { ...outcome };
    const data = request({ groupBy: zone, splitBy: outcome, normaliseBy: 'residents' });
    changeGrouping(data, own, REPAIRS);
    expect(data).toEqual(request({ groupBy: outcome }));
    // Copied: what enters a definition is frozen.
    expect(data.groupBy).not.toBe(own);
    const same = request({ splitBy: outcome, normaliseBy: 'residents' });
    changeGrouping(same, { ...zone, limit: 3 }, REPAIRS);
    expect(same).toEqual(
      request({ groupBy: { ...zone, limit: 3 }, splitBy: outcome, normaliseBy: 'residents' }),
    );
    changeGrouping(same, { kind: 'none' }, REPAIRS);
    expect(same.splitBy).toBeNull();
  });
  it('a new table is one that the definition accepts', () => {
    expect(blockSchema.parse(dataBlock('table', 't', plain))).toMatchObject({
      ...{ type: 'table', title: null, data: { request: { groupBy: { kind: 'none' } } } },
    });
  });
});

describe('inserting data', () => {
  it('adds the sources with the first block, in one step, and only then', () => {
    const store = open(textBlock('t', 'footer', 0));
    insert(store, 'a');
    expect(blocksOf(store).map(({ id }) => id)).toEqual(['t', 'a', 'sources-a']);
    expect(blocksOf(store)[2]).toEqual({
      ...{ id: 'sources-a', type: 'text', role: 'sources', mode: 'auto', alt: null, group: null, text: [] },
      placement: { mode: 'grid', slot: 'footer', order: 1, span: null },
    });
    insert(store, 'b');
    insert(store, 'c', 'chart');
    expect(blocksOf(store)).toHaveLength(5);
    for (let i = 0; i < 3; i++) store.getState().undo();
    expect(blocksOf(store).map(({ id }) => id)).toEqual(['t']);
  });
  it('does not bring back sources that the author removed, nor doubles those that are there', () => {
    const store = open();
    insert(store, 'a');
    store.getState().change('supprimer', (draft) => pageOf(draft).blocks.pop());
    insert(store, 'b');
    expect(blocksOf(store).map(({ id }) => id)).toEqual(['a', 'b']);
    const cited = open();
    cited.getState().change('ajouter', (draft) => addSources(draft, 's'));
    insert(cited, 'a');
    expect(blocksOf(cited).map(({ id }) => id)).toEqual(['s', 'a']);
  });
  it('knows the sources that write themselves, placed or not', () => {
    const store = open(textBlock('t', 'footer', 0));
    const has = () => hasAutoSources(store.getState().history.definition);
    expect(has()).toBe(false);
    store.getState().change('ajouter', (draft) => addSources(draft, 's'));
    expect(has()).toBe(true);
    // Written by the author, they may cite nothing.
    store.getState().change('écrire', (draft) => {
      for (const block of pageOf(draft).blocks) block.mode = 'locked';
    });
    expect(has()).toBe(false);
  });
  it('goes after the blocks of its slot', () => {
    const store = open();
    for (const id of ['a', 'b', 'c']) insert(store, id, 'chart');
    const orders = blocksOf(store).flatMap(({ id, placement }) =>
      placement.mode === 'grid' && placement.slot === 'main' ? [[id, placement.order]] : [],
    );
    expect(orders).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ]);
  });
  it('adds a text to write, without sources', () => {
    const store = open(textBlock('t', 'main', 0));
    for (const role of ['title', 'subtitle', 'body'] as const)
      store.getState().change('insérer', (draft) => append(draft, emptyText(role, role)));
    expect(blocksOf(store).slice(1)).toMatchObject([
      { id: 'title', role: 'title', mode: 'locked', text: [], placement: { slot: 'banner', order: 0 } },
      { id: 'subtitle', role: 'subtitle', placement: { slot: 'banner', order: 1 } },
      { id: 'body', role: 'body', placement: { slot: 'main', order: 1 } },
    ]);
  });
  it('groups a chart by what the indicator has', () => {
    const groupOf = (indicator: Indicator, type: 'kpi' | 'chart' = 'chart') => {
      const block = blockSchema.parse(dataBlock(type, 'a', indicator));
      if (block.type !== type || !('data' in block) || block.data.from !== 'catalogue') throw new Error();
      return block.data.request.groupBy;
    };
    expect(groupOf(REPAIRS)).toEqual({ kind: 'dimension', dimension: 'zone', limit: 10 });
    expect(groupOf({ ...REPAIRS, dimensions: [] })).toEqual({ kind: 'time', unit: 'month' });
    expect(groupOf(plain)).toEqual({ kind: 'none' });
    expect(groupOf(REPAIRS, 'kpi')).toEqual({ kind: 'none' });
  });
});

describe('another indicator', () => {
  const base: DataRequest = {
    ...neutralRequest(),
    indicator: 'other@1',
    groupBy: { kind: 'dimension', dimension: 'zone', limit: 4 },
    compare: 'previous-year',
    period: { kind: 'year', year: 2024 },
  };
  const after = (changes: Partial<DataRequest>, indicator: Indicator) => {
    const data = { ...base, ...changes };
    changeIndicator(data, indicator);
    return data;
  };
  it('keeps what it can still answer', () => {
    expect(after({}, REPAIRS)).toEqual({ ...base, indicator: 'repairs@1' });
  });
  it('keeps a filter only by a dimension that it has', () => {
    const conditions = [{ op: 'empty' as const, dimension: 'zone' }];
    const filter = { match: 'all' as const, groups: [{ match: 'all' as const, conditions }] };
    expect(after({ filter }, undated).filter).toEqual(filter);
    expect(after({ filter }, plain).filter).toBeNull();
  });
  it('drops what it cannot', () => {
    expect(after({}, undated)).toMatchObject({ groupBy: base.groupBy, compare: 'none' });
    expect(after({}, plain).groupBy).toEqual({ kind: 'none' });
    expect(after({ groupBy: { kind: 'time', unit: 'year' } }, undated).groupBy).toEqual({
      ...{ kind: 'dimension', dimension: 'zone', limit: 10 },
    });
    expect(after({ groupBy: { kind: 'none' } }, REPAIRS).groupBy).toEqual({ kind: 'none' });
  });
  const dressed: Partial<DataRequest> = {
    ...{ splitBy: { kind: 'dimension', dimension: 'outcome', limit: 4 }, normaliseBy: 'residents' },
    ...{ reference: 'all', entity: { level: 'zone', code: 'Z01' }, with: ['repairs@3', 'parts@1'] },
  };
  it('keeps the rest of a request only where it still means something', () => {
    const located: Indicator = {
      ...REPAIRS,
      entityFields: { zone: 'zone_code' },
      references: [{ id: 'all', label: 'Tout', level: null, source: null }],
    };
    // Itself is not beside itself.
    expect(after(dressed, located)).toEqual({
      ...base,
      ...dressed,
      indicator: 'repairs@1',
      with: ['parts@1'],
    });
    const bare = after(dressed, {
      ...located,
      dimensions: REPAIRS.dimensions.filter(({ id }) => id === 'zone'),
      entityFields: {},
      references: [],
    });
    expect(bare).toMatchObject({ splitBy: null, reference: null });
    expect(bare).not.toHaveProperty('entity');
    const mean = { kind: 'mean', field: 'parts' } as const;
    expect(after({ ...dressed, spread: true }, { ...located, measure: mean })).toMatchObject({
      ...{ normaliseBy: null, spread: true },
    });
    expect(after({ spread: true }, located).spread).toBe(false);
    expect(after({ splitBy: { kind: 'time', unit: 'year' } }, plain).splitBy).toBeNull();
  });
  it('is one version, or a newer one, for all that a block names', () => {
    const data = { ...base, indicator: 'repairs@1', with: ['parts@2', 'other@1'] };
    updateIndicators(data, [
      { ...REPAIRS, version: 12 },
      { ...PARTS, version: 3 },
    ]);
    expect([data.indicator, ...data.with]).toEqual(['repairs@12', 'parts@3', 'other@1']);
    const same = { ...data, with: [] };
    updateIndicators(same, [REPAIRS]);
    expect(same.indicator).toBe('repairs@12');
  });

  const split = { kind: 'dimension', dimension: 'outcome', limit: 3 } as const;
  const national = { id: 'national', label: 'Ensemble', level: null, source: null };
  it('keeps the second grouping, the reference and the others that go with it', () => {
    const more = { splitBy: split, with: ['delays@1'], reference: 'national' };
    const known = { ...REPAIRS, references: [national] };
    expect(after(more, known)).toEqual({ ...base, ...more, indicator: 'repairs@1' });
  });
  it('drops a second grouping that it does not have, or that would be the first one', () => {
    const only = (...ids: string[]) => ({
      ...REPAIRS,
      dimensions: REPAIRS.dimensions.filter(({ id }) => ids.includes(id)),
    });
    expect(after({ splitBy: split }, only('zone')).splitBy).toBeNull();
    // The first grouping goes away, and the second one takes its place.
    expect(after({ splitBy: split }, only('outcome'))).toMatchObject({
      groupBy: { kind: 'dimension', dimension: 'outcome' },
      splitBy: null,
    });
    const time = { kind: 'time', unit: 'year' } as const;
    expect(after({ splitBy: time }, REPAIRS).splitBy).toEqual(time);
    expect(after({ splitBy: time }, undated).splitBy).toBeNull();
    // By time already, now that it has no dimension.
    expect(after({ splitBy: time }, only())).toMatchObject({ groupBy: { kind: 'time' }, splitBy: null });
  });
  it('drops a reference that it does not have', () => {
    expect(after({ reference: 'national' }, REPAIRS).reference).toBeNull();
  });
  it('drops the others that are itself, or all of them when the groups are no longer the same', () => {
    expect(after({ with: ['repairs@1', 'delays@1'] }, REPAIRS).with).toEqual(['delays@1']);
    expect(after({ with: ['delays@1'] }, plain).with).toEqual([]);
  });
  it('drops a spread that it cannot give', () => {
    const mean: Indicator = { ...REPAIRS, measure: { kind: 'mean', field: 'days' } };
    expect(after({ spread: true }, mean).spread).toBe(true);
    expect(after({ spread: true }, REPAIRS).spread).toBe(false);
    expect(after({ spread: true }, { ...mean, date: null, dimensions: [] }).spread).toBe(false);
  });
  it('is chosen in the panel without an error, whatever the block asked for', () => {
    const block = dataBlock('chart', 'a', REPAIRS);
    if (block.data.from === 'catalogue')
      Object.assign(block.data.request, { splitBy: split, with: ['delays@1'], reference: 'national' });
    const store = open(block);
    const fields = DataFields({
      ...{ data: block.data, indicators: [plain], versions: new Map(), timeZone: 'UTC', grouped: true },
      ...{ zonings: [], entities: async () => [], pageEntity: null },
      edit: (recipe) =>
        store.getState().change('modifier', (draft) => recipe(pageOf(draft).blocks[0] as DataBlock)),
    }) as ReactElement<{ children: ReactElement<{ onChange: (ref: string) => void }>[] }>;
    fields.props.children[0]?.props.onChange('stock@1');
    expect(blocksOf(store)[0]).toMatchObject({
      data: { request: { ...neutralRequest(), indicator: 'stock@1', groupBy: { kind: 'none' } } },
    });
    store.getState().undo();
    expect(blocksOf(store)).toEqual([block]);
  });
});

describe('no grouping', () => {
  it('takes the second one away, in the panel', () => {
    const block = dataBlock('chart', 'a', REPAIRS);
    if (block.data.from === 'catalogue')
      block.data.request.splitBy = { kind: 'dimension', dimension: 'outcome', limit: 3 };
    const store = open(block);
    type Parent = ReactElement<{ children: ReactElement<{ onChange: (key: string) => void }>[] }>;
    const { children } = (
      DataFields({
        ...{ data: block.data, indicators: [REPAIRS], versions: new Map(), timeZone: 'UTC', grouped: true },
        ...{ zonings: [], entities: async () => [], pageEntity: null },
        edit: (recipe) =>
          store.getState().change('modifier', (draft) => recipe(pageOf(draft).blocks[0] as DataBlock)),
      }) as Parent
    ).props;
    // The field of the groups, a part of the panel without a state of its own.
    const groups = children[4] as ReactElement<object, (props: object) => ReactNode>;
    const [list] = (groups.type(groups.props) as Parent).props.children;
    list?.props.onChange('none');
    expect(blocksOf(store)[0]).toMatchObject({
      data: { request: { groupBy: { kind: 'none' }, splitBy: null } },
    });
    store.getState().undo();
    expect(blocksOf(store)).toEqual([block]);
  });
});

it('a new block goes where the template expects it', () => {
  const definition = { ...definitionOf(), template: { ref: 'overview@1', density: 'auto' as const } };
  for (const id of ['one', 'two', 'three']) append(definition, dataBlock('kpi', id, REPAIRS));
  append(definition, emptyText('body', 'note'));
  append(definition, emptyText('title', 'title'));
  const slots = pageOf(definition).blocks.map(({ id, placement }) => [
    id,
    placement.mode === 'grid' && [placement.slot, placement.order],
  ]);
  expect(Object.fromEntries(slots)).toEqual({
    ...{ one: ['hero', 0], two: ['side', 0], three: ['side', 1] },
    ...{ note: ['main', 0], title: ['banner', 0] },
  });
});

it('on a second page: its own sources, and its own place', () => {
  const store = open(textBlock('a', 'main', 0));
  store.getState().change('ajouter', (draft) => {
    draft.pages.push({ id: 'p2', grid: null, blocks: [] });
    insertData(draft, dataBlock('kpi', 'k', REPAIRS), 'sources-k', 1);
    append(draft, emptyText('body', 'b'), 1);
  });
  const { definition } = store.getState().history;
  expect(pageOf(definition).blocks.map(({ id }) => id)).toEqual(['a']);
  expect(
    pageOf(definition, 1)
      .blocks.map(({ id }) => id)
      .sort(),
  ).toEqual(['b', 'k', 'sources-k']);
  expect(hasAutoSources(definition)).toBe(false);
  expect(hasAutoSources(definition, 1)).toBe(true);
});
