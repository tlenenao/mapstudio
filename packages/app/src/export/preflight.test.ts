import { type Block, type ComputedBlock, DEFAULT_THEME, type ExportOutput } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { definitionOf, freeBlock } from '../editor/testing.ts';
import type { BlockProblem, Composition } from '../page/compose.ts';
import { preflight } from './preflight.ts';

const OUTPUTS: ExportOutput[] = ['pdf', 'png', 'svg', 'pdf-accessible', 'pdf-printer'];
const computed = (id: string, content: ComputedBlock['content']): ComputedBlock => ({
  ...{ id, rotation: 0, alt: 'Carte', content },
  rect: { x: 0, y: 0, width: 10, height: 10 },
});
const compositionOf = (
  problems: BlockProblem[],
  { blocks = [], drawn = [] }: { blocks?: Block[]; drawn?: ComputedBlock[] } = {},
): Composition => ({
  definition: definitionOf(...blocks),
  document: {
    ...{ version: 1, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
    pages: [{ format: 'a4-portrait', blocks: drawn }],
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1 },
  },
  layout: {} as Composition['layout'],
  problems,
});
const problem = (kind: BlockProblem['kind'], detail = ''): BlockProblem => ({ block: 'one', kind, detail });

test.each(OUTPUTS)('a page without a problem can be exported as %s', (output) => {
  expect(preflight(compositionOf([]), output)).toEqual({ blocking: [], warnings: [] });
});
test.each<[BlockProblem['kind'], string]>([
  ['too-long', ''],
  ['unplaced', ''],
  ['missing-glyph', '漢'],
  // On the page, the last value stands for the next one: it must not be printed as if it were current.
  ['loading', ''],
  ['error', 'Le service ne répond pas'],
  ['missing-source', 'Atelier'],
  ['chart', 'all-masked'],
])('%s stops every export, and names its block', (kind, detail) => {
  const found = problem(kind, detail);
  for (const output of OUTPUTS)
    expect(preflight(compositionOf([found]), output)).toEqual({ blocking: [found], warnings: [] });
});
test('an advice about a chart is only a warning', () => {
  const found = problem('chart', 'annotation-hidden');
  for (const output of OUTPUTS)
    expect(preflight(compositionOf([found]), output)).toEqual({ blocking: [], warnings: [found] });
});
test('a block without data is only a warning', () => {
  const found = problem('no-data');
  for (const output of OUTPUTS)
    expect(preflight(compositionOf([found]), output)).toEqual({ blocking: [], warnings: [found] });
});
test('a missing alternative only stops the accessible PDF', () => {
  const found = problem('missing-alt');
  for (const output of OUTPUTS)
    expect(preflight(compositionOf([found]), output)).toEqual(
      output === 'pdf-accessible' ? { blocking: [found], warnings: [] } : { blocking: [], warnings: [found] },
    );
});
test('keeps every problem, in the order of the page', () => {
  const [alt, long, empty] = [problem('missing-alt'), problem('too-long'), problem('no-data')];
  expect(preflight(compositionOf([alt, long, empty]), 'pdf')).toEqual({
    blocking: [long],
    warnings: [alt, empty],
  });
});

const { mode, placement } = freeBlock('map', 0, 0);
const map: Block = {
  ...{ id: 'map', type: 'map', mode, placement, alt: 'Carte' },
  ...{ webmap: null, style: null, extent: 'auto' },
};
const drawnMap = (pdf: string | null, svg: string | null) =>
  computed('map', { kind: 'map', files: { pdf, svg }, background: '#eeeeee' });
test('a map whose file is not there would leave an empty frame, without a word', () => {
  const missing: BlockProblem = { block: 'map', kind: 'missing-map', detail: '' };
  const stopped = (drawn: ComputedBlock, problems: BlockProblem[] = []) =>
    OUTPUTS.filter((output) => {
      const { blocking } = preflight(compositionOf(problems, { blocks: [map], drawn: [drawn] }), output);
      if (blocking.length > 0) expect(blocking).toEqual(problems.length > 0 ? problems : [missing]);
      return blocking.length > 0;
    });
  expect(stopped(drawnMap(null, null))).toEqual(OUTPUTS);
  expect(stopped(drawnMap('p', 's'))).toEqual([]);
  // One file for each use.
  expect(stopped(drawnMap('p', null))).toEqual(['svg', 'pdf-accessible']);
  expect(stopped(drawnMap(null, 's'))).toEqual(['pdf', 'png', 'pdf-printer']);
  // Not drawn as a map at all.
  expect(stopped(computed('map', { kind: 'shape', shape: 'rectangle', fill: '#eeeeee' }))).toEqual(OUTPUTS);
  // Said once, with the better reason.
  expect(stopped(drawnMap(null, null), [{ block: 'map', kind: 'error', detail: 'Refusé' }])).toEqual(OUTPUTS);
});
test('a block between two maps only stops the files where the maps are laid over the page', () => {
  const found = problem('map-overlap');
  for (const output of OUTPUTS) {
    const blocking = ['svg', 'pdf-accessible'].includes(output) ? [] : [found];
    expect(preflight(compositionOf([found]), output)).toEqual({ blocking, warnings: [] });
  }
  // The other files still tell what else is wrong with it.
  const image: Block = {
    id: 'one',
    type: 'image',
    mode,
    placement,
    alt: 'Photo',
    asset: 'photo',
    crop: { x: 0, y: 0, width: 1, height: 1 },
    tone: 'original',
  };
  const drawn = [computed('one', { kind: 'shape', shape: 'rectangle', fill: '#eeeeee' })];
  expect(preflight(compositionOf([found], { blocks: [image], drawn }), 'svg').blocking).toEqual([
    problem('not-drawn'),
  ]);
});
test('a map that has no place is only told as such', () => {
  const unplaced: BlockProblem = { block: 'map', kind: 'unplaced', detail: '' };
  expect(preflight(compositionOf([unplaced], { blocks: [map] }), 'pdf').blocking).toEqual([unplaced]);
});
test.each<[string, Block]>([
  [
    'table',
    {
      ...{ id: 'one', type: 'table', mode, placement, alt: 'Tableau', title: null },
      data: { from: 'table', table: 't', columns: [0] },
      decor: { bars: false, arrows: false, heat: false, sparkline: false },
    },
  ],
  ['pictogram', { id: 'one', type: 'pictogram', mode, placement, alt: 'Roue', icon: 'wheel', tint: 'text' }],
  [
    'image',
    {
      ...{ id: 'one', type: 'image', mode, placement, alt: 'Photo', asset: 'photo' },
      ...{ crop: { x: 0, y: 0, width: 1, height: 1 }, tone: 'original' },
    },
  ],
  ['qr', { id: 'one', type: 'qr', mode, placement, alt: 'Lien', url: 'https://workshop.example/' }],
  [
    'shape with an arrow',
    {
      ...{ id: 'one', type: 'shape', mode, placement, alt: null },
      ...{ shape: 'arrow', paint: { kind: 'solid', color: null } },
    },
  ],
])('a %s is only a frame with its name so far: it stops every export', (_type, block) => {
  const root = { tag: 'svg' as const, attributes: {}, children: [] };
  const drawingRect = { x: 0, y: 0, width: 10, height: 10 };
  const drawn = [computed('one', { kind: 'drawing', caption: [], drawingRect, drawing: root })];
  for (const output of OUTPUTS) {
    expect(preflight(compositionOf([], { blocks: [block], drawn }), output)).toEqual({
      blocking: [problem('not-drawn')],
      warnings: [],
    });
    const unplaced = problem('unplaced');
    expect(preflight(compositionOf([unplaced], { blocks: [block] }), output).blocking).toEqual([unplaced]);
  }
});
