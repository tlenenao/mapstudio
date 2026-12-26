import {
  type Block,
  type BlockOf,
  checkPage,
  computedDocumentSchema,
  type DataResult,
  DEFAULT_THEME,
  type Definition,
  FORMATS,
  GRID_TEMPLATE,
  type Indicator,
  neutralRequest,
  newMapBlock,
  SKINS,
  type SlotId,
  SUMMARY_HEADING,
  type SvgNode,
  themeOf,
} from '@mapstudio/core';
import { expect, it, vi } from 'vitest';
import type { BlockData } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { definitionOf, freeBlock, textBlock } from '../editor/testing.ts';
import { type ComposeInput, type Composition, compose } from './compose.ts';
import type { SeenMap } from './maps.ts';
import { fakeMeasurer, ready as readyWith } from './testing.ts';

const result: DataResult = {
  ...{ indicator: 'repairs@1', name: 'Réparations', unit: '', decimals: 0, additivity: 'sum' },
  ...{ direction: 'neutral', period: null, grouping: { kind: 'none' }, compare: 'none', points: [] },
  total: 240,
  source: { label: 'Atelier', updatedAt: '2026-01-15T00:00:00Z', queriedAt: '2026-01-15T09:00:00Z' },
};
const from = (label: string, updatedAt: string | null = null) =>
  readyWith({ ...result, source: { ...result.source, label, updatedAt } });
const place = (slot: SlotId, order = 0) => ({ mode: 'grid', slot, order, span: null }) as const;
const written = (id: string, role: BlockOf<'text'>['role'], words: string): Block => ({
  ...(textBlock(id, role === 'title' ? 'banner' : 'main', 0, words) as BlockOf<'text'>),
  role,
});
const auto = (id: string, role: BlockOf<'text'>['role'], slot: SlotId): Block => ({
  ...{ id, type: 'text', role, mode: 'auto', alt: null, group: null, text: [], placement: place(slot) },
});
const kpi = (id: string, indicator = 'repairs@1'): Block => ({
  ...{ id, type: 'kpi', mode: 'auto', alt: null, group: null, label: null, kind: 'figure', target: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator, groupBy: { kind: 'none' }, compare: 'none' },
  },
  placement: place('hero'),
});
const documentOf = (...pages: Block[][]): Definition => ({
  ...definitionOf(),
  pages: pages.map((blocks, i) => ({ id: `page-${i + 1}`, grid: null, blocks })),
});
const inputOf = (definition: Definition, results: Record<string, BlockData> = {}): ComposeInput => ({
  ...{
    definition,
    theme: DEFAULT_THEME,
    results: new Map(Object.entries(results)),
    timeZone: 'Europe/Berlin',
  },
  metadata: { author: 'Amber', date: '2026-01-15T09:00:00.000Z', revision: 1 },
});
const composed = (input: ComposeInput, previous: Composition | null = null) =>
  compose(input, fakeMeasurer().measurer, previous);
const wordsOf = ({ document }: Composition, page: number, id: string) => {
  const content = document.pages[page]?.blocks.find((block) => block.id === id)?.content;
  return content?.kind === 'text'
    ? content.paragraphs.map(({ lines }) =>
        lines.flatMap(({ runs }) => runs.map(({ text }) => text)).join(''),
      )
    : null;
};
const using = (definition: Definition, ref: string): Definition => ({
  ...definition,
  template: { ...definition.template, ref },
});
const report = (last = 'Délais') =>
  documentOf(
    [written('t1', 'title', 'Accueil'), auto('list', 'summary', 'side')],
    [written('b2', 'body', 'Un texte')],
    [written('t3', 'title', last)],
  );

it('composes every page, with its number, and lists them on the first one', async () => {
  const composition = await composed(inputOf(report()));
  const { pages, title } = computedDocumentSchema.parse(composition.document);
  expect(pages.map((page) => page.title)).toEqual(['Accueil', 'Page 2', 'Délais']);
  expect(title).toBe('Sans titre');
  expect(pages.map(({ blocks }) => blocks.map(({ id }) => id))).toEqual([
    ['t1', 'list', 'folio-1'],
    ['b2', 'folio-2'],
    ['t3', 'folio-3'],
  ]);
  expect(wordsOf(composition, 0, 'list')).toEqual(['1 · Accueil', '2 · Page 2', '3 · Délais']);
  expect(wordsOf(composition, 1, 'folio-2')).toEqual(['Page\u00a02\u00a0sur\u00a03']);
  expect(composition.layouts).toHaveLength(3);
  expect(composition.layout).toBe(composition.layouts[0]);
  // In the margin, under the grid.
  const { rect } = pages[1]?.blocks[1] ?? {};
  const bottom = FORMATS['a4-portrait'].height;
  expect(rect?.y).toBeGreaterThanOrEqual(bottom - composition.layout.grid.margin);
  expect((rect?.y ?? 0) + (rect?.height ?? 0)).toBeLessThanOrEqual(bottom);
});
it('composes again only the pages that changed', async () => {
  const input = inputOf(report());
  const before = await composed(input);
  const definition = report('Coûts');
  definition.pages[1] = input.definition.pages[1] as Definition['pages'][number];
  const after = await composed({ ...input, definition }, before);
  expect(after.document.pages[1]).toBe(before.document.pages[1]);
  expect(after.layouts[1]).toBe(before.layouts[1]);
  expect(wordsOf(after, 0, 'list')).toEqual(['1 · Accueil', '2 · Page 2', '3 · Coûts']);
  // Of the first page too, what did not change.
  expect(after.document.pages[0]?.blocks[0]).toBe(before.document.pages[0]?.blocks[0]);
  const same = await composed({ ...input, definition }, after);
  expect(same.document.pages.map((page, i) => page === after.document.pages[i])).toEqual([true, true, true]);
});
it('gives the same margins and the same size of text to every page: those of the fullest one', async () => {
  const long = 'Un texte bien trop long pour une page aérée. '.repeat(150);
  const alone = await composed(inputOf(documentOf([written('a', 'body', 'Un texte')])));
  expect(alone.layout.density).toBe('airy');
  const pages = documentOf([written('a', 'body', 'Un texte')], [written('b', 'body', long)]);
  const input = inputOf(using(pages, 'grid@2'));
  const both = await composed(input);
  const [first, second] = both.layouts;
  expect(second?.density).not.toBe('airy');
  expect(first?.grid).toEqual(second?.grid);
  // Nothing is composed again for it.
  expect((await composed(input, both)).layouts.map((one, i) => one === both.layouts[i])).toEqual([
    true,
    true,
  ]);
  // The pages made before keep their own.
  for (const ref of ['grid@1', 'overview@1']) {
    const [one, two] = (await composed(inputOf(using(pages, ref)))).layouts;
    expect(one?.density, ref).toBe('airy');
    expect(two?.density, ref).not.toBe('airy');
  }
});
it('writes the heading of the list that its block holds, then the other pages only', async () => {
  const start = report();
  const [first] = start.pages as [Definition['pages'][number]];
  first.blocks = first.blocks.map(
    (block) => (block.id === 'list' ? { ...block, text: SUMMARY_HEADING } : block) as Block,
  );
  const composition = await composed(inputOf(start));
  expect(wordsOf(composition, 0, 'list')).toEqual(['Dans ce document', '2 · Page 2', '3 · Délais']);
  // Alone, there is nothing under it.
  const alone = await composed(inputOf({ ...start, pages: [first] }));
  expect(wordsOf(alone, 0, 'list')).toEqual(['']);
});
it('moves the number of a page away from the edge on the new grid only', async () => {
  const folioIn = async (ref: string) => {
    const { document, layout } = await composed(inputOf(using(report(), ref)));
    const { rect } = document.pages[1]?.blocks.find(({ id }) => id === 'folio-2') ?? {};
    const under = FORMATS['a4-portrait'].height - (rect?.y ?? 0);
    return under - (layout.grid.margin + (rect?.height ?? 0)) / 2;
  };
  for (const ref of ['grid@1', 'overview@1']) expect(await folioIn(ref), ref).toBeCloseTo(0);
  for (const ref of ['grid@2', 'dossier@1']) expect(await folioIn(ref), ref).toBeGreaterThan(1);
});
it('composes a page again with its data, its entity or its theme', async () => {
  const input = inputOf(documentOf([kpi('a')], [kpi('b')]), { a: from('A'), b: from('B') });
  const before = await composed(input);
  const isKept = async (changes: Partial<ComposeInput>) => {
    const { layouts } = await composed({ ...input, ...changes }, before);
    return layouts.map((layout, i) => layout === before.layouts[i]);
  };
  expect(await isKept({})).toEqual([true, true]);
  // As `ranked` does: new objects, the same values.
  expect(
    await isKept({
      results: new Map([
        ['a', from('A')],
        ['b', from('B')],
      ]),
    }),
  ).toEqual([true, true]);
  expect(
    await isKept({
      results: new Map([
        ['a', from('A')],
        ['b', from('C')],
      ]),
    }),
  ).toEqual([true, false]);
  expect(await isKept({ theme: { ...DEFAULT_THEME, space: DEFAULT_THEME.space + 1 } })).toEqual([
    false,
    false,
  ]);
  const { definition } = input;
  const parameters = { ...definition.parameters, period: { kind: 'year', year: 2020 } as const };
  expect(await isKept({ definition: { ...definition, parameters } })).toEqual([false, false]);
});
it('follows a page that changes its place, and says so in its number', async () => {
  const input = inputOf(report());
  const before = await composed(input);
  const [one, two, three] = input.definition.pages as [Definition['pages'][number], ...Definition['pages']];
  const moved = { ...input.definition, pages: [one, three, two] as Definition['pages'] };
  const after = await composed({ ...input, definition: moved }, before);
  expect(after.layouts.slice(1)).toEqual([before.layouts[2], before.layouts[1]]);
  expect(after.layouts[2]).toBe(before.layouts[1]);
  expect(wordsOf(after, 0, 'list')).toEqual(['1 · Accueil', '2 · Délais', '3 · Page 3']);
  expect(wordsOf(after, 2, 'folio-3')).toEqual(['Page\u00a03\u00a0sur\u00a03']);
});
it('keeps the blocks of a page when another one is added, then removed', async () => {
  const [page] = documentOf([written('t1', 'title', 'Accueil')]).pages as Definition['pages'];
  const alone = inputOf({ ...definitionOf(), pages: [page as Definition['pages'][number]] });
  const first = await composed(alone);
  expect(first.document.pages[0]?.blocks.map(({ id }) => id)).toEqual(['t1']);
  const two = await composed(inputOf(documentOf([written('t1', 'title', 'Accueil')], [])), first);
  expect(two.document.pages[0]?.blocks[0]).toBe(first.document.pages[0]?.blocks[0]);
  const back = await composed(alone, two);
  expect(back.document.pages[0]?.blocks).toEqual(first.document.pages[0]?.blocks);
  expect(back.document.pages[0]?.blocks[0]).toBe(first.document.pages[0]?.blocks[0]);
});
it('names a page by its subtitle without a title', async () => {
  const { document } = await composed(
    inputOf(documentOf([written('s', 'subtitle', 'Un\nsous-titre'), written('t', 'title', ' ')], [])),
  );
  expect(document.pages.map(({ title }) => title)).toEqual(['Un sous-titre', 'Page 2']);
});
it('says on which page a problem is, and nothing of it for a page alone', async () => {
  const several = await composed(inputOf(documentOf([], [kpi('k')])));
  expect(several.problems).toContainEqual({ block: 'k', kind: 'loading', detail: '', page: 2 });
  const alone = await composed(inputOf(definitionOf(kpi('k'))));
  expect(alone.problems).toContainEqual({ block: 'k', kind: 'loading', detail: '' });
});
const missingIn = ({ problems }: Composition) => problems.filter(({ kind }) => kind === 'missing-source');
it('cites on one page the sources of those that do not say theirs', async () => {
  const results = {
    a: from('Atelier A', '2026-01-15T00:00:00Z'),
    b: from('Atelier B', '2026-03-01T00:00:00Z'),
  };
  const input = inputOf(documentOf([kpi('a')], [kpi('b')], [auto('src', 'sources', 'footer')]), results);
  const composition = await composed(input);
  const cited = wordsOf(composition, 2, 'src')?.join(' ');
  expect(cited).toContain('Atelier A');
  expect(cited).toContain('Atelier B');
  expect(missingIn(composition)).toEqual([]);
  expect(composition.document.metadata).toMatchObject({
    sources: ['Atelier A', 'Atelier B'],
    dataDate: '2026-01-15T00:00:00.000Z',
  });
  // A page that has its own says its own.
  const own = documentOf([kpi('a'), auto('one', 'sources', 'footer')], [kpi('b')]);
  own.pages.push({ id: 'page-3', grid: null, blocks: [written('typed', 'sources', 'Source : rien')] });
  expect(missingIn(await composed(inputOf(own, results)))).toEqual([]);
  const typed = documentOf([kpi('a')], [written('typed', 'sources', 'Source : Atelier B')]);
  expect(missingIn(await composed(inputOf(typed, results)))).toEqual([
    { block: 'a', kind: 'missing-source', detail: 'Atelier A', page: 1 },
  ]);
});
it('defines once the indicators of all the pages', async () => {
  const version = (id: string, name: string): [string, VersionState] => [
    `${id}@1`,
    {
      status: 'ready',
      retired: false,
      isRaised: false,
      indicator: { id, name, definition: `Ce que compte ${id}.` } as Indicator,
    },
  ];
  const input = inputOf(
    documentOf([kpi('a')], [kpi('b', 'delay@1'), kpi('c')], [auto('notes', 'method', 'main')]),
    { a: from('A'), b: from('A'), c: from('A') },
  );
  const versions = new Map([version('repairs', 'Réparations'), version('delay', 'Délai')]);
  const about = { versions, subjects: [], licences: [], defaultLicence: null };
  expect(wordsOf(await composed({ ...input, about }), 2, 'notes')).toEqual([
    'Réparations\u00a0: Ce que compte repairs.',
    'Délai\u00a0: Ce que compte delay.',
  ]);
});
it('the number of a page leaves its name to a block of the author, on any page', async () => {
  const definition = documentOf(
    [written('folio-2', 'body', 'Un')],
    [written('folio-2-', 'body', 'Deux')],
    [written('folio-3', 'body', 'Trois')],
  );
  const { document } = await composed(inputOf(definition));
  computedDocumentSchema.parse(document);
  expect(document.pages.map(({ blocks }) => blocks.map(({ id }) => id))).toEqual([
    ['folio-2', 'folio-1'],
    ['folio-2-', 'folio-2--'],
    ['folio-3', 'folio-3-'],
  ]);
});
it('writes the list of a page alone', async () => {
  const definition = definitionOf(written('t', 'title', 'Accueil'), auto('list', 'summary', 'side'));
  const composition = await composed(inputOf(definition));
  expect(wordsOf(composition, 0, 'list')).toEqual(['1 · Accueil']);
  expect(composition.document.pages[0]?.blocks.map(({ id }) => id)).toEqual(['t', 'list']);
});
it('tells a free block over the number of the page, as over any other text', async () => {
  const check = async (y: number) => {
    const definition = documentOf([], [freeBlock('box', 160, y)]);
    const { document, layouts } = await composed(inputOf(definition));
    return checkPage({
      ...{ definition, document, page: 1, layout: layouts[1] as Composition['layout'] },
      ...{ template: GRID_TEMPLATE, results: new Map(), images: new Map() },
    });
  };
  expect(await check(100)).toEqual([]);
  expect(await check(277)).toContainEqual(
    expect.objectContaining({ rule: 'overlap', block: 'box', others: ['folio-2'] }),
  );
});
it('shows an image that arrives on the second page, and puts its file in the document', async () => {
  const drawing: SvgNode = {
    ...{ tag: 'svg', attributes: { viewBox: '0 0 2 1' } },
    children: [{ tag: 'path', attributes: { d: 'M0 0H2V1H0Z' }, children: [] }],
  };
  const image = {
    ...{ ...freeBlock('logo', 10, 10), mode: 'locked', type: 'image', asset: 'x', alt: 'Logo' },
    ...{ tone: 'original', crop: { x: 0, y: 0, width: 1, height: 1 } },
  } as Block;
  const again = vi.fn();
  const input: ComposeInput = {
    ...inputOf(documentOf([written('t1', 'title', 'Accueil')], [image])),
    objects: { key: {}, tries: 0, read: async () => drawing, again },
  };
  const before = await composed(input);
  expect(before.problems).toContainEqual(expect.objectContaining({ block: 'logo', page: 2 }));
  await vi.waitFor(() => expect(again).toHaveBeenCalled());
  const after = await composed(input, before);
  expect(after.problems).toEqual([]);
  expect(JSON.stringify(after.document.pages[1]?.blocks[0])).not.toBe(
    JSON.stringify(before.document.pages[1]?.blocks[0]),
  );
  computedDocumentSchema.parse(after.document);
  // It is there: nothing is composed again.
  const last = await composed(input, after);
  expect(last.layouts.map((layout, i) => layout === after.layouts[i])).toEqual([true, true]);
});
it('gives to each page what its own maps say, and only composes that page again', async () => {
  const map = (id: string): Block => newMapBlock(id, place('main'), 'a'.repeat(32));
  const seen = (credit: string): SeenMap => ({
    ...{ layers: [], background: [], attributions: [credit], written: '' },
    print: { rotation: 0, basemap: { raster: false, grey: false }, layers: [] },
    home: { x: 1, y: 1, wkid: 3857, width: 100, height: 100, scale: 1000 },
  });
  const input: ComposeInput = {
    ...inputOf(
      documentOf([map('a'), auto('one', 'sources', 'footer')], [map('b'), auto('two', 'sources', 'footer')]),
    ),
    maps: new Map([
      ['a', seen('Fond A')],
      ['b', seen('Fond B')],
    ]),
  };
  const before = await composed(input);
  const maps = new Map([
    ['a', seen('Fond A')],
    ['b', seen('Fond C')],
  ]);
  const after = await composed({ ...input, maps }, before);
  expect(after.layouts.map((layout, i) => layout === before.layouts[i])).toEqual([true, false]);
  expect(wordsOf(after, 0, 'one')?.join()).toContain('Fond A');
  expect(wordsOf(after, 0, 'one')?.join()).not.toContain('Fond C');
  expect(wordsOf(after, 1, 'two')?.join()).toContain('Fond C');
  // For their print: those of each page.
  for (const found of [after.wheres, after.decors, after.extents])
    expect([...(found?.keys() ?? [])]).toEqual(['a', 'b']);
  expect(after.maps).toBe(maps);
});

it('writes the key figures of one row on one line, even one that is smaller to fit', async () => {
  const figures = ['a', 'b', 'c'].map(
    (id, order) => ({ ...kpi(id), placement: place('hero', order) }) as Block,
  );
  const theme = themeOf('editorial@1', SKINS) ?? DEFAULT_THEME;
  const of = (total: number, unit = '') => readyWith({ ...result, total, unit });
  const { measurer } = fakeMeasurer();
  // Wider when it is larger, as real letters.
  const real = {
    ...measurer,
    measureText: (text: string, font: { size: number }) => 0.2 * text.length * font.size,
  };
  const baselines = async (ref: string) => {
    const definition = using(documentOf(figures), ref);
    const input = { ...inputOf(definition, { a: of(50), b: of(21.1, 'minutes'), c: of(72) }), theme };
    const { document } = await compose(input, real, null);
    return (document.pages[0]?.blocks ?? []).flatMap(({ rect, content }) => {
      if (content.kind !== 'drawing') return [];
      const found: { y: number; size: number }[] = [];
      const walk = ({ attributes, children }: SvgNode, down: number) => {
        const own = down + Number(/translate\(\S+ (\S+)\)/.exec(attributes.transform ?? '')?.[1] ?? 0);
        if (attributes['font-weight'] === theme.titleWeight && attributes['font-size'])
          found.push({ y: own + Number(attributes.y), size: Number(attributes['font-size']) });
        for (const child of children) if (typeof child !== 'string') walk(child, own);
        // What is moved is still in its frame.
        if (attributes.y !== undefined)
          expect(own + Number(attributes.y)).toBeLessThanOrEqual(rect.y + rect.height);
      };
      walk(content.drawing, rect.y);
      return found.slice(0, 1);
    });
  };
  for (const ref of ['dossier@1', 'overview@1', 'grid@2']) {
    const [one, two, three] = await baselines(ref);
    if (ref !== 'grid@2') expect(two?.size, ref).toBeLessThan(one?.size as number);
    expect(two?.y, ref).toBeCloseTo(one?.y as number, 3);
    expect(three?.y, ref).toBeCloseTo(one?.y as number, 3);
  }
  // Nothing moves on the first grid, whatever its theme.
  const [first, smaller] = await baselines('grid@1');
  expect(smaller?.y).toBeLessThan((first?.y as number) - 1);
});
it('leaves the message of a frame too small for its figure where it is', async () => {
  const figures = ['a', 'b'].map((id, order) => ({ ...kpi(id), placement: place('side', order) }) as Block);
  const { measurer } = fakeMeasurer();
  // No frame has room for a figure of 72.
  const real = {
    ...measurer,
    measureText: (text: string, font: { size: number }) =>
      (text.startsWith('72') ? 99 : 0.2) * text.length * font.size,
  };
  const messageBeside = async (total: number) => {
    const of = (own: number) => readyWith({ ...result, total: own, unit: '' });
    const theme = themeOf('sober@1', SKINS) ?? DEFAULT_THEME;
    const input = { ...inputOf(using(documentOf(figures), 'figure@1'), { a: of(total), b: of(72) }), theme };
    const { document } = await compose(input, real, null);
    return JSON.stringify(document.pages[0]?.blocks.find(({ id }) => id === 'b')?.content);
  };
  const beside = await messageBeside(50);
  expect(beside).toContain('trop petit');
  expect(beside).toBe(await messageBeside(72));
});

it('begins the list of the pages on the same line as what to remember, beside it', async () => {
  const take = { ...written('take', 'takeaways', 'Un fait'), placement: place('side') } as Block;
  const list = { ...auto('list', 'summary', 'side'), placement: place('side', 1) } as Block;
  const start = documentOf([take, list], [written('b', 'body', 'Un texte')]);
  const definition = using(start, 'dossier@1');
  const blocks = (await composed(inputOf(definition))).document.pages[0]?.blocks ?? [];
  const [one, two] = ['take', 'list'].map((id) => blocks.find((block) => block.id === id)?.rect);
  expect(two?.x).not.toBe(one?.x);
  expect(two?.y).toBe(one?.y);
});
