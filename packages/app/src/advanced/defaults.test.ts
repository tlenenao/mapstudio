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
import { dataBlock, emptyText } from '../blocks/data-blocks.ts';
import { objectBlock } from '../blocks/objects.ts';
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
  expect(tabsOf(null)).toEqual(['text', 'export']);
  expect(tabsOf(newMapBlock('map', GRID))).toEqual(['layout', 'map']);
  expect(tabsOf(chart)).toEqual(['layout']);
  if (chart.type === 'chart') expect(tabsOf({ ...chart, kind: 'ranking' })).toEqual(['layout', 'chart']);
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
