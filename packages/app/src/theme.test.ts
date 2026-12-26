import {
  type Block,
  DEFAULT_THEME,
  type Definition,
  neutralOptions,
  neutralRequest,
  newDefinition,
  SKINS,
  type SlotId,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { resultOf } from '../../core/src/charts/testing/index.ts';
import { ready } from './page/testing.ts';
import { pageThemeOf, ranked } from './theme.ts';

const themed = (theme: string, ...blocks: Block[]): Definition => {
  const definition = newDefinition('page-1');
  return {
    ...definition,
    parameters: { ...definition.parameters, theme },
    pages: [{ id: 'page-1', grid: null, blocks }],
  };
};
const chart = (id: string, indicator: string, slot: SlotId, order = 0): Block => ({
  ...{
    id,
    type: 'chart',
    kind: 'bar',
    mode: 'auto',
    alt: null,
    group: null,
    title: null,
    options: neutralOptions(),
  },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator, groupBy: { kind: 'none' }, compare: 'none' },
  },
  placement: { mode: 'grid', slot, order, span: null },
});
const shown = ready(resultOf());
const ranksOf = (definition: Definition) => {
  const blocks = definition.pages[0]?.blocks ?? [];
  const results = ranked(definition, new Map(blocks.map(({ id }) => [id, shown])));
  return Object.fromEntries([...results].map(([id, { rank }]) => [id, rank]));
};

test('gives the theme that the definition names, the same one each time', () => {
  for (const { id, version } of SKINS) {
    const ref = `${id}@${version}`;
    const { theme, unknown } = pageThemeOf(themed(ref));
    expect([theme.ref, unknown]).toEqual([ref, false]);
    expect(pageThemeOf(themed(ref)).theme).toBe(theme);
  }
  expect(pageThemeOf(themed('default@1'))).toEqual({ theme: DEFAULT_THEME, unknown: false });
});
test('a theme that is gone shows the first skin, says so, and leaves the definition as it is', () => {
  const definition = themed('gone@4');
  const { theme, unknown } = pageThemeOf(definition);
  expect([theme.ref, unknown]).toEqual(['editorial@1', true]);
  expect(definition.parameters.theme).toBe('gone@4');
});
test('ranks the indicators as they are read, whatever their version', () => {
  const blocks = [
    chart('a', 'delay@1', 'main', 1),
    chart('b', 'repairs@1', 'main', 0),
    chart('c', 'repairs@2', 'side'),
    chart('d', 'parts@1', 'hero'),
  ];
  expect(ranksOf(themed('sober@1', ...blocks))).toEqual({ d: 0, b: 1, c: 1, a: 2 });
  // Another order, everywhere at once.
  const moved = blocks.map((block) => (block.id === 'a' ? chart('a', 'delay@1', 'banner') : block));
  expect(ranksOf(themed('sober@1', ...moved))).toEqual({ a: 0, d: 1, b: 2, c: 2 });
});
test('a page made before the skins keeps one colour for all', () => {
  const definition = themed('default@1', chart('a', 'delay@1', 'main'), chart('b', 'repairs@1', 'side'));
  const results = new Map([['b', shown]]);
  expect(ranked(definition, results)).toBe(results);
});
test('one indicator has one colour in all the pages', () => {
  const definition = themed('editorial@1', chart('a', 'repairs@1', 'main'));
  definition.pages.push({
    id: 'page-2',
    grid: null,
    blocks: [chart('b', 'delay@1', 'main'), chart('c', 'repairs@1', 'main', 1)],
  });
  const results = ranked(definition, new Map(['a', 'b', 'c'].map((id) => [id, shown])));
  expect([...results].map(([id, { rank }]) => [id, rank])).toEqual([
    ['a', 0],
    ['b', 1],
    ['c', 0],
  ]);
});
