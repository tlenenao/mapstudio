import {
  type Block,
  type Definition,
  neutralOptions,
  newDefinition,
  newMapBlock,
  pageOf,
  parseDefinition,
} from '@mapstudio/core';
import { REPAIRS } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { dataBlock, emptyText } from '../blocks/data-blocks.ts';
import { objectBlock } from '../blocks/objects.ts';
import type { DataBlock } from '../data/bindings.ts';
import { guide } from '../examples/guide.ts';
import { comparison, keyFigures, poster } from '../examples/repairs.ts';
import { advancedPaths, countOf, resetTab, tabsOf } from './defaults.ts';

const GRID = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const FREE = {
  mode: 'free',
  rect: { x: 5, y: 5, width: 40, height: 30 },
  rotation: 0,
  z: 0,
  slot: 'side',
  density: null,
} as const;
const more = { icon: 'wrench', url: 'https://example.org' };
const chart = dataBlock('chart', 'chart', REPAIRS);
/** The eight types of blocks, as the simple mode writes them. */
const BLOCKS: Block[] = [
  { ...emptyText('body', 'text'), placement: GRID } as Block,
  { ...dataBlock('kpi', 'kpi', REPAIRS), placement: GRID },
  { ...chart, placement: GRID },
  newMapBlock('map', GRID),
  ...(['pictogram', 'image', 'shape', 'qr'] as const).map((type) => objectBlock(type, type, more)),
];
const holding = (blocks: readonly Block[]): Definition => {
  const definition = newDefinition('page-1');
  pageOf(definition).blocks = structuredClone([...blocks]);
  return definition;
};

test('nothing of the simple mode counts, whatever the block', () => {
  const definition = parseDefinition(holding(BLOCKS));
  for (const id of [null, 'gone', ...BLOCKS.map(({ id }) => id)]) expect(countOf(definition, id)).toBe(0);
});
test('a tab only shows what there is to set', () => {
  expect(tabsOf(null)).toEqual(['layout', 'text', 'export']);
  expect(tabsOf(newMapBlock('map', GRID))).toEqual(['layout', 'map']);
  if (chart.type !== 'chart') throw new Error('no chart');
  for (const kind of ['line', 'bar', 'ranking', 'scatter'] as const)
    expect(tabsOf({ ...chart, kind })).toEqual(['layout', 'data', 'chart']);
  expect(tabsOf({ ...chart, kind: 'donut' })).toEqual(['layout', 'data']);
});
test('a map: each setting counts, and its tab alone is given back, of this block alone', () => {
  const definition = holding([newMapBlock('a', FREE), newMapBlock('b', GRID)]);
  for (const block of pageOf(definition).blocks)
    if (block.type === 'map') {
      block.rotation = 12;
      Object.assign(block.decor, { scaleBar: false, north: true, locator: true, legend: 'right' });
    }
  const [a, b] = pageOf(definition).blocks;
  if (a?.type !== 'map' || b?.type !== 'map') throw new Error('no map');
  a.link = { block: 'b', as: 'inset' };
  expect(advancedPaths(definition, 'map', 'a')).toEqual([
    ...['/rotation', '/link', '/decor/scaleBar', '/decor/north', '/decor/locator'],
  ]);
  expect(countOf(definition, 'a')).toBe(6);
  resetTab(definition, 'map', 'a');
  // The legend is a setting of the simple mode.
  expect(a).toEqual({ ...newMapBlock('a', FREE), decor: { ...a.decor, legend: 'right' } });
  expect(countOf(definition, 'b')).toBe(4);
  resetTab(definition, 'layout', 'a');
  expect(a.placement).toMatchObject({ mode: 'grid', slot: 'side' });
  expect(countOf(definition, 'a')).toBe(0);
});
test('the icon of a chart, and the settings of the page', () => {
  const ranking = { ...chart, kind: 'ranking', options: { ...neutralOptions(), icon: 'wrench' } } as Block;
  const definition = holding([{ ...ranking, placement: GRID }]);
  Object.assign(definition.mentions, { licence: null, note: 'Relu' });
  definition.export.bleed = 5;
  expect(advancedPaths(definition, 'chart', 'chart')).toEqual(['/options/icon']);
  expect(advancedPaths(definition, 'text', null)).toEqual(['/mentions/licence', '/mentions/note']);
  expect(countOf(definition, null)).toBe(3);
  resetTab(definition, 'text', null);
  resetTab(definition, 'export', null);
  resetTab(definition, 'chart', 'chart');
  expect([countOf(definition, null), countOf(definition, 'chart')]).toEqual([0, 0]);
});
test('the grid of the page shown, and of no other', () => {
  const definition = holding([]);
  definition.pages.push({ id: 'page-2', grid: { margin: 20, gutter: 5 }, blocks: [] });
  expect([countOf(definition, null), countOf(definition, null, 1)]).toEqual([0, 1]);
  expect(advancedPaths(definition, 'layout', null, 1)).toEqual(['/grid']);
  resetTab(definition, 'layout', null, 1);
  expect(definition.pages[1]?.grid).toBeNull();
});
test('an icon waits for a form that draws it, and ends that no form follows can be given back', () => {
  if (chart.type !== 'chart') throw new Error('no chart');
  const options = { ...neutralOptions(), icon: 'wrench', labels: 'none' as const };
  const definition = holding([{ ...chart, placement: GRID, kind: 'ranking', options }]);
  const [block] = pageOf(definition).blocks;
  if (block?.type !== 'chart') throw new Error('no chart');
  const paths = () => advancedPaths(definition, 'chart', 'chart');
  expect(paths()).toEqual(['/options/icon']);
  block.kind = 'bar';
  expect(paths()).toEqual(['/options/labels']);
  resetTab(definition, 'chart', 'chart');
  // Small charts write no value.
  Object.assign(block.options, { labels: 'none', multiples: true });
  expect(paths()).toEqual([]);
  block.kind = 'histogram';
  expect(paths()).toEqual(['/options/labels']);
  Object.assign(block.options, { labels: 'auto', multiples: false });
  block.kind = 'donut';
  expect(tabsOf(block)).toEqual(['layout', 'data']);
  block.kind = 'pictograms';
  expect(paths()).toEqual(['/options/icon']);
  block.kind = 'bar';
  block.options.axis.from = 5;
  expect(paths()).toEqual(['/options/axis']);
});
test('the examples count nothing', () => {
  for (const example of [guide(), keyFigures(), comparison(), poster()])
    expect(countOf(parseDefinition(example), null)).toBe(0);
});

test('a statistic of the author counts for one, and has its tab', () => {
  const definition = newDefinition('page-1');
  const block = { ...dataBlock('chart', 'one', REPAIRS), data: ownData('one') } as DataBlock;
  pageOf(definition).blocks.push(block);
  expect(tabsOf(block)).toContain('data');
  expect(advancedPaths(definition, 'data', 'one')).toEqual(['/data']);
});
