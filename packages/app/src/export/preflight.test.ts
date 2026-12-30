import {
  type Block,
  type ComputedBlock,
  type DataResult,
  DEFAULT_THEME,
  type ExportOutput,
  MAX_DRAWINGS_BYTES,
  neutralRequest,
  newMapBlock,
} from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import type { BlockData } from '../data/bindings.ts';
import { definitionOf, freeBlock } from '../editor/testing.ts';
import type { BlockProblem, Composition } from '../page/compose.ts';
import { ready } from '../page/testing.ts';
import { onlyPage, preflight } from './preflight.ts';

const OUTPUTS: ExportOutput[] = ['pdf', 'png', 'svg', 'pdf-accessible', 'pdf-printer'];
const computed = (id: string, content: ComputedBlock['content']): ComputedBlock => ({
  ...{ id, rotation: 0, alt: 'Carte', content },
  rect: { x: 0, y: 0, width: 10, height: 10 },
});
type Written = [tag: 'h1' | 'h2' | 'p' | 'li', ...lines: string[]];
// Lines of 30 mm, one every 5 mm.
const textBlock = (id: string, ...paragraphs: Written[]): ComputedBlock => ({
  ...computed(id, {
    kind: 'text',
    paragraphs: paragraphs.map(([tag, ...lines], i) => ({
      ...{ tag, y: 5 * i, height: 5 * lines.length, key: 'k' },
      style: { family: 'Source Sans 3', size: 10, lineHeight: 1.4, weight: 400, color: '#112233' },
      lines: lines.map((text, j) => ({
        ...{ runs: [{ text }], x: 0, width: 30, baseline: 4 + 5 * j, wordSpacing: 0 },
      })),
    })),
  }),
  ...{ rect: { x: 10, y: 10, width: 40, height: 20 }, alt: null },
});
const compositionOf = (
  problems: BlockProblem[],
  { blocks = [], drawn }: { blocks?: Block[]; drawn?: ComputedBlock[] } = {},
): Composition => ({
  // Its own title, so that the page needs none.
  definition: { ...definitionOf(...blocks), title: { mode: 'locked', text: 'Titre' } },
  document: {
    ...{ version: 2, title: 'Titre', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
    // Without a word, there is no accessible PDF.
    pages: [
      { title: 'Page 1', format: 'a4-portrait', blocks: drawn ?? [textBlock('title', ['h1', 'Titre'])] },
    ],
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1, sources: [], dataDate: null },
  },
  pages: [],
  layouts: [],
  layout: {} as Composition['layout'],
  problems,
  facts: [],
  written: new Map(),
  isWaiting: false,
  ...{ extents: new Map(), wheres: new Map() },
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
  ['partial', 'La référence n’a pas pu être calculée.'],
  ['missing-source', 'Atelier'],
  ['chart', 'all-masked'],
])('%s stops every export, and names its block', (kind, detail) => {
  const found = problem(kind, detail);
  for (const output of OUTPUTS)
    expect(preflight(compositionOf([found]), output)).toEqual({ blocking: [found], warnings: [] });
});
test('an advice about a chart is only a warning', () => {
  const found = problem('annotation', 'un repère');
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
  ...newMapBlock('map', placement),
  ...{ mode, alt: 'Carte' },
};
const drawnMap = (pdf: string | null, svg: string | null) =>
  computed('map', { kind: 'map', files: { pdf, svg }, background: '#eeeeee' });
test('drawings too heavy for the accessible PDF are told before it, on the heaviest map', () => {
  const page = compositionOf([], {
    drawn: [drawnMap('p', 'light'), { ...drawnMap('p', 'heavy'), id: 'two' }],
  });
  const files = (bytes: number) => ({
    ...page,
    document: {
      ...page.document,
      files: [
        { id: 'light', type: 'image/svg+xml' as const, base64: 'A'.repeat(400) },
        { id: 'heavy', type: 'image/svg+xml' as const, base64: 'AAAA'.repeat(bytes / 3) },
      ],
    },
  });
  const most = Math.floor(MAX_DRAWINGS_BYTES / 3) * 3 - 300;
  const found = { blocking: [{ block: 'two', kind: 'heavy-map', detail: '' }], warnings: [] };
  expect(preflight(files(most + 30), 'pdf-accessible')).toEqual(found);
  expect(preflight(files(most - 30), 'pdf-accessible').blocking).toEqual([]);
  // The others draw no SVG in a page.
  for (const output of ['pdf', 'png', 'svg'] as const)
    expect(preflight(files(most + 30), output).blocking).toEqual([]);
});
test('a map that takes a picture from elsewhere is told before the accessible PDF', () => {
  const page = compositionOf([], { drawn: [title, drawnMap('p', 's')] });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://map.example/tile.png"/></svg>';
  page.document.files.push({ id: 's', type: 'image/svg+xml', base64: btoa(svg) });
  for (const output of OUTPUTS)
    expect(preflight(page, output).blocking).toEqual(
      output === 'pdf-accessible' ? [{ block: 'map', kind: 'remote-picture', detail: '' }] : [],
    );
});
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
  const long = problem('too-long');
  expect(preflight(compositionOf([found, long]), 'svg').blocking).toEqual([long]);
});
test('a map that has no place is only told as such', () => {
  const unplaced: BlockProblem = { block: 'map', kind: 'unplaced', detail: '' };
  expect(preflight(compositionOf([unplaced], { blocks: [map] }), 'pdf').blocking).toEqual([unplaced]);
});
test.each<[string, Extract<Block, { type: 'table' }>['data']]>([
  [
    'of the catalogue',
    {
      from: 'catalogue',
      request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
    },
  ],
  ['typed on the page', { from: 'table', table: 't', columns: [0] }],
])('a table %s is drawn', (_from, data) => {
  const block: Block = {
    ...{ id: 'one', type: 'table', mode, placement, group: null, alt: 'Tableau', title: null, data },
    decor: { bars: true, arrows: false, heat: false, sparkline: false },
  };
  const root = { tag: 'svg' as const, attributes: {}, children: [] };
  const drawingRect = { x: 0, y: 0, width: 10, height: 10 };
  const drawn = [computed('one', { kind: 'drawing', caption: [], drawingRect, drawing: root })];
  expect(preflight(compositionOf([], { blocks: [block], drawn }), 'svg').blocking).toEqual([]);
});

const title = textBlock('title', ['h1', 'Titre']);
const drawing = (
  id: string,
  children: Extract<ComputedBlock['content'], { kind: 'drawing' }>['drawing']['children'] = [
    { tag: 'g', attributes: {}, children: [{ tag: 'path', attributes: { d: 'M0 0h9' }, children: [] }] },
  ],
): ComputedBlock =>
  computed(id, {
    ...{ kind: 'drawing', caption: [], drawingRect: { x: 0, y: 0, width: 10, height: 10 } },
    drawing: { tag: 'svg', attributes: {}, children },
  });
const shape = (id: string, changes: Partial<ComputedBlock> = {}): ComputedBlock => ({
  ...computed(id, { kind: 'shape', shape: 'rectangle', fill: '#eeeeee' }),
  ...changes,
});
/** What stops the accessible PDF. Nothing of it stops the others. */
function found(...drawn: ComputedBlock[]) {
  const composition = compositionOf([], { drawn });
  for (const output of OUTPUTS.filter((output) => output !== 'pdf-accessible'))
    expect(preflight(composition, output)).toEqual({ blocking: [], warnings: [] });
  const { blocking, warnings } = preflight(composition, 'pdf-accessible');
  expect(warnings).toEqual([]);
  return blocking.map(({ block, kind, detail }) => [block, kind, ...(detail ? [detail] : [])]);
}
test('an accessible PDF with nothing to read is stopped, and no block is to blame', () => {
  const decor = shape('decor', { alt: null });
  expect(found()).toEqual([['', 'nothing-to-read']]);
  expect(found(decor, textBlock('blank', ['p', '\u00a0', '\n']))).toEqual([['', 'nothing-to-read']]);
  expect(found(decor, textBlock('text', ['p', 'Un']))).toEqual([]);
  expect(found(decor, drawing('chart'))).toEqual([]);
});
test('an alternative made of spaces is missing', () => {
  expect(found(title, shape('one', { alt: ' \u00a0' }))).toEqual([['one', 'missing-alt']]);
});
test('a described drawing that paints nothing would be left out, without a word', () => {
  const nothing: Parameters<typeof drawing>[1] = [{ tag: 'text', attributes: {}, children: [' '] }];
  expect(found(title, drawing('one', []), drawing('two', nothing))).toEqual([
    ['one', 'empty-drawing'],
    ['two', 'empty-drawing'],
  ]);
  expect(found(title, { ...drawing('one', []), alt: null })).toEqual([]);
  expect(found(title, drawing('one', [{ tag: 'text', attributes: {}, children: ['12'] }]))).toEqual([]);
});
test.each<[string, Partial<ComputedBlock>, boolean]>([
  ['inside', { rect: { x: 100, y: 100, width: 20, height: 20 } }, false],
  ['partly outside', { rect: { x: 200, y: 100, width: 20, height: 20 } }, false],
  ['on the right', { rect: { x: 211, y: 100, width: 20, height: 20 } }, true],
  ['above', { rect: { x: 100, y: -20, width: 20, height: 20 } }, true],
  // Its corner comes back on the sheet, or leaves it.
  ['turned towards the sheet', { rect: { x: 212, y: 100, width: 20, height: 20 }, rotation: 45 }, false],
  ['turned away', { rect: { x: 170, y: 298, width: 40, height: 4 }, rotation: 0 }, true],
  ['turned back', { rect: { x: 170, y: 298, width: 40, height: 4 }, rotation: 90 }, false],
])('a described shape or map %s of the sheet: only wholly outside is it lost', (_label, place, lost) => {
  const map = drawnMap('p', 's');
  for (const block of [shape('one', place), { ...map, id: 'one', ...place }])
    expect(found(title, block)).toEqual(lost ? [['one', 'off-sheet']] : []);
  expect(found(title, shape('one', { ...place, alt: null }))).toEqual([]);
});
test('a drawing holds words: no part of it can be outside the sheet', () => {
  const at = (x: number) => ({ ...drawing('one'), rect: { x, y: 100, width: 10, height: 10 } });
  expect(found(title, at(200))).toEqual([]);
  expect(found(title, at(201))).toEqual([['one', 'off-sheet']]);
});
test.each<[string, Partial<ComputedBlock>, boolean]>([
  ['at the edges', { rect: { x: 180, y: 292, width: 30, height: 5 } }, false],
  ['too far to the right', { rect: { x: 181, y: 100, width: 30, height: 5 } }, true],
  ['too far to the left', { rect: { x: -1, y: 100, width: 30, height: 5 } }, true],
  ['too low', { rect: { x: 10, y: 294, width: 30, height: 5 } }, true],
  ['too high', { rect: { x: 10, y: -3, width: 30, height: 5 } }, true],
  ['wholly outside', { rect: { x: 10, y: 320, width: 30, height: 5 } }, true],
  // A turn of the block, around its middle.
  ['turned out of the sheet', { rect: { x: 100, y: 290, width: 30, height: 5 }, rotation: 90 }, true],
  ['turned, inside', { rect: { x: 100, y: 200, width: 30, height: 5 }, rotation: 90 }, false],
])('a text %s: a part of it would not be read', (_label, place, lost) => {
  const text = { ...textBlock('one', ['p', 'Un']), ...place };
  expect(found(title, text)).toEqual(lost ? [['one', 'off-sheet', 'text']] : []);
});
test('one line outside is enough, unless it is empty; the words over a drawing count too', () => {
  const at = { rect: { x: 10, y: 285, width: 30, height: 40 } };
  expect(found(title, { ...textBlock('one', ['p', 'Un', 'Deux', 'Trois']), ...at })).toEqual([
    ['one', 'off-sheet', 'text'],
  ]);
  expect(found(title, { ...textBlock('one', ['p', 'Un', 'Deux', '\u00a0', ' ']), ...at })).toEqual([]);
  const written = textBlock('one', ['p', 'Un']).content;
  const chart = drawing('chart');
  if (written.kind !== 'text' || chart.content.kind !== 'drawing') throw new Error('not these');
  const caption = { ...chart.content, caption: written.paragraphs };
  expect(
    found(title, { ...chart, rect: { x: 190, y: 10, width: 10, height: 10 }, content: caption }),
  ).toEqual([['chart', 'off-sheet', 'text']]);
});
test('the main title comes first in what is read', () => {
  const [section, other] = [textBlock('section', ['h2', 'Partie']), textBlock('other', ['h2', 'Fin'])];
  expect(found(title, section, other)).toEqual([]);
  expect(found(textBlock('text', ['p', 'Un']), title, section)).toEqual([]);
  expect(found(section, title, other)).toEqual([['section', 'title-order']]);
  expect(found(textBlock('all', ['h2', 'Partie'], ['h1', 'Titre']))).toEqual([['all', 'title-order']]);
  // Without a main title, the renderer makes one of each.
  expect(found(section, other)).toEqual([]);
});
test('a title made of spaces would be read as a title without a name', () => {
  expect(found(title, textBlock('one', ['h2', '\u00a0 '], ['p', 'Un']))).toEqual([['one', 'blank-title']]);
  expect(found(title, textBlock('one', ['h2', '\n'], ['h2'], ['p', ' ']))).toEqual([]);
  // Not a title for the order.
  expect(found(textBlock('one', ['h2', ' ']), title)).toEqual([['one', 'blank-title']]);
});
test('a line under the end of its own block is too long, wherever the block is', () => {
  const small = { rect: { x: 10, y: 100, width: 40, height: 7 } };
  const text = { ...textBlock('one', ['p', 'Un', 'Deux']), ...small };
  expect(found(title, text)).toEqual([['one', 'too-long']]);
  expect(found(title, { ...text, rotation: 90 })).toEqual([['one', 'too-long']]);
  expect(found(title, { ...text, rect: { ...small.rect, height: 10 } })).toEqual([]);
  // Its place is not the reason: moved, it would still be cut.
  expect(found(title, { ...text, rect: { ...small.rect, y: 289 } })).toEqual([['one', 'too-long']]);
  // The title of a chart.
  const chart = drawing('one');
  if (text.content.kind !== 'text' || chart.content.kind !== 'drawing') throw new Error('not these');
  const caption = { ...chart.content, caption: text.content.paragraphs };
  expect(found(title, { ...chart, ...small, content: caption })).toEqual([['one', 'too-long']]);
  // Said once.
  const composition = compositionOf([problem('too-long')], { drawn: [title, text] });
  expect(preflight(composition, 'pdf-accessible').blocking).toEqual([problem('too-long')]);
});
test('a page that takes its name from its main title needs one', () => {
  const named = (...drawn: ComputedBlock[]) => {
    const composition = compositionOf([], { drawn });
    composition.definition.title.mode = 'auto';
    for (const output of ['pdf', 'png', 'svg'] as const)
      expect(preflight(composition, output).blocking).toEqual([]);
    return preflight(composition, 'pdf-accessible').blocking.map(({ block, kind }) => [block, kind]);
  };
  const section = textBlock('one', ['h2', 'Partie']);
  expect(named(title, section)).toEqual([]);
  expect(named(section)).toEqual([['', 'no-title']]);
  expect(named(textBlock('one', ['h1', '\n'], ['p', 'Un']))).toEqual([['', 'no-title']]);
  // One thing at a time.
  expect(named()).toEqual([['', 'nothing-to-read']]);
  expect(found(section)).toEqual([]);
});

test('what stops at the edge of the page is told for a printer only, before the export', () => {
  const map = computed('map', {
    ...{ kind: 'map', files: { pdf: 'file', svg: 'drawing' }, background: '#dfe7ec' },
  });
  const plain = computed('plain', { kind: 'shape', shape: 'rectangle', fill: '#b4470f' });
  const page = compositionOf([], { drawn: [textBlock('title', ['h1', 'Titre']), map, plain] });
  page.document.bleed = 3;
  expect(preflight(page, 'pdf-printer')).toEqual({
    blocking: [],
    warnings: [{ block: 'map', kind: 'no-bleed', detail: '' }],
  });
  for (const output of ['pdf', 'png'] as const)
    expect(preflight(page, output)).toEqual({ blocking: [], warnings: [] });
});

test.each<[string, Block]>([
  [
    'pictogram',
    { id: 'one', type: 'pictogram', mode, placement, group: null, alt: 'Roue', icon: 'wheel', tint: 'text' },
  ],
  [
    'image',
    {
      ...{ id: 'one', type: 'image', mode, placement, group: null, alt: 'Photo', asset: 'photo' },
      ...{ crop: { x: 0, y: 0, width: 1, height: 1 }, tone: 'original' },
    },
  ],
  [
    'qr',
    { id: 'one', type: 'qr', mode, placement, group: null, alt: 'Lien', url: 'https://workshop.example/' },
  ],
  [
    'shape with an arrow',
    {
      ...{ id: 'one', type: 'shape', mode, placement, group: null, alt: null },
      ...{ shape: 'arrow', paint: { kind: 'solid', color: null } },
    },
  ],
])('a %s is drawn: it stops no export', (_type, block) => {
  const attributes = { x: 0, y: 0, width: 10, height: 10, fill: '#112233' };
  const drawing = {
    tag: 'svg' as const,
    attributes: {},
    children: [{ tag: 'rect' as const, attributes, children: [] }],
  };
  const drawingRect = { x: 0, y: 0, width: 10, height: 10 };
  const drawn = [
    textBlock('title', ['h1', 'Titre']),
    computed('one', { kind: 'drawing', caption: [], drawingRect, drawing }),
  ];
  for (const output of OUTPUTS)
    expect(preflight(compositionOf([], { blocks: [block], drawn }), output).blocking).toEqual([]);
});
test('one block alone is only stopped by what is wrong with it', () => {
  const other: BlockProblem = { block: 'two', kind: 'loading', detail: '' };
  expect(preflight(compositionOf([problem('loading'), other]), 'svg', 'one').blocking).toEqual([
    problem('loading'),
  ]);
  expect(preflight(compositionOf([other]), 'svg', 'one')).toEqual({ blocking: [], warnings: [] });
});
test('what is wrong around a map is told of the map, once', () => {
  const rect = { x: 10, y: 10, width: 40, height: 20 };
  const map: Block = {
    ...newMapBlock('one', { mode: 'free', slot: null, density: null, rect, rotation: 0, z: 1 }, null),
    alt: 'Carte',
  };
  const out = { rect: { x: 900, y: 10, width: 40, height: 20 } };
  const drawn = [
    textBlock('title', ['h1', 'Titre']),
    { ...textBlock('one', ['p', 'Carte']), ...out },
    { ...textBlock('one-decor', ['p', 'Légende']), ...out },
  ];
  const { blocking } = preflight(compositionOf([], { blocks: [map], drawn }), 'pdf-accessible');
  expect(blocking.filter(({ kind }) => kind === 'off-sheet')).toEqual([problem('off-sheet', 'text')]);
});
test('with their print to come, the maps say themselves what stops it', () => {
  const page = compositionOf([], { blocks: [map], drawn: [drawnMap(null, null)] });
  const lost: BlockProblem = { block: 'map', kind: 'map-print', detail: 'xor', layer: 'zones' };
  const image: BlockProblem = { block: 'map', kind: 'map-image', detail: 'fond' };
  for (const output of ['pdf', 'png', 'svg', 'pdf-printer'] as const) {
    expect(preflight(page, output, undefined, [])).toEqual({ blocking: [], warnings: [] });
    expect(preflight(page, output, undefined, [lost, image])).toEqual({
      blocking: [lost],
      warnings: [image],
    });
  }
});
// Three pages, each with its block; the folio of each is not in the definition.
const pagesOf = (problems: BlockProblem[], ...drawn: ComputedBlock[][]): Composition => {
  const one = compositionOf(problems);
  return {
    ...one,
    definition: {
      ...one.definition,
      pages: drawn.map((blocks, i) => ({
        id: `page-${i + 1}`,
        grid: null,
        blocks: blocks.map(({ id }) => (id === 'map' ? map : freeBlock(id, 0, 0))),
      })),
    },
    document: {
      ...one.document,
      pages: drawn.map((blocks, i) => ({
        ...{ title: `Page ${i + 1}`, format: 'a4-portrait' },
        blocks: [...blocks, textBlock(`folio-${i + 1}`, ['p', `${i + 1} / ${drawn.length}`])],
      })),
    },
  };
};
test('a PDF is judged on all its pages, a picture on the one that it shows', () => {
  const found: BlockProblem = { ...problem('error', 'Refusé'), page: 3 };
  const composition = pagesOf(
    [found],
    [textBlock('title', ['h1', 'Titre'])],
    [drawnMap(null, 's')],
    [textBlock('one', ['p', 'Notes'])],
  );
  const missing: BlockProblem = { block: 'map', page: 2, kind: 'missing-map', detail: '' };
  expect(preflight(composition, 'pdf').blocking).toEqual([found, missing]);
  expect(preflight(composition, 'pdf-accessible').blocking).toEqual([found]);
  const blocking = [0, 1, 2, 9].map((page) => preflight(onlyPage(composition, page), 'png').blocking);
  expect(blocking).toMatchObject([[], [{ block: 'map', kind: 'missing-map' }], [found], [found]]);
});
test('what the maps say of their print is told with the page of each', () => {
  const composition = pagesOf([], [textBlock('one', ['p', 'Notes'])], [drawnMap(null, null)]);
  const lost: BlockProblem = { block: 'map', kind: 'map-print', detail: 'xor' };
  expect(preflight(composition, 'pdf', undefined, []).blocking).toEqual([]);
  expect(preflight(composition, 'pdf', undefined, [lost]).blocking).toEqual([{ ...lost, page: 2 }]);
});
test('a picture is sent with its page and the files of its page only', () => {
  const other = { ...drawnMap('q', null), id: 'other' };
  const composition = pagesOf([], [drawnMap('p', 's')], [other]);
  const type = 'application/pdf' as const;
  composition.document.files.push(...['p', 's', 'q'].map((id) => ({ id, type, base64: 'AAAA' })));
  const { definition, document } = onlyPage(composition, 1);
  expect(definition.pages.map(({ id }) => id)).toEqual(['page-2']);
  expect(document.pages.map(({ title }) => title)).toEqual(['Page 2']);
  expect(document.files.map(({ id }) => id)).toEqual(['q']);
  const alone = compositionOf([]);
  expect(onlyPage(alone, 0)).toBe(alone);
});
test('one main title is enough for all the pages, and a folio is nothing to read', () => {
  const blocking = (...drawn: ComputedBlock[][]) => {
    const composition = pagesOf([], ...drawn);
    composition.definition.title.mode = 'auto';
    return preflight(composition, 'pdf-accessible').blocking.map(({ kind, page }) => [kind, page]);
  };
  const [first, notes] = [textBlock('title', ['h1', 'Titre']), textBlock('one', ['p', 'Notes'])];
  expect(blocking([notes], [first])).toEqual([]);
  expect(blocking([notes], [])).toEqual([['no-title', undefined]]);
  expect(blocking([], [])).toEqual([['nothing-to-read', undefined]]);
  // Each page is heard on its own.
  const late = textBlock('late', ['h2', 'Avant'], ['h1', 'Après']);
  expect(blocking([first], [late])).toEqual([['title-order', 2]]);
});

describe('what the page does not say of its figures', () => {
  const name = 'Réparations (Issue : réparé)';
  const source = { label: 'Atelier', updatedAt: null, queriedAt: '2026-01-15T09:00:00Z' };
  const result: DataResult = {
    ...{ indicator: 'repairs@1', name, filter: 'Issue : réparé', unit: '', decimals: 0, additivity: 'sum' },
    ...{ direction: 'neutral', period: null, grouping: { kind: 'none' }, compare: 'none', points: [] },
    ...{ total: 240, source },
  };
  const request = { ...neutralRequest(), groupBy: { kind: 'none' }, compare: 'none' } as const;
  const figure = (id: string, more: object = {}) =>
    ({
      ...{ id, type: 'kpi', mode: 'locked', alt: null, group: null, kind: 'figure', target: null },
      ...{ label: 'Réparations', placement: { mode: 'grid', slot: 'main', order: 0, span: null } },
      data: { from: 'catalogue', request: { ...request, indicator: 'repairs@1' } },
      ...more,
    }) as Block;
  const own = (id: string) => figure(id, { label: 'Prix moyen', data: ownData(id) });
  const cited = { ...freeBlock('src', 0, 0), type: 'text', role: 'sources', text: [] } as unknown as Block;
  const pageWith = (blocks: Block[], results: Record<string, DataResult>, ...said: string[]) => ({
    ...compositionOf([], {
      blocks: [...blocks, cited],
      drawn: [textBlock('title', ['h1', 'Titre']), textBlock('src', ['p', ...said])],
    }),
    results: new Map(Object.entries(results).map(([id, one]) => [id, ready(one)])),
  });
  const warned = (composition: Composition) => {
    const { blocking, warnings } = preflight(composition, 'pdf');
    expect(blocking).toEqual([]);
    return warnings.map(({ block, detail }) => [block, detail]);
  };
  test('a filter, unless a text of the page says it', () => {
    const blocks = [figure('k')];
    expect(warned(pageWith(blocks, { k: result }, 'Source : Atelier'))).toEqual([
      ['k', expect.stringContaining('« Issue : réparé »')],
    ]);
    // Over two lines.
    expect(
      warned(pageWith(blocks, { k: result }, 'Chiffres filtrés : Réparations', '(Issue : réparé).')),
    ).toEqual([]);
    const { filter: _, ...whole } = result;
    expect(warned(pageWith(blocks, { k: whole }, 'Source : Atelier'))).toEqual([]);
  });
  test('a filter that only another block says, or the sources under another name', () => {
    const mute = figure('k', { label: 'Total' });
    const beside = figure('b', { label: null });
    const drawn = textBlock('b', ['p', name]);
    const page = (...said: string[]) => {
      const made = pageWith([mute, beside], { k: result, b: result }, ...said);
      made.document.pages[0]?.blocks.push(drawn);
      return made;
    };
    const told = [['k', expect.stringContaining('« Issue : réparé »')]];
    expect(warned(page('Source : Atelier'))).toEqual(told);
    expect(warned(page('Source : Atelier'))[0]?.[1]).toContain('un lecteur ne le sait pas');
    const apart = 'Chiffres filtrés : Réparations (Issue : réparé).';
    expect(warned(page(apart))).toEqual([['k', expect.stringContaining('rien ne le relie à ce bloc')]]);
    expect(warned(page('Total : chiffres filtrés (Issue : réparé).'))).toEqual([]);
    // Alone in its file, it is without the sources.
    for (const said of ['Source : Atelier', apart, 'Total : chiffres filtrés (Issue : réparé).']) {
      expect(preflight(page(said), 'svg', 'k').warnings).toEqual([
        expect.objectContaining({ block: 'k', detail: expect.stringContaining('un lecteur ne le sait pas') }),
      ]);
    }
    expect(preflight(page(apart), 'svg', 'b').warnings).toEqual([]);
  });
  test('a statistic of the author, unless the sources say it', () => {
    const { filter: _, ...one } = { ...result, name: 'Prix', indicator: 'own.p@1' };
    expect(warned(pageWith([own('p')], { p: one }, 'Source : Atelier'))).toEqual([
      ['p', expect.stringContaining('« Prix »')],
    ]);
    const told = pageWith([own('p')], { p: one }, 'Statistique de l’auteur : Prix');
    expect(warned(told)).toEqual([]);
    // Alone in its file, it is without the sources.
    expect(preflight(told, 'svg', 'p').warnings).toMatchObject([{ block: 'p' }]);
  });
  test('the values that the statistic of another block protects', () => {
    const { filter: _, ...plain } = result;
    const page = pageWith([figure('k')], { k: plain }, 'Source : Atelier');
    expect(warned(page)).toEqual([]);
    page.results.set('k', { ...ready(plain), guard: 'Prix moyen' } as BlockData);
    expect(warned(page)).toEqual([
      ['k', expect.stringContaining('statistique propre du bloc « Prix moyen »')],
    ]);
  });
});
