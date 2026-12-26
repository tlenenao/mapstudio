import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  commit,
  computedDocumentSchema,
  createHistory,
  type DataResult,
  DEFAULT_THEME,
  type Definition,
  formatIdSchema,
  frozenLayoutOf,
  type Indicator,
  neutralOptions,
  neutralRequest,
  pageOf,
  type Rect,
  type SlotId,
  type SvgNode,
  serviceDefinition,
  TEMPLATES,
  type TypedTable,
} from '@mapstudio/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Loaded } from '../data/bindings.ts';
import { typedOf } from '../data/typed.ts';
import { detachBlock } from '../editor/free.ts';
import { moveBlock, removeBlocks } from '../editor/placement.ts';
import { createEditorStore } from '../editor/store.ts';
import { definitionOf, freeBlock, textBlock } from '../editor/testing.ts';
import { loadIcon } from '../icons/icons.ts';
import { texts } from '../texts.ts';
import {
  type BlockData,
  type ComposeInput,
  type Composition,
  compose,
  createComposer,
  missingIn,
  readingOrder,
} from './compose.ts';
import { contentOf } from './content.ts';
import { fakeMeasurer, ready as readyWith } from './testing.ts';

vi.mock('./content.ts', { spy: true });
vi.mock('../icons/icons.ts', { spy: true });
afterEach(() => void vi.mocked(contentOf).mockReset());

const result: DataResult = {
  indicator: 'repairs@1',
  name: 'Réparations',
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  period: null,
  grouping: { kind: 'none' },
  compare: 'none',
  points: [],
  total: 240,
  source: { label: 'Atelier d’exemple', updatedAt: null, queriedAt: '2026-01-15T09:00:00Z' },
};
const ready = (changes: Partial<DataResult> = {}, more = {}) => readyWith({ ...result, ...changes }, more);
const request = {
  from: 'catalogue',
  request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
} satisfies BlockOf<'kpi'>['data'];
const shared = { mode: 'locked', group: null, alt: 'Réparations : 240' } as const;
const grid = (slot: SlotId, order: number) => ({ mode: 'grid', slot, order, span: null }) as const;
const kpi = (id: string, alt: string | null = shared.alt): Block => ({
  ...shared,
  id,
  alt,
  type: 'kpi',
  ...{ kind: 'figure', target: null },
  data: request,
  label: null,
  placement: grid('hero', 0),
});
const donut: Block = {
  ...shared,
  id: 'd',
  type: 'chart',
  kind: 'donut',
  options: neutralOptions(),
  data: request,
  title: null,
  placement: grid('hero', 1),
};
const sources = (text: string): Block => {
  const block = textBlock('src', 'side', 0, text);
  return block.type === 'text' ? { ...block, role: 'sources' } : block;
};
const inputOf = (definition: Definition, results: Record<string, BlockData> = {}): ComposeInput => ({
  definition,
  theme: DEFAULT_THEME,
  results: new Map(Object.entries(results)),
  metadata: { author: 'Amber', date: '2026-01-15T09:00:00.000Z', revision: 1 },
  timeZone: 'Europe/Berlin',
});
const composed = (definition: Definition, results?: Record<string, BlockData>) =>
  compose(inputOf(definition, results), fakeMeasurer().measurer, null);
const blocksOf = ({ document }: Composition) => document.pages[0]?.blocks as ComputedBlock[];
const kinds = ({ problems }: Composition) => problems.map(({ block, kind, detail }) => [block, kind, detail]);

describe('compose', () => {
  it('gives a valid document, in the reading order', async () => {
    const definition = definitionOf(
      freeBlock('high', 0, 0, 2),
      freeBlock('low', 50, 0, 1),
      textBlock('foot', 'footer', 0),
      textBlock('side', 'side', 0),
      textBlock('m2', 'main', 5),
      textBlock('constructor', 'main', 1),
      kpi('k'),
      textBlock('title', 'banner', 0),
    );
    const composition = await composed(definition, { k: ready() });
    const document = computedDocumentSchema.parse(composition.document);
    expect(document.pages[0]?.blocks.map(({ id }) => id)).toEqual([
      ...['title', 'k', 'constructor', 'm2', 'side', 'foot', 'low', 'high'],
    ]);
    expect(document).toMatchObject({ title: 'Sans titre', bleed: 3, metadata: { author: 'Amber' } });
  });
  it('follows the place of the blocks in every template and format, for the document as for the keyboard', async () => {
    for (const { ref } of TEMPLATES)
      for (const format of formatIdSchema.options) {
        const definition = definitionOf(
          textBlock('foot', 'footer', 0),
          textBlock('side', 'side', 0),
          { ...donut, id: 'chart', placement: grid('main', 0) },
          kpi('k'),
          textBlock('title', 'banner', 0),
        );
        definition.template.ref = ref;
        definition.parameters.format = format;
        const composition = await composed(definition, { k: ready(), chart: ready() });
        const read = blocksOf(composition).map(({ id }) => id);
        const keyboard = readingOrder(definition).map(({ id }) => id);
        expect(read, `${ref}, ${format}`).toEqual(keyboard.filter((id) => read.includes(id)));
        blocksOf(composition).forEach(({ id, rect: a }, i, all) => {
          for (const { id: next, rect: b } of all.slice(i + 1)) {
            const isUnder = a.y >= b.y + b.height - 0.01 && a.x < b.x + b.width && b.x < a.x + a.width;
            expect(isUnder, `${ref}, ${format}: ${id} is read before ${next}`).toBe(false);
          }
        });
      }
  });
  it('is called by its first main title, unless the author named it', async () => {
    const main = (id: string, order: number, ...words: string[]): Block => ({
      ...{
        id,
        type: 'text',
        mode: 'locked',
        alt: null,
        group: null,
        role: 'title',
        placement: grid('banner', order),
      },
      text: words.map((text) => ({ kind: 'body', align: 'left', runs: [{ text }] })),
    });
    const definition = definitionOf(
      main('second', 2, 'Autre'),
      main('first', 1, ' ', 'Bilan\u00a0des\nateliers  '),
      textBlock('text', 'banner', 0),
    );
    const { measurer } = fakeMeasurer();
    // As the real one does.
    const tagged: typeof measurer = {
      ...measurer,
      freeze: async (input) =>
        (await measurer.freeze(input)).map((paragraph) =>
          input.role === 'title' ? { ...paragraph, tag: 'h1' } : paragraph,
        ),
    };
    const titleOf = async (definition: Definition) => {
      const { document } = await compose(inputOf(definition), tagged, null);
      expect(computedDocumentSchema.safeParse(document).success).toBe(true);
      return document.title;
    };
    expect(await titleOf(definition)).toBe('Bilan des ateliers');
    expect(await titleOf({ ...definition, title: { mode: 'locked', text: 'Choisi' } })).toBe('Choisi');
    // As long as a title can be.
    expect(await titleOf(definitionOf(main('one', 0, `${'a'.repeat(199)} bc`)))).toBe('a'.repeat(199));
    expect(await titleOf(definitionOf(main('one', 0, `${'a'.repeat(199)}🔧`)))).toBe('a'.repeat(199));
    expect(await titleOf(definitionOf(textBlock('text', 'banner', 0)))).toBe('Sans titre');
  });
  it('shows a free block of a larger format at the edge, and leaves the definition as it is', async () => {
    const page = definitionOf(freeBlock('far', 900, 10), freeBlock('near', 1.23456, 5));
    const { layout, definition } = await composed(page);
    expect(layout.rects).toMatchObject({ far: { x: 190, y: 10 }, near: { x: 1.23456, y: 5 } });
    expect(definition).toBe(page);
  });
  it('freezes the texts at the width of each density tried, and only then', async () => {
    const { measurer, frozen } = fakeMeasurer();
    const page = definitionOf(
      textBlock('a', 'footer', 0, 'x'.repeat(14)),
      textBlock('b', 'main', 0, 'short'),
    );
    // 14 mm: too high for a cell of the footer in every density.
    const { layout } = await compose(inputOf(page), measurer, null);
    expect(layout.density).toBe('dense');
    expect([...new Set(frozen)].map((text) => text.replace('x'.repeat(14), 'a'))).toEqual([
      ...['a 11', 'short 11', 'a 10', 'short 10', 'a 9', 'short 9'],
    ]);
    frozen.length = 0;
    await compose(inputOf(definitionOf(textBlock('b', 'main', 0, 'short'))), measurer, null);
    expect(new Set(frozen)).toEqual(new Set(['short 11']));
  });
  it('keeps what a block looks like when it leaves the grid', async () => {
    const page = {
      ...definitionOf(kpi('k'), textBlock('t', 'main', 0)),
      template: { ref: 'figure@1', density: 'auto' as const },
    };
    const results = { k: ready() };
    const first = await composed(page, results);
    const { layout } = first;
    const detached = structuredClone(page);
    for (const id of ['k', 't']) detachBlock(detached, id, layout.rects[id] as Rect, layout.density);
    // The place is written in hundredths of a millimetre.
    const looks = (one: Composition) =>
      Object.fromEntries(
        blocksOf(one).map(({ id, content }) => [id, JSON.stringify(content).match(/size":[\d.]+/g)]),
      );
    expect(looks(first).k).toHaveLength(2);
    expect(looks(await composed(detached, results))).toEqual(looks(first));
  });
  it('gives each text the lines of the density kept', async () => {
    const { document } = await composed(definitionOf(textBlock('a', 'footer', 0, 'x'.repeat(14))));
    expect(document.pages[0]?.blocks[0]?.content).toMatchObject({ paragraphs: [{ style: { size: 9 } }] });
  });

  describe('keeps the object of a block', () => {
    const page = definitionOf(
      textBlock('a', 'main', 0),
      textBlock('b', 'main', 1),
      kpi('k'),
      freeBlock('f', 0, 0),
    );
    const results = { k: ready() };
    it('when another one changes', async () => {
      const { measurer } = fakeMeasurer();
      const first = await compose(inputOf(page, results), measurer, null);
      const changed = structuredClone(page);
      const [a] = pageOf(changed).blocks;
      if (a?.type === 'text') a.text = [{ kind: 'body', align: 'left', runs: [{ text: 'Autre' }] }];
      const second = await compose(inputOf(changed, { k: ready() }), measurer, first);
      const [before, after] = [blocksOf(first), blocksOf(second)];
      expect(after.map((block, i) => block === before[i])).toEqual([true, false, true, true]);
    });
    it('after a removal and its undo, which create the blocks again', async () => {
      const { measurer } = fakeMeasurer();
      const store = createEditorStore(page, {
        now: () => '2026-01-15T09:00:00.000Z',
        newId: () => 'c',
        author: { kind: 'assistant' },
        onChange: () => {},
      });
      const first = await compose(inputOf(page, results), measurer, null);
      store.getState().change('supprimer', (draft) => removeBlocks(draft, ['a']));
      store.getState().undo();
      const { definition } = store.getState().history;
      expect(pageOf(definition).blocks[1]).not.toBe(pageOf(page).blocks[1]);
      const second = await compose(inputOf(definition, results), measurer, first);
      expect(blocksOf(second).every((block, i) => block === blocksOf(first)[i])).toBe(true);
    });
    it('but not when it moves', async () => {
      const { measurer } = fakeMeasurer();
      const first = await compose(inputOf(page, results), measurer, null);
      const { history } = commit(
        createHistory(page),
        { id: 'c', at: '', author: { kind: 'assistant' }, label: '' },
        (draft) => moveBlock(draft, 'b', 'side', 0),
      );
      const second = await compose(inputOf(history.definition, results), measurer, first);
      const [before, after] = [first, second].map((one) => blocksOf(one).find(({ id }) => id === 'b'));
      expect(after).not.toBe(before);
      expect(after?.rect).not.toEqual(before?.rect);
    });
  });

  describe('finds the problems', () => {
    it('a name that is cut, but not one that ends with the same mark', async () => {
      const told = async (label: string) =>
        kinds(
          await composed(definitionOf({ ...kpi('k'), label } as Block, sources('Atelier d’exemple')), {
            k: ready(),
          }),
        );
      expect(await told('Réparations, visites…')).toEqual([]);
      expect(await told('Réparations de tous les ateliers '.repeat(30))).toEqual([
        ['k', 'annotation', texts.blocks.cutName],
      ]);
    });
    const cited = sources('Source : Atelier d’exemple');
    it('none on a page without a fault', async () => {
      expect(kinds(await composed(definitionOf(kpi('k'), cited), { k: ready() }))).toEqual([]);
    });
    it('too-long and unplaced', async () => {
      const page = definitionOf(
        textBlock('long', 'side', 0, 'x'.repeat(400)),
        ...['p', 'q'].map((id, order): Block => {
          const block = textBlock(id, 'footer', order);
          return {
            ...block,
            placement: { mode: 'grid', slot: 'footer', order, span: { cols: 12, rows: 1 } },
          };
        }),
      );
      expect(kinds(await composed(page))).toEqual([
        ['q', 'unplaced', ''],
        ['long', 'too-long', ''],
      ]);
    });
    it('missing-glyph, in a text and in a drawing', async () => {
      const page = definitionOf(textBlock('a', 'main', 0, 'Bien ★★ noté ☂'), kpi('k'), cited);
      expect(kinds(await composed(page, { k: ready() }))).toEqual([['a', 'missing-glyph', '★☂']]);
    });
    it('missing-glyph, in the font of each label of a drawing', () => {
      const label = (font: 'Source Sans 3' | 'Source Serif 4', text: string): SvgNode => ({
        tag: 'text',
        attributes: { 'font-family': `'${font}'` },
        children: [text],
      });
      const missing = (...children: SvgNode[]) =>
        missingIn(
          {
            kind: 'drawing',
            caption: [],
            drawingRect: { x: 0, y: 0, width: 1, height: 1 },
            drawing: { tag: 'svg', attributes: {}, children },
          },
          DEFAULT_THEME,
        );
      // Only the first of the two fonts has this letter.
      expect(missing(label('Source Sans 3', 'Ɔ ★'))).toBe('★');
      expect(missing(label('Source Serif 4', 'Ɔ'))).toBe('Ɔ');
    });
    it('loading, also for a block without any data yet, and error', async () => {
      const page = definitionOf(kpi('k'), kpi('l'), kpi('constructor'), cited);
      const results = { k: { status: 'loading' }, l: { status: 'error', message: 'Refusé' } } as const;
      expect(kinds(await composed(page, results))).toEqual([
        ['k', 'loading', ''],
        ['l', 'error', 'Refusé'],
        ['constructor', 'loading', ''],
      ]);
    });
    it('no-data, which a masked figure is not', async () => {
      const page = definitionOf(kpi('k'), kpi('l'), donut, cited);
      const results = {
        k: ready({ total: null }),
        l: ready({ total: null, totalMasked: true }),
        d: ready({ total: null }),
      };
      expect(kinds(await composed(page, results))).toEqual([
        ['k', 'no-data', ''],
        ['d', 'no-data', ''],
      ]);
    });
    it('chart', async () => {
      const points = [{ key: 'a', label: 'A', value: 1 }];
      const results = { d: ready({ additivity: 'ratio', points }) };
      expect(kinds(await composed(definitionOf(donut, cited), results))).toEqual([
        ['d', 'chart', 'not-additive'],
      ]);
    });
    it('partial: what is missing beside a value, before the form that lacks it', async () => {
      const bars: Block = { ...donut, kind: 'reference-bar' };
      const [k, d] = [ready(), ready()].map((data) => ({
        ...data,
        failed: ['Sans référence.', 'Ni autre.'],
      }));
      expect(kinds(await composed(definitionOf(kpi('k'), bars, cited), { k, d } as never))).toEqual([
        ['k', 'partial', 'Sans référence. Ni autre.'],
        ['d', 'partial', 'Sans référence. Ni autre.'],
      ]);
    });
    it('one that another try cannot change', async () => {
      const [lasting, passing] = [
        { status: 'error', message: 'x', isLasting: true },
        { status: 'error', message: 'x' },
      ];
      const { problems } = await composed(definitionOf(kpi('k'), donut, cited), {
        k: lasting,
        d: passing,
      } as never);
      expect(problems).toEqual([
        { block: 'k', kind: 'error', detail: 'x', isLasting: true },
        { block: 'd', kind: 'error', detail: 'x' },
      ]);
    });
    it('an annotation without room in this frame, which would be shown in a larger one', async () => {
      const points = ['a', 'b', 'c'].map((key, i) => ({ key, label: key, value: 9 - 4 * i }));
      const named = (key: string): Block => ({
        ...donut,
        kind: 'bar',
        options: { ...neutralOptions(), annotations: [{ kind: 'callout', key, label: 'Neuf' }] },
      });
      const results = { d: ready({ grouping: { kind: 'dimension', dimension: 'z', name: 'Zone' }, points }) };
      // Above the lowest bar, but not above the highest one.
      expect(kinds(await composed(definitionOf(named('c'), cited), results))).toEqual([]);
      expect(kinds(await composed(definitionOf(named('a'), cited), results))).toEqual([
        [
          ...['d', 'annotation'],
          'un repère n’est pas affiché (Neuf). Agrandissez le bloc, ou raccourcissez le texte du repère.',
        ],
      ]);
      // No frame would show it: another form, or another place.
      const [found] = (await composed(definitionOf(named('gone'), cited), results)).problems;
      expect(found?.detail).toContain('Changez de forme, ou corrigez le repère');
      // Small charts show no line: a single one would.
      const split: Block = {
        ...{ ...donut, kind: 'bar' },
        options: {
          ...neutralOptions(),
          multiples: true,
          annotations: [{ kind: 'line', at: 5, label: 'Seuil' }],
        },
      };
      const series = ['x', 'y'].map((key) => ({ key, label: key, points }));
      const cut = ready({
        ...{ grouping: { kind: 'dimension', dimension: 'z', name: 'Zone' }, points, series },
        split: { kind: 'dimension', dimension: 'o', name: 'Issue' },
      });
      const [small] = (await composed(definitionOf(split, cited), { d: cut })).problems;
      expect(small?.detail).toBe(
        'un repère n’est pas affiché (Seuil). Décochez « Un petit graphique par série » dans les réglages du bloc.',
      );
    });
    it('a form without what it needs, which stops neither the page nor its other blocks', async () => {
      const map: Block = { ...donut, kind: 'locator-map' };
      const page = definitionOf(map, kpi('k'), cited);
      const composition = await composed(page, { d: ready(), k: ready() });
      expect(kinds(composition)).toEqual([['d', 'chart', 'needs-zones']]);
      expect(blocksOf(composition).map(({ id }) => id)).toContain('k');
    });
    it('missing-alt, not for a decorative shape, a text nor data, which describe themselves', async () => {
      const icon: Block = {
        ...{
          id: 'i',
          type: 'pictogram',
          mode: 'locked',
          alt: null,
          group: null,
          icon: 'wrench',
          tint: 'text',
        },
        placement: grid('main', 1),
      };
      const page = definitionOf(kpi('k', null), icon, freeBlock('f', 0, 0), textBlock('t', 'main', 0), cited);
      expect(kinds(await composed(page, { k: ready() }))).toEqual([['i', 'missing-alt', '']]);
    });
    it('missing-source: no block of sources, or another source in it', async () => {
      const missing = [['k', 'missing-source', 'Atelier d’exemple']];
      expect(kinds(await composed(definitionOf(kpi('k')), { k: ready() }))).toEqual(missing);
      const other = definitionOf(kpi('k'), sources('Source : autre'));
      expect(kinds(await composed(other, { k: ready() }))).toEqual(missing);
      // The label is known only once the data are there, but the lack of a block already is.
      expect(kinds(await composed(definitionOf(kpi('k'))))).toEqual([
        ['k', 'loading', ''],
        ['k', 'missing-source', ''],
      ]);
    });
    it('map-overlap: a block over a map and under a later one, once the maps have their files', async () => {
      const { contentOf: real } = await vi.importActual<typeof import('./content.ts')>('./content.ts');
      const page = definitionOf(
        freeBlock('m1', 0, 0, 1),
        freeBlock('between', 30, 5, 2),
        freeBlock('m2', 60, 0, 3),
        freeBlock('over', 65, 5, 4),
      );
      const withFiles = (pdf: string | null) =>
        vi
          .mocked(contentOf)
          .mockImplementation(async (block, context) =>
            block.id.startsWith('m')
              ? { kind: 'map', files: { pdf, svg: null }, background: '#eeeeee' }
              : real(block, context),
          );
      const overlaps = async () => kinds(await composed(page)).filter(([, kind]) => kind !== 'missing-alt');
      withFiles('file');
      expect(await overlaps()).toEqual([['between', 'map-overlap', '']]);
      withFiles(null);
      expect(await overlaps()).toEqual([]);
    });
    it('finds a source whose accents are written in two characters, not one in capitals', async () => {
      const cite = async (text: string) =>
        kinds(await composed(definitionOf(kpi('k'), sources(text)), { k: ready({ source: accented }) }));
      const accented = { label: 'Atelier de réparation', updatedAt: null, queriedAt: '2026-01-15T09:00:00Z' };
      expect(await cite(accented.label.normalize('NFD'))).toEqual([]);
      expect(await cite(accented.label.toUpperCase())).toHaveLength(1);
    });
    it('finds a source written with other spaces, apostrophes and line breaks', async () => {
      const text = "Source : Ate-\nlier\u00a0d'exemple";
      expect(kinds(await composed(definitionOf(kpi('k'), sources(text)), { k: ready() }))).toEqual([]);
    });
  });
});

describe('the icon of a chart', () => {
  const points = ['Halle', 'Gare', 'Port'].map((label, i) => ({
    ...{ key: label, label, value: 30 - i, masked: false, isRest: false },
  }));
  const grouped = ready({ grouping: { kind: 'dimension', id: 'site', name: 'Site' }, points } as never);
  const months = ['2024-01', '2024-02', '2024-03', '2024-04'].map((key, i) => ({
    ...{ key, label: key, value: [30, 20, 10, 40][i], masked: false, isRest: false },
  }));
  const timed = ready({ grouping: { kind: 'time', unit: 'month' }, points: months } as never);
  const ranking = (icon: string | null): Block => ({
    ...(donut as BlockOf<'chart'>),
    kind: 'ranking',
    options: { ...neutralOptions(), icon },
  });
  const drawn = async (icon: string | null) => {
    const composition = await composed(definitionOf(ranking(icon)), { d: grouped });
    const { content } = blocksOf(composition)[0] as ComputedBlock;
    return { composition, drawing: JSON.stringify(content) };
  };
  const errorsOf = (composition: Composition) => kinds(composition).filter(([, kind]) => kind === 'error');
  it('is drawn beside each row, and one that is gone is left out', async () => {
    const wrench = JSON.stringify((await loadIcon('wrench'))?.nodes);
    const { drawing, composition } = await drawn('wrench');
    expect(drawing.split(wrench)).toHaveLength(4);
    expect(errorsOf(composition)).toEqual([]);
    expect((await drawn('gone')).drawing).toBe((await drawn(null)).drawing);
  });
  it('is neither loaded nor missed by a form that does not draw it', async () => {
    vi.mocked(loadIcon).mockClear();
    const block = { ...ranking('wrench'), kind: 'bar' } as Block;
    const composition = await composed(definitionOf(block), { d: grouped });
    expect(errorsOf(composition)).toEqual([]);
    expect(loadIcon).not.toHaveBeenCalled();
  });
  it('tells the values out of the axis, and the ends that a form does not follow', async () => {
    const axis = { from: 25, to: null, title: null };
    const detailOf = async (kind: 'line' | 'bar') => {
      const block = { ...ranking(null), kind, options: { ...neutralOptions(), axis } } as Block;
      return (await composed(definitionOf(block), { d: kind === 'bar' ? grouped : timed })).problems.find(
        ({ kind }) => kind === 'annotation',
      )?.detail;
    };
    expect(await detailOf('line')).toBe(texts.blocks.outsideAxis(2));
    expect(await detailOf('bar')).toBe(texts.blocks.axisIgnored);
  });
  it('tells a mark out of the axis beside the values that are, and beside an icon that did not come', async () => {
    const annotations = [{ kind: 'line', at: 5, label: 'Objectif' }];
    const options = { ...neutralOptions(), icon: 'wrench', annotations };
    const saidOf = async (block: object, data: typeof timed) =>
      kinds(await composed(definitionOf({ ...ranking(null), ...block } as Block), { d: data }))
        .filter(([, kind]) => kind === 'annotation' || kind === 'error')
        .map(([, , detail]) => detail);
    const axis = { from: 25, to: null, title: null };
    expect(await saidOf({ kind: 'line', options: { ...options, axis } }, timed)).toEqual([
      texts.blocks.outsideAxis(2),
      expect.stringContaining('(Objectif)'),
    ]);
    vi.mocked(loadIcon).mockRejectedValueOnce(new Error('offline'));
    const ignored = { ...options, annotations: [], axis };
    expect(await saidOf({ options: ignored }, grouped)).toEqual([
      texts.blocks.axisIgnored,
      texts.blocks.iconNotLoaded,
    ]);
  });
  it('says when its file did not come, and the chart is there without it', async () => {
    vi.mocked(loadIcon).mockRejectedValueOnce(new Error('offline'));
    const { drawing, composition } = await drawn('wrench');
    expect(errorsOf(composition)).toEqual([['d', 'error', texts.blocks.iconNotLoaded]]);
    expect(drawing).toBe((await drawn(null)).drawing);
  });
});

describe('a block that cannot be drawn', () => {
  const failing = { kind: 'error', detail: texts.blocks.objectsNotLoaded, isLasting: true };
  it('says so in its frame, whatever its type, and leaves the rest of the page', async () => {
    const { contentOf: real } = await vi.importActual<typeof import('./content.ts')>('./content.ts');
    const page = definitionOf(
      kpi('k'),
      { ...donut, id: 'd' },
      textBlock('t', 'main', 0),
      freeBlock('f', 10, 10, 1),
      textBlock('good', 'side', 0),
    );
    vi.mocked(contentOf).mockImplementation(async (block, context) => {
      if (block.id !== 'good') throw new Error('broken');
      return real(block, context);
    });
    const composition = await composed(page, { k: ready(), d: ready() });
    expect(blocksOf(composition).map(({ id }) => id)).toHaveLength(5);
    expect(blocksOf(composition).find(({ id }) => id === 'good')?.content.kind).toBe('text');
    for (const block of ['k', 'd', 't', 'f'])
      expect(composition.problems.filter((one) => one.block === block && one.kind === 'error')).toEqual([
        { block, ...failing },
      ]);
    expect(computedDocumentSchema.safeParse(composition.document).success).toBe(true);
  });
  it('a text that cannot be measured keeps a frame to select', async () => {
    const { measurer } = fakeMeasurer();
    const composition = await compose(
      inputOf(definitionOf(textBlock('t', 'main', 0, 'broken'), textBlock('good', 'main', 1, 'good'))),
      {
        ...measurer,
        freeze: async (input) => {
          if (input.text[0]?.runs[0]?.text === 'broken') throw new Error('broken');
          return measurer.freeze(input);
        },
      },
      null,
    );
    expect(composition.problems).toEqual([{ block: 't', ...failing }]);
    for (const { rect } of blocksOf(composition)) expect(rect.height).toBeGreaterThan(2);
  });
});

describe('when no text can be measured', () => {
  const broken = {
    ...fakeMeasurer().measurer,
    freeze: () => Promise.reject(new Error('no font')),
  };
  it('the page fails as a whole: the last one stays, rather than one of empty frames', async () => {
    const input = inputOf(definitionOf(textBlock('t', 'main', 0, 'one'), textBlock('u', 'main', 1, 'two')));
    await expect(compose(input, broken, null)).rejects.toThrow('no font');
  });
});

describe('what the document tells of its data', () => {
  const from = (label: string, updatedAt: string | null): BlockData =>
    ready({ ...result, source: { ...result.source, label, updatedAt } });
  const told = async (results: Record<string, BlockData>) => {
    const definition = definitionOf(...Object.keys(results).map((id) => kpi(id)));
    const { document } = await composed(definition, results);
    const { sources, dataDate } = computedDocumentSchema.parse(document).metadata;
    return { sources, dataDate, titles: document.pages.map(({ title }) => title) };
  };
  it('each source once, and the date of the oldest', async () => {
    const results = {
      a: from('Atelier', '2026-03-01T00:00:00Z'),
      b: from('Enquête', '2026-01-15T00:00:00Z'),
      c: from('Atelier', null),
    };
    expect(await told(results)).toEqual({
      ...{ sources: ['Atelier', 'Enquête'], dataDate: '2026-01-15T00:00:00.000Z' },
      titles: ['Sans titre'],
    });
  });
  it('none without data, nor a date that no source has', async () => {
    expect(await told({ a: { status: 'loading' } })).toMatchObject({ sources: [], dataDate: null });
    expect(await told({ a: from('Atelier', null) })).toMatchObject({ sources: ['Atelier'], dataDate: null });
  });
  it('a name too long is cut, never in the middle of a character, and an empty one is not a source', async () => {
    const long = `${'a'.repeat(299)}\u{1f527}`;
    const results = { a: from(long, null), b: from('', null) };
    expect((await told(results)).sources).toEqual(['a'.repeat(299)]);
  });
});

describe('an automatic block of sources', () => {
  const auto: Block = {
    ...{ id: 'src', type: 'text', mode: 'auto', alt: null, group: null, role: 'sources', text: [] },
    placement: grid('footer', 0),
  };
  const page = definitionOf(kpi('k'), kpi('l'), auto);
  const wordsOf = ({ document }: Composition) => {
    const content = document.pages[0]?.blocks.find(({ id }) => id === 'src')?.content;
    return content?.kind === 'text'
      ? content.paragraphs.flatMap(({ lines }) => lines.flatMap(({ runs }) => runs.map(({ text }) => text)))
      : [];
  };
  // The false measurer gives a paragraph one millimetre per character: far too much for its slot.
  const dataKinds = (composition: Composition) =>
    kinds(composition).filter(([, kind]) => kind !== 'too-long');
  const from = (label: string): Partial<DataResult> => ({ source: { ...result.source, label } });
  it('cites every block, in the configured time zone, and leaves the definition as it is', async () => {
    const late = { ...result.source, queriedAt: '2026-01-15T23:30:00Z' };
    const composition = await composed(page, { k: ready({ source: late }), l: ready({ source: late }) });
    expect(wordsOf(composition).join('')).toBe(
      'Source : Atelier d’exemple (données interrogées le 16 janvier 2026).',
    );
    expect(composition.definition).toBe(page);
    expect(dataKinds(composition)).toEqual([]);
  });
  it('has nothing to cite for a list of pages, but still cites its other data', async () => {
    const lines = { kind: 'summary', rows: [{ name: 'Nord', page: 3 }] } as const;
    const list = serviceDefinition(definitionOf(), lines, {
      title: 'Vélos',
      date: '2026-01-15',
      ranking: null,
    });
    const table = pageOf(list).blocks.find(({ type }) => type === 'table') as BlockOf<'table'>;
    const results = {
      table: { status: 'ready', loaded: typedOf(table, list) as Loaded } as const,
      k: ready(),
    };
    const problemsOf = async (definition: Definition, isList: boolean) =>
      dataKinds(await compose({ ...inputOf(definition, results), isList }, fakeMeasurer().measurer, null));
    expect(await problemsOf(list, true)).toEqual([]);
    expect(await problemsOf(list, false)).toEqual([['table', 'missing-source', 'Vélos']]);
    const more = {
      ...list,
      pages: [{ id: 'page-1', grid: null, blocks: [...pageOf(list).blocks, kpi('k')] }],
    };
    expect(await problemsOf(more, true)).toEqual([['k', 'missing-source', 'Atelier d’exemple']]);
  });
  it('follows the data, and keeps the source of a figure that is being read again', async () => {
    const { measurer } = fakeMeasurer();
    const first = await compose(inputOf(page, { k: ready(from('A')), l: ready(from('B')) }), measurer, null);
    expect(wordsOf(first).join('')).toMatch(/^Source : A .*Source : B /);
    const { source } = { ...result, ...from('A') };
    const results = {
      k: { status: 'loading', previous: { result: { ...result, source }, others: [], reference: null } },
      l: ready(from('C')),
    } as const;
    const second = await compose(inputOf(page, results), measurer, first);
    expect(wordsOf(second).join('')).toMatch(/^Source : A .*Source : C /);
    expect(dataKinds(second)).toEqual([['k', 'loading', '']]);
  });
  it('cites also the other indicators and the reference, which must all be there', async () => {
    const others = [{ ...result, ...from('B') }];
    const reference = { ...result, ...from('C') };
    const results = { k: ready(from('A'), { others, reference }) };
    const composition = await composed(
      definitionOf(kpi('k'), page.pages[0]?.blocks.at(-1) as Block),
      results,
    );
    expect(wordsOf(composition).join('')).toMatch(/^Source : A .*Source : B .*Source : C /);
    expect(dataKinds(composition)).toEqual([]);
    const partly = await composed(definitionOf(kpi('k'), sources('Source : A et C')), results);
    expect(dataKinds(partly)).toEqual([['k', 'missing-source', 'B']]);
  });
  it('takes the height of what it says', async () => {
    expect((await composed(page, {})).layout.overflowing).toEqual([]);
    const { layout } = await composed(page, { k: ready(), l: ready() });
    expect(layout.overflowing).toEqual(['src']);
  });
  it('is no longer written once the author has changed it', async () => {
    const locked = definitionOf(kpi('k'), sources('Source : à la main'));
    const composition = await composed(locked, { k: ready() });
    expect(wordsOf(composition)).toEqual(['Source : à la main']);
  });
});

describe('the automatic texts', () => {
  const ABOUT = { ...{ versions: new Map(), subjects: [] }, ...{ licences: [], defaultLicence: null } };
  const auto = (role: 'title' | 'takeaways', slot: SlotId): Block => ({
    ...{ id: role, type: 'text', mode: 'auto', alt: null, group: null, role, text: [] },
    placement: grid(slot, 0),
  });
  const page = definitionOf(
    auto('title', 'banner'),
    textBlock('t', 'main', 0),
    kpi('k'),
    auto('takeaways', 'side'),
  );
  const compared = (previousTotal: number) =>
    ({ ...result, compare: 'previous-year', previousTotal }) as const;
  const wordsOf = ({ document }: Composition, id: string) => {
    const content = document.pages[0]?.blocks.find((block) => block.id === id)?.content;
    if (content?.kind !== 'text') return null;
    return content.paragraphs.map(({ lines }) =>
      lines.flatMap(({ runs }) => runs.map(({ text }) => text)).join(''),
    );
  };
  const { measurer } = fakeMeasurer();
  const composedAfter = (data: BlockData, previous: Composition | null, definition = page) =>
    compose(inputOf(definition, { k: data }), measurer, previous);

  it('follow the data, without a change of the definition, and the same twice', async () => {
    const first = await composedAfter(ready(compared(200)), null);
    expect(wordsOf(first, 'takeaways')?.[1]).toContain('20\u202f%');
    expect(wordsOf(first, 'title')).toEqual(['Réparations']);
    expect(first.definition).toBe(page);
    expect(first.facts).toHaveLength(1);
    expect((await composedAfter(ready(compared(200)), null)).document).toEqual(first.document);
    const second = await composedAfter(ready(compared(160)), first);
    expect(wordsOf(second, 'takeaways')?.[1]).toContain('50\u202f%');
    expect(wordsOf(second, 't')).toEqual(['Texte t']);
  });
  it('leave no line to save, unlike those of the author', async () => {
    const { document, definition } = await composedAfter(ready(compared(200)), null);
    // The measurer of these tests gives one key to all.
    for (const { id, content } of document.pages[0]?.blocks ?? [])
      if (content.kind === 'text')
        content.paragraphs = content.paragraphs.map((one, i) => ({ ...one, key: `${id}-${i}` }));
    expect(wordsOf({ document } as Composition, 'takeaways')?.join()).toMatch(/\d/);
    expect(frozenLayoutOf(document, definition).paragraphs.map(({ key }) => key)).toEqual(['t-0']);
  });
  it('say nothing of a table typed on the page, which says its day itself', async () => {
    const table: TypedTable = {
      ...{ id: 'visits', name: 'Visites', source: 'Comptage', date: '2026-01-10' },
      columns: [
        { name: 'Atelier', kind: 'text' },
        { name: 'Visites', kind: 'number' },
        { name: 'Avant', kind: 'number' },
      ],
      rows: [['Nord', 240, 200]],
    };
    const data: BlockOf<'kpi'>['data'] = {
      ...{ from: 'table', table: 'visits' },
      ...{ label: 0, value: 1, previous: 2, with: [] },
    };
    const typed: Block = { ...(kpi('k') as BlockOf<'kpi'>), data };
    const definition = { ...definitionOf(auto('takeaways', 'side'), typed), tables: [table] };
    const loaded = typedOf(typed as BlockOf<'kpi'>, definition);
    expect(loaded?.result).toMatchObject({ typed: true, total: 240 });
    const composition = await composedAfter({ status: 'ready', loaded: loaded as Loaded }, null, definition);
    expect(composition.facts).toEqual([]);
    expect(JSON.stringify(composition.document)).toContain('Donnée saisie, 10 janvier 2026');
    expect(JSON.stringify(wordsOf(composition, 'takeaways'))).not.toMatch(/240|20/);
  });
  it('stay, pale, while their data load, and are empty before the first ones', async () => {
    expect(wordsOf(await composedAfter({ status: 'loading' }, null), 'takeaways')).toEqual([]);
    const first = await composedAfter(ready(compared(200)), null);
    const loading = await composedAfter({ status: 'loading' }, first);
    expect(wordsOf(loading, 'takeaways')).toEqual(wordsOf(first, 'takeaways'));
    const colorOf = ({ document }: Composition, id: string) => {
      const content = document.pages[0]?.blocks.find((block) => block.id === id)?.content;
      return content?.kind === 'text' && content.paragraphs[0]?.style.color;
    };
    expect(colorOf(loading, 'takeaways')).not.toBe(colorOf(first, 'takeaways'));
    expect(colorOf(loading, 't')).toBe(colorOf(first, 't'));
  });
  it('do not give the figures of an indicator to the next one', async () => {
    const first = await composedAfter(ready(compared(200)), null);
    const next = structuredClone(page);
    const block = pageOf(next).blocks.find(({ id }) => id === 'k');
    if (block?.type === 'kpi' && block.data.from === 'catalogue') block.data.request.indicator = 'visits@1';
    const input = inputOf(next, { k: ready(compared(160)) });
    // The editor says so: the results are still those of the question before.
    const between = await compose({ ...input, about: { ...ABOUT, isBehind: true } }, measurer, first);
    expect(between.isWaiting).toBe(true);
    expect(wordsOf(between, 'takeaways')).toEqual(wordsOf(first, 'takeaways'));
  });
  it('wait for the name of the entity', async () => {
    const one = structuredClone(page);
    one.parameters.entity = { level: 'zone', code: 'Z01' };
    const input = inputOf(one, { k: ready(compared(200)) });
    const before = await compose({ ...input, about: ABOUT }, measurer, null);
    expect([before.isWaiting, wordsOf(before, 'title'), wordsOf(before, 'takeaways')]).toEqual([
      true,
      [],
      [],
    ]);
    const after = await compose({ ...input, about: { ...ABOUT, entityName: 'Slate' } }, measurer, before);
    expect([after.isWaiting, wordsOf(after, 'title')]).toEqual([false, ['Réparations, Slate']]);
  });
  it('still say what the page is about when all its data failed', async () => {
    const versions = new Map([
      [
        'repairs@1',
        { status: 'ready', retired: false, isRaised: false, indicator: { name: 'Réparations' } as Indicator },
      ],
    ] as const);
    const input = inputOf(page, { k: { status: 'error', message: 'Panne' } });
    const failed = await compose({ ...input, about: { ...ABOUT, versions } }, measurer, null);
    expect([wordsOf(failed, 'title'), wordsOf(failed, 'takeaways')]).toEqual([['Réparations'], []]);
  });
  it('say nothing of what failed', async () => {
    const first = await composedAfter(ready(compared(200)), null);
    const failed = await composedAfter({ status: 'error', message: 'Panne' }, first);
    expect(wordsOf(failed, 'takeaways')).toEqual([]);
    expect(failed.facts).toEqual([]);
    // Nor does the author begin with it.
    expect(failed.written.size).toBe(0);
  });
  it('say nothing of a figure that has no room on the page', async () => {
    const wide = (id: string, order: number): Block => ({
      ...textBlock(id, 'footer', order),
      placement: { mode: 'grid', slot: 'footer', order, span: { cols: 12, rows: 1 } },
    });
    const lost: Block = {
      ...kpi('k'),
      placement: { mode: 'grid', slot: 'footer', order: 9, span: { cols: 12, rows: 1 } },
    };
    const full = definitionOf(wide('a', 0), lost, auto('takeaways', 'side'));
    const composition = await composedAfter(ready(compared(200)), null, full);
    expect(composition.layout.unplaced).toEqual(['k']);
    expect(wordsOf(composition, 'takeaways')).toEqual([]);
  });
  it('are shorter when their frames have no room, rather than cut', async () => {
    const second: Block = { ...kpi('l'), placement: grid('hero', 1) };
    const both = definitionOf(auto('title', 'banner'), kpi('k'), second, auto('takeaways', 'side'));
    const other = { ...compared(100), indicator: 'visits@1', name: 'Visites' };
    const block = pageOf(both).blocks[2];
    if (block?.type === 'kpi' && block.data.from === 'catalogue')
      block.data = { ...block.data, request: { ...block.data.request, indicator: 'visits@1' } };
    // Here a character is one millimetre high: no sentence fits in the banner, and one in the takeaways.
    const composition = await composed(both, { k: ready(compared(200)), l: ready(other) });
    expect(composition.facts).toHaveLength(2);
    expect(wordsOf(composition, 'title')).toEqual(['Réparations et visites']);
    expect(wordsOf(composition, 'takeaways')).toHaveLength(2);
    expect(composition.layout.overflowing).toEqual([]);
  });
  it('name the entity above the takeaways when the title has no room for it', async () => {
    const one = structuredClone(page);
    one.parameters.entity = { level: 'zone', code: 'Z01' };
    const entityName = 'Territoire '.repeat(11).trim();
    const input = inputOf(one, { k: ready(compared(200)) });
    const composition = await compose({ ...input, about: { ...ABOUT, entityName } }, measurer, null);
    expect(wordsOf(composition, 'title')).toEqual(['Réparations']);
    expect(wordsOf(composition, 'takeaways')?.[0]).toBe(`À retenir\u00a0: ${entityName}`);
    expect(composition.layout.overflowing).not.toContain('title');
  });
  it('are not computed on a page that has none', async () => {
    const { facts } = await composedAfter(ready(compared(200)), null, definitionOf(kpi('k')));
    expect(facts).toEqual([]);
  });
});

describe('createComposer', () => {
  const titled = (text: string): ComposeInput => {
    const definition = definitionOf(textBlock('a', 'main', 0, text));
    return inputOf({ ...definition, title: { mode: 'locked', text } });
  };
  // Each composition waits for the test to let it go, at the first use of its text.
  function held() {
    const seen = new Set<unknown>();
    const waiting: PromiseWithResolvers<void>[] = [];
    const { measurer } = fakeMeasurer();
    const published: string[] = [];
    const composer = createComposer(
      {
        ...measurer,
        async freeze(input) {
          const words = input.text[0]?.runs[0]?.text;
          if (seen.has(words)) return measurer.freeze(input);
          seen.add(words);
          const gate = Promise.withResolvers<void>();
          waiting.push(gate);
          await gate.promise;
          return measurer.freeze(input);
        },
      },
      ({ document }) => published.push(document.title),
    );
    const next = async () => {
      await expect.poll(() => waiting.length).toBeGreaterThan(0);
      return waiting.shift() as PromiseWithResolvers<void>;
    };
    return { composer, published, next, waiting };
  }

  it('drops the requests passed by a newer one, and publishes in order', async () => {
    const { composer, published, next, waiting } = held();
    for (const title of ['1', '2', '3']) composer.request(titled(title));
    (await next()).resolve();
    await expect.poll(() => published).toEqual(['1']);
    (await next()).resolve();
    expect((await composer.settled()).document.title).toBe('3');
    expect(published).toEqual(['1', '3']);
    expect(waiting).toEqual([]);
  });
  it('waits for the newest request, even one made meanwhile', async () => {
    const { composer, next } = held();
    composer.request(titled('1'));
    const settled = composer.settled();
    const first = await next();
    composer.request(titled('2'));
    first.resolve();
    (await next()).resolve();
    expect((await settled).document.title).toBe('2');
    // Idle: the last one, at once.
    expect((await composer.settled()).document.title).toBe('2');
  });
  it('answers who waited before the first request', async () => {
    const { composer, next } = held();
    const settled = composer.settled();
    composer.request(titled('1'));
    (await next()).resolve();
    expect((await settled).document.title).toBe('1');
  });
  it('goes on after a failure, and gives it only to who waits for it', async () => {
    const { composer, published, next } = held();
    // Of the page itself: a block that fails says so in its frame.
    composer.request({ ...titled('1'), definition: { ...titled('1').definition, pages: [] } });
    await expect(composer.settled()).rejects.toThrow();
    composer.request(titled('2'));
    (await next()).resolve();
    expect((await composer.settled()).document.title).toBe('2');
    expect(published).toEqual(['2']);
  });
});
