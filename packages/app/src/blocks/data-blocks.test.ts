import {
  type Block,
  blockSchema,
  type DataRequest,
  type Indicator,
  neutralRequest,
  pageOf,
} from '@mapstudio/core';
import { PARTS, REPAIRS } from '@mapstudio/data/testing';
import { describe, expect, it } from 'vitest';
import { createEditorStore } from '../editor/store.ts';
import { definitionOf, textBlock } from '../editor/testing.ts';
import {
  addSources,
  append,
  changeIndicator,
  dataBlock,
  emptyText,
  hasAutoSources,
  insertData,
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

describe('inserting data', () => {
  it('adds the sources with the first block, in one step, and only then', () => {
    const store = open(textBlock('t', 'footer', 0));
    insert(store, 'a');
    expect(blocksOf(store).map(({ id }) => id)).toEqual(['t', 'a', 'sources-a']);
    expect(blocksOf(store)[2]).toEqual({
      ...{ id: 'sources-a', type: 'text', role: 'sources', mode: 'auto', alt: null, text: [] },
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
});
