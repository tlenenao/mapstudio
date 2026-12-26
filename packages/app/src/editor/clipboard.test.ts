import {
  type Block,
  type BlockOf,
  type Definition,
  neutralOptions,
  neutralRequest,
  newMapBlock,
  parseDefinition,
  SCHEMA_VERSION,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { readingOrder } from '../page/compose.ts';
import { blockOf } from './announce.ts';
import {
  applyStyle,
  clipOf,
  paste,
  readClip,
  styleOf,
  textBlock as wordsBlock,
  wordsOf,
  writeClip,
} from './clipboard.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const A = '11111111-1111-4111-8111-111111111111';
const counter = () => {
  let n = 0;
  return () => `new-${n++}`;
};
const chart = (id: string, more: Partial<BlockOf<'chart'>> = {}): BlockOf<'chart'> => ({
  ...{ id, type: 'chart', kind: 'bar', mode: 'locked', alt: null, group: null, title: 'Réparations' },
  options: neutralOptions(),
  data: {
    from: 'catalogue',
    request: {
      ...neutralRequest(),
      ...{ indicator: 'repairs@1', compare: 'none' },
      groupBy: { kind: 'dimension', dimension: 'workshop', limit: 5 },
    },
  },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  ...more,
});
const typed = (id: string, table: string): Block => ({
  ...chart(id),
  data: { from: 'table', table, label: 0, value: 1, previous: null, with: [] },
});
const table = (id: string, name = 'Pièces') => ({
  ...{ id, name, source: 'Atelier', date: '2026-01-01' },
  columns: [
    { name: 'Pièce', kind: 'text' as const },
    { name: 'Nombre', kind: 'number' as const },
  ],
  rows: [['Vis', 4]],
});
const map = (id: string, link: BlockOf<'map'>['link'] = null): Block => ({
  ...newMapBlock(id, freeBlock(id, 10, 10).placement, 'a'.repeat(32)),
  link,
});
const orderOf = (definition: Definition) =>
  definition.pages[0]?.blocks.flatMap(({ id, placement }) =>
    placement.mode === 'grid' ? [[id, placement.order]] : [],
  );

test('copies arrive after their originals, or 5 mm away over the others, with their own identifiers', () => {
  const definition = definitionOf(
    textBlock('a', 'main', 0),
    textBlock('b', 'main', 1),
    textBlock('c', 'main', 2),
    freeBlock('f', 20, 20, 3),
    freeBlock('g', 60, 20, 7),
  );
  const clip = clipOf(definition, ['a', 'b', 'f'], null);
  const newId = counter();
  const first = paste(definition, clip, newId, 5);
  expect(
    orderOf(definition)
      ?.toSorted((x, y) => Number(x[1]) - Number(y[1]))
      .map(([id]) => id),
  ).toEqual([...['a', first[0], 'b', first[1], 'c']]);
  expect(blockOf(definition, first[2] as string)?.placement).toMatchObject({
    ...{ mode: 'free', slot: null, density: null, z: 8 },
    rect: { x: 25, y: 25 },
  });
  const second = paste(definition, clip, newId, 5);
  expect(new Set([...first, ...second]).size).toBe(6);
  parseDefinition(definition);
});

test('a typed table comes with its block, once, and the block of another page keeps its indicator', () => {
  const from = {
    ...definitionOf(typed('t', 'parts'), chart('c')),
    tables: [table('parts'), table('other', 'X')],
  };
  const clip = clipOf(from, ['t', 'c'], A);
  expect(clip.tables.map(({ id }) => id)).toEqual(['parts']);
  const host: Definition = {
    ...definitionOf(),
    // Another table under the same name.
    tables: [{ ...table('parts'), rows: [['Écrou', 9]] }],
  };
  const newId = counter();
  const [first, plain] = paste(host, clip, newId, 5) as [string, string];
  const [again] = paste(host, clip, newId, 5) as [string];
  const tableOf = (id: string) => {
    const block = blockOf(host, id);
    return block?.type === 'chart' && block.data.from === 'table' ? block.data.table : null;
  };
  expect(tableOf(first)).not.toBe('parts');
  expect(tableOf(again)).toBe(tableOf(first));
  expect(host.tables).toHaveLength(2);
  // Neither an entity nor a period of its own: it takes those of the page.
  expect(blockOf(host, plain)).toMatchObject({ data: { request: { indicator: 'repairs@1' } } });
  parseDefinition(host);
});

test('a copy is never in the group of its original, nor alone in one', () => {
  const grouped = (id: string) => ({ ...chart(id), group: 'g' });
  const definition = definitionOf(grouped('a'), grouped('b'), chart('c'));
  const newId = counter();
  const groupsOf = (...from: string[]) =>
    paste(definition, clipOf(definition, from, null), newId, 5).map((id) => blockOf(definition, id)?.group);
  expect(groupsOf('a', 'c')).toEqual([null, null]);
  const [first, second] = groupsOf('a', 'b');
  expect(first).toBe(second);
  expect(['g', null, undefined]).not.toContain(first);
  parseDefinition(definition);
});
test('the copy of a statistic of the author has its own name', () => {
  const definition = definitionOf({ ...chart('a'), data: ownData('a') });
  const [id] = paste(definition, clipOf(definition, ['a'], null), counter(), 5);
  expect(blockOf(definition, id as string)).toMatchObject({
    data: { request: { indicator: `own.${id}@1` } },
  });
  expect(() => parseDefinition(definition)).not.toThrow();
});

test('a linked map follows its copy, or stands by itself when the other one stays behind', () => {
  const linked = map('b', { block: 'a', as: 'same' });
  const definition = definitionOf(map('a'), linked);
  expect(clipOf(definition, ['b'], null).blocks[0]).toMatchObject({ link: null });
  const [a, b] = paste(definition, clipOf(definition, ['a', 'b'], null), counter(), 5) as [string, string];
  expect(blockOf(definition, b)).toMatchObject({ link: { block: a } });
  parseDefinition(definition);
});

test('what the clipboard holds is read as written by anyone', () => {
  const clip = clipOf(definitionOf(textBlock('a', 'main', 0, 'Deux mots')), ['a'], A);
  expect(wordsOf(clip)).toBe('Deux mots');
  expect(readClip(JSON.stringify(clip))).toEqual(clip);
  expect(readClip(JSON.stringify({ ...clip, version: SCHEMA_VERSION + 1 }))).toBe('other-version');
  const hostile: unknown[] = [
    { ...clip, from: '../../accounts' },
    { ...clip, more: true },
    { ...clip, blocks: [] },
    { ...clip, blocks: [{ ...clip.blocks[0], html: '<img onerror=alert(1)>' }] },
    { ...clip, blocks: Array(201).fill(clip.blocks[0]) },
    null,
    'words',
  ];
  for (const one of hostile) expect(readClip(JSON.stringify(one))).toBeNull();
  expect(readClip('{')).toBeNull();
  expect(readClip(`"${'x'.repeat(5_000_001)}"`)).toBeNull();
});

test('the summary of a document is not copied, and words become a text without tags', () => {
  const summary = { ...textBlock('s', 'main', 0), role: 'summary', mode: 'auto', text: [] } as Block;
  expect(clipOf(definitionOf(summary), ['s'], null).blocks).toEqual([]);
  expect(wordsBlock(' \n', 'x')).toBeNull();
  const block = wordsBlock('<b>Un</b>\r\n\r\ndeux\u0007', 'x')?.block as BlockOf<'text'>;
  expect(block.text.map(({ runs }) => runs.map(({ text }) => text))).toEqual([['<b>Un</b>'], ['deux']]);
  expect(block.mode).toBe('locked');
});

test('a style goes from a bar to a line without its data, and nowhere else', () => {
  const bar = chart('bar', { options: { ...neutralOptions(), highlight: 'north' } });
  const line = chart('line', { kind: 'line', title: 'Délais' });
  const time = chart('time');
  if (time.data.from === 'catalogue') time.data.request.groupBy = { kind: 'time', unit: 'year' };
  const definition = definitionOf(bar, line, time, textBlock('t', 'side', 0), freeBlock('f', 1, 1));
  const before = structuredClone(line);
  const style = styleOf(bar);
  if (!style) throw new Error('no style');
  expect(applyStyle(definition, 'line', style)).toBe(true);
  expect(blockOf(definition, 'line')).toEqual({
    ...before,
    options: { ...before.options, highlight: 'north' },
  });
  applyStyle(definition, 'time', style);
  expect(blockOf(definition, 'time')).toMatchObject({ options: { highlight: null } });
  expect(applyStyle(definition, 'f', style)).toBe(false);
});

test('blocks of the same rank keep their order, for the eye and for a reader', () => {
  const definition = definitionOf(
    freeBlock('a', 20, 20, 1),
    freeBlock('b', 22, 22, 1),
    freeBlock('c', 24, 24, 0),
  );
  const ids = paste(definition, clipOf(definition, ['a', 'b', 'c'], null), counter(), 5);
  const order = readingOrder(definition).map(({ id }) => id);
  expect(order.slice(3)).toEqual([ids[2], ids[0], ids[1]]);
});
test('a pasted text never holds half a character, nor what a file cannot', () => {
  const linesOf = (words: string) => {
    const block = wordsBlock(words, 'w')?.block;
    return block?.type === 'text' ? block.text.map(({ runs }) => runs[0]?.text) : [];
  };
  const family = '👩‍👩‍👧';
  for (const emoji of ['😀', family, '🇫🇷'])
    expect(linesOf(`${'a'.repeat(4999)}${emoji}b`)).toEqual(['a'.repeat(4999)]);
  expect(linesOf('a\u0085b\ufffec\uffffd')).toEqual(['a b c d']);
  expect(wordsBlock('a'.repeat(5001), 'w')?.isShortened).toBe(true);
  expect(wordsBlock('a'.repeat(5000), 'w')?.isShortened).toBe(false);
});
test('what could not be pasted is not copied: a cut would lose it', () => {
  const names = ['p', 'q', 'r', 's', 'u'];
  const full = (id: string) => ({ ...table(id), rows: Array.from({ length: 500 }, () => Array(20).fill(1)) });
  const from = { ...definitionOf(...names.map((id) => typed(`b-${id}`, id))), tables: names.map(full) };
  const clipOfFirst = (count: number) =>
    clipOf(
      from,
      names.slice(0, count).map((id) => `b-${id}`),
      null,
    );
  expect(writeClip(clipOfFirst(5))).toBeNull();
  const small = clipOf(definitionOf(typed('t', 'parts')), ['t'], null);
  expect(readClip(writeClip(small) ?? '')).toEqual(small);
});
