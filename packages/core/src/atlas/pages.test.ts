import { expect, test } from 'vitest';
import { GRID_TEMPLATE, layoutPage } from '../layout/index.ts';
import { followed } from '../map/follow.ts';
import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  type ComputedDocument,
  computedDocumentSchema,
  convert,
  DEFAULT_THEME,
  type Definition,
  FORMATS,
  type FormatId,
  formatIdSchema,
  neutralOptions,
  neutralRequest,
  newDefinition,
  parseDefinition,
} from '../schema/index.ts';
import { newMapBlock } from '../style/index.ts';
import {
  capacityOf,
  entityDefinition,
  framedMaps,
  numbered,
  type ServiceWords,
  serviceDefinition,
} from './pages.ts';
import type { AtlasPage } from './plan.ts';

const freeze = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) Object.values(value).forEach(freeze);
  return Object.freeze(value);
};
const title: Block = {
  ...{ id: 'title', mode: 'auto', alt: null, group: null, type: 'text', role: 'title', text: [] },
  placement: { mode: 'grid', slot: 'banner', order: 0, span: null },
};
function baseOf(changes: Partial<Definition> = {}, format: FormatId = 'a4-portrait'): Definition {
  const start = newDefinition('page-1', format);
  return freeze({
    ...start,
    title: { mode: 'locked', text: 'Les réparations' },
    parameters: { ...start.parameters, theme: 'workshop@3', entity: { level: 'zone', code: 'Z' } },
    mentions: { licence: null, note: 'Provisoire' },
    export: { formats: ['pdf'], profile: 'printer', bleed: 5 },
    pages: [{ id: 'page-1', grid: null, blocks: [title] }],
    ...changes,
  });
}
const WORKSHOP = { code: '02', name: 'Atelier 2' };
const WORDS: ServiceWords = {
  title: 'Les réparations par atelier',
  date: '2026-01-15',
  ranking: { name: 'Délai moyen', unit: 'j', source: 'Registre', date: '2025-12-31' },
};
const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ name: `Atelier ${i + 1}`, page: i + 3 }));

test('the entity changes, and the locked title says it', () => {
  const base = baseOf();
  const made = parseDefinition(entityDefinition(base, 'workshop', WORKSHOP));
  expect(made).toEqual({
    ...base,
    title: { mode: 'locked', text: 'Les réparations — Atelier 2' },
    parameters: { ...base.parameters, entity: { level: 'workshop', code: '02' } },
  });
});

test('a name made only of control characters gives way to the code', () => {
  const made = entityDefinition(baseOf(), 'workshop', { code: '02', name: '\u0000\u0001' });
  expect(made.title.text).toBe('Les réparations — 02');
});

test('an automatic title stays: it already says the entity', () => {
  const base = baseOf({ title: { mode: 'auto', text: 'Réparations' } });
  expect(entityDefinition(base, 'workshop', WORKSHOP).title).toEqual(base.title);
});

test.each([
  ['a long title', 'é'.repeat(200), 'Atelier 2'],
  ['a long name', 'Les réparations', 'Atelier '.repeat(60)],
  ['half a character at the cut', '🔧'.repeat(100), 'Atelier'],
])('%s is cut, and both are there', (_, text, name) => {
  const base = baseOf({ title: { mode: 'locked', text } });
  const made = parseDefinition(entityDefinition(base, 'workshop', { code: '02', name })).title.text;
  expect(made.length).toBeLessThanOrEqual(200);
  const [start, end] = made.split(' — ');
  expect(start).not.toBe('');
  expect(text.startsWith(start as string)).toBe(true);
  expect(end).not.toBe('');
  expect(name.startsWith(end as string)).toBe(true);
  if (name.length < 20) expect(end).toBe(name);
});

const chart = (highlight: string | null, key: string): Block => ({
  ...{ id: 'chart', mode: 'auto', alt: null, group: null, type: 'chart', kind: 'ranking', title: null },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  data: {
    from: 'catalogue',
    request: {
      ...neutralRequest(),
      indicator: 'delay@1',
      groupBy: { kind: 'dimension', dimension: 'workshop', limit: 10 },
      compare: 'none',
    },
  },
  options: {
    ...neutralOptions(),
    highlight,
    annotations: [
      { kind: 'callout', key, label: 'Ici' },
      { kind: 'event', key, label: 'Ouverture' },
    ],
  },
});
test('a chart highlights and notes the new entity, not that of the base', () => {
  const moved = (block: Block, changes: Partial<Definition> = {}) => {
    const base = baseOf({ pages: [{ id: 'page-1', grid: null, blocks: [block] }], ...changes });
    return parseDefinition(entityDefinition(base, 'workshop', WORKSHOP)).pages[0]?.blocks[0];
  };
  const made = moved(chart('Z', 'Z'));
  if (made?.type !== 'chart') throw new Error('a chart');
  expect(made.options.highlight).toBe('02');
  // An event is a period.
  expect(made.options.annotations).toEqual([
    { kind: 'callout', key: '02', label: 'Ici' },
    { kind: 'event', key: 'Z', label: 'Ouverture' },
  ]);
  expect(moved(chart('other', 'other'))).toEqual(chart('other', 'other'));
  expect(moved(chart(null, 'Z'))).toMatchObject({ options: { highlight: null } });
  const { parameters } = baseOf();
  expect(moved(chart(null, 'Z'), { parameters: { ...parameters, entity: null } })).toEqual(chart(null, 'Z'));
});

type Runs = { text: string; bold?: boolean; position?: 'super' }[];
const written = (mode: 'auto' | 'locked', role: 'title' | 'body', ...paragraphs: Runs[]): Block => ({
  ...{ id: 'head', mode, alt: null, group: null, type: 'text', role },
  placement: { mode: 'grid', slot: 'banner', order: 0, span: null },
  text: paragraphs.map((runs) => ({ kind: 'body', align: 'left', runs })),
});
const printed = (block: Block, name = 'Atelier 2') => {
  const base = baseOf({ pages: [{ id: 'page-1', grid: null, blocks: [block] }] });
  const made = parseDefinition(entityDefinition(base, 'workshop', { code: '02', name })).pages[0]?.blocks[0];
  return made?.type === 'text' ? made.text.map(({ runs }) => runs) : [];
};
test('the printed title names the entity when its author wrote it', () => {
  expect(
    printed(written('locked', 'title', [{ text: 'Prix au m' }, { text: '2', position: 'super' }])),
  ).toEqual([[{ text: 'Prix au m' }, { text: '2', position: 'super' }, { text: ' — Atelier 2' }]]);
  expect(printed(written('locked', 'title', [{ text: 'Prix', bold: true }], []))).toEqual([
    [
      { text: 'Prix', bold: true },
      { text: ' — Atelier 2', bold: true },
    ],
    [],
  ]);
  for (const empty of [written('locked', 'title'), written('locked', 'title', [])])
    expect(printed(empty)).toEqual([[{ text: 'Atelier 2' }]]);
  for (const other of [written('auto', 'title', [{ text: 'a' }]), written('locked', 'body', [{ text: 'a' }])])
    expect(printed(other)).toEqual([[{ text: 'a' }]]);
});
test('a printed title stays within the schema', () => {
  const full = Array.from({ length: 200 }, () => ({ text: 'a'.repeat(5000) }));
  const runs = printed(written('locked', 'title', full))[0] ?? [];
  expect(runs).toHaveLength(200);
  expect(runs.at(-1)?.text.endsWith('a — Atelier 2')).toBe(true);
  expect(runs.at(-1)?.text).toHaveLength(5000);
  expect(printed(written('locked', 'title', [{ text: 'a' }]), 'b'.repeat(9000))[0]).toHaveLength(2);
});
test('an entity without a readable name is named by its code', () => {
  for (const name of ['', ' ']) {
    const made = entityDefinition(baseOf(), 'workshop', { code: '02', name });
    expect(parseDefinition(made).title.text).toBe('Les réparations — 02');
  }
  const made = entityDefinition(baseOf(), 'workshop', { code: '02', name: 'Atelier\u0000B\ud800' });
  expect(parseDefinition(made).title.text).toMatch(/^Les réparations — Atelier B/);
});

test('each map is framed on the entity, and the other blocks stay', () => {
  const map = (id: string): Block => ({
    ...newMapBlock(id, { mode: 'grid', slot: 'main', order: 0, span: null }, 'a'.repeat(32)),
    extent: { x: 1, y: 2, wkid: 3857, scale: 25_000 },
  });
  const base = baseOf({ pages: [{ id: 'page-1', grid: null, blocks: [title, map('a'), map('b')] }] });
  const made = parseDefinition(entityDefinition(base, 'workshop', WORKSHOP));
  expect(made.pages[0]?.blocks).toEqual([
    title,
    { ...map('a'), extent: 'auto' },
    { ...map('b'), extent: 'auto' },
  ]);
});
test('a map that shows where another one is keeps the place that its author chose', () => {
  const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
  const extent = { x: 1, y: 2, wkid: 3857, scale: 25_000 };
  const map = (id: string, link: BlockOf<'map'>['link'] = null) => ({
    ...newMapBlock(id, placement, 'a'.repeat(32)),
    ...{ extent, link },
  });
  const blocks: Block[] = [
    ...[map('where'), map('detail', { block: 'where', as: 'inset' })],
    ...[map('twin', { block: 'where', as: 'same' }), map('other', { block: 'hand', as: 'same' })],
    ...[map('hand'), { ...map('free'), extent: 'auto' as const }],
  ];
  const base = baseOf({ pages: [{ id: 'page-1', grid: null, blocks }] });
  const made = parseDefinition(entityDefinition(base, 'workshop', WORKSHOP));
  const moved = made.pages[0]?.blocks ?? [];
  const extents = moved.map((block) => block.type === 'map' && followed(block, moved).extent);
  expect(extents).toEqual([extent, 'auto', extent, 'auto', 'auto', 'auto']);
  // What the author is told before: the ones that move, and those among them that were placed by hand.
  const told = framedMaps(blocks);
  expect(told.framed.map(({ id }) => id)).toEqual(['detail', 'other', 'hand', 'free']);
  expect(told.replaced.map(({ id }) => id)).toEqual(['detail', 'other', 'hand']);
  expect(told.kept.map(({ id }) => id)).toEqual(['where', 'twin']);
});

type Service = Exclude<AtlasPage, { kind: 'entity' }>;
const SERVICES: Service[] = [
  { kind: 'cover', volume: 1, volumes: 1 },
  { kind: 'cover', volume: 1, volumes: 2 },
  { kind: 'summary', rows: lines(40) },
  { kind: 'index', rows: lines(3) },
  { kind: 'synthesis', rows: [{ rank: 1, name: 'Atelier 2', value: 4.25 }], decimals: 1 },
];
test.each(SERVICES)('a page of service has the look of the base: $kind', (page) => {
  const base = baseOf();
  const made = parseDefinition(serviceDefinition(base, page, WORDS));
  expect(made.parameters).toMatchObject({ theme: 'workshop@3', format: 'a4-portrait', entity: null });
  expect(made.export).toEqual(base.export);
  expect(made.mentions).toEqual(base.mentions);
  expect(made.title.mode).toBe('locked');
  expect(made.title.text.startsWith(WORDS.title)).toBe(true);
});

const wordsOf = ({ pages }: Definition) =>
  pages[0]?.blocks.flatMap((block) =>
    block.type === 'text' ? [block.text.flatMap(({ runs }) => runs.map(({ text }) => text)).join('')] : [],
  );
const typesOf = ({ pages }: Definition) => pages[0]?.blocks.map(({ type }) => type);

test('the cover gives the title, and the volume when there are several', () => {
  const cover = (volumes: number) =>
    serviceDefinition(baseOf(), { kind: 'cover', volume: 2, volumes }, WORDS);
  expect(wordsOf(cover(1))).toEqual([WORDS.title]);
  expect(wordsOf(cover(3))).toEqual([WORDS.title, 'Volume\u00a02\u00a0sur\u00a03']);
  expect(cover(3).tables).toEqual([]);
});

test('the summary and the index are a title and a table of names and pages', () => {
  for (const [kind, name] of [
    ['summary', 'Sommaire'],
    ['index', 'Index'],
  ] as const) {
    const made = serviceDefinition(baseOf(), { kind, rows: lines(2) }, WORDS);
    expect(wordsOf(made)).toEqual([name]);
    expect(typesOf(made)).toEqual(['text', 'table']);
    expect(made.tables).toMatchObject([
      {
        columns: [
          { name: 'Entité', kind: 'text' },
          { name: 'Page', kind: 'number' },
        ],
        rows: [
          ['Atelier 1', 3],
          ['Atelier 2', 4],
        ],
        source: WORDS.title,
        date: WORDS.date,
      },
    ]);
  }
});

test('the synthesis: a missing value is said, never 0', () => {
  const rows: Extract<AtlasPage, { kind: 'synthesis' }>['rows'] = [
    { rank: 1, name: 'Atelier 2', value: 4.25 },
    { rank: 2, name: 'Atelier 1', value: 0 },
    { rank: null, name: 'Atelier 3', value: null },
  ];
  const made = serviceDefinition(baseOf(), { kind: 'synthesis', rows, decimals: 1 }, WORDS);
  expect(wordsOf(made)).toEqual(['Synthèse', 'Source : Registre (données du 31 décembre 2025)']);
  expect(made.pages[0]?.blocks[1]).toMatchObject({ type: 'table', title: 'Délai moyen' });
  expect(made.tables[0]?.columns.map(({ name }) => name)).toEqual(['Rang', 'Entité', 'Valeur']);
  expect(made.tables[0]?.rows).toEqual([
    [1, 'Atelier 2', '4,3\u00a0j'],
    [2, 'Atelier 1', '0,0\u00a0j'],
    [null, 'Atelier 3', 'n.\u00a0d.'],
  ]);
  expect(made.tables[0]).toMatchObject({ source: 'Registre', date: '2025-12-31' });
});

test('a synthesis without its indicator is refused', () => {
  const words = { ...WORDS, ranking: null };
  expect(() => serviceDefinition(baseOf(), { kind: 'synthesis', rows: [], decimals: 1 }, words)).toThrow(
    TypeError,
  );
});

test('words of any length, empty ones too, are accepted', () => {
  for (const words of ['', ' ', 'y'.repeat(900), 'a\u0000b']) {
    const ranking = { name: words, unit: 'j', source: words, date: '2025-12-31' };
    for (const page of SERVICES) {
      const made = serviceDefinition(baseOf(), page, { title: words, date: '2026-01-15', ranking });
      expect(parseDefinition(made)).toEqual(made);
    }
  }
});

test('a table says in words what it is', () => {
  const altOf = (page: Service) =>
    serviceDefinition(baseOf(), page, WORDS).pages[0]?.blocks.find(({ type }) => type === 'table')?.alt;
  expect(altOf({ kind: 'summary', rows: lines(2) })).toBe('Sommaire : Atelier 1, page 3 ; Atelier 2, page 4');
  // A screen reader hears whole lines, and where the others are.
  const rows = lines(40).map(({ page }) => ({ name: 'é'.repeat(60), page }));
  const long = altOf({ kind: 'index', rows }) ?? '';
  expect(long).toMatch(/^Index : é{60}, page 3 ; .*, page \d+ ; et \d+ autres, dans les signets$/);
  expect(long.length).toBeLessThanOrEqual(1000);
  const [, left] = / et (\d+) autres/.exec(long) ?? [];
  expect(long.split(' ; ').length - 1 + Number(left)).toBe(40);
  expect(altOf({ kind: 'synthesis', rows: [{ rank: 1, name: 'a', value: 1 }], decimals: 1 })).toBe(
    'Synthèse, Délai moyen : tableau de 1 ligne',
  );
});

test('long names and titles are accepted', () => {
  const name = 'x'.repeat(600);
  const words = { ...WORDS, title: 'y'.repeat(200) };
  const made = serviceDefinition(baseOf(), { kind: 'summary', rows: [{ name, page: 2 }] }, words);
  expect(parseDefinition(made).tables[0]?.rows[0]?.[0]).toHaveLength(500);
});

test('lines on one page', () => {
  expect(capacityOf('a4-portrait')).toEqual({ summary: 40, index: 40, synthesis: 40 });
  expect(capacityOf('a4-landscape')).toEqual({ summary: 24, index: 24, synthesis: 24 });
});

// Wide letters, and rows of one line and a half: what a table takes without cutting its rows.
function heightOf(block: Block, width: number, body: number, definition: Definition): number {
  const em = convert(body, 'pt', 'mm');
  if (block.type === 'text') {
    const size = (block.role === 'sources' ? 0.8 : 2.6) * em;
    const letters = block.text.flatMap(({ runs }) => runs).reduce((sum, { text }) => sum + text.length, 0);
    return Math.ceil((letters * 0.55 * size) / width) * 1.35 * size;
  }
  const rows = definition.tables[0]?.rows.length ?? 0;
  return (block.type === 'table' && block.title ? 2 * em : 0) + 2 * em + rows * 1.5 * em;
}
test.each(formatIdSchema.options)('a full page holds its lines: %s', (format) => {
  const capacity = capacityOf(format);
  const rows = lines(capacity.synthesis).map(({ name, page }) => ({ rank: page, name, value: page }));
  const pages: Service[] = [
    { kind: 'summary', rows: lines(capacity.summary) },
    { kind: 'index', rows: lines(capacity.index) },
    { kind: 'synthesis', rows, decimals: 1 },
  ];
  for (const page of pages) {
    const made = serviceDefinition(baseOf({}, format), page, WORDS);
    const { template, pages: made1 } = made;
    const layout = layoutPage(
      made1[0] as Definition['pages'][number],
      GRID_TEMPLATE,
      format,
      template.density,
      (block, width, grid) => heightOf(block, width, grid.body, made),
    );
    expect(layout).toMatchObject({ overflowing: [], unplaced: [] });
    const { title: head, table, sources } = layout.rects;
    if (!head || !table) throw new Error('a title and a table');
    expect(head.y + head.height).toBeLessThanOrEqual(table.y);
    const bottom = sources ? sources.y : FORMATS[format].height;
    expect(table.y + table.height).toBeLessThan(bottom);
    // Never without them when there are figures.
    expect(sources !== undefined).toBe(page.kind === 'synthesis');
    if (sources) expect(sources.y + sources.height).toBeLessThan(FORMATS[format].height);
  }
});

const LONG = 'b'.repeat(64);
const mapOf = (id: string, pdf: string, svg: string): ComputedBlock => ({
  ...{ id, rect: { x: 0, y: 0, width: 10, height: 10 }, rotation: 0, alt: 'Carte' },
  content: { kind: 'map', files: { pdf, svg }, background: '#ffffff' },
});
const shapeOf = (id: string): ComputedBlock => ({
  ...{ id, rect: { x: 0, y: 0, width: 10, height: 10 }, rotation: 0, alt: null },
  content: { kind: 'shape', shape: 'line', fill: '#000000' },
});
const imageOf = (id: string, file: string): ComputedBlock => ({
  ...{ id, rect: { x: 0, y: 0, width: 10, height: 10 }, rotation: 0, alt: 'Emblème' },
  content: { kind: 'image', file },
});
const file = (id: string, type: ComputedDocument['files'][number]['type']) => ({ id, type, base64: 'AAAA' });
// Identifiers too long for a prefix, and short ones that look like their ranks.
const DOCUMENT: ComputedDocument = freeze({
  ...{ version: 2, title: 'Atlas', language: 'fr', bleed: 3, theme: DEFAULT_THEME },
  pages: [
    {
      title: 'Page 1',
      format: 'a4-portrait',
      blocks: [
        shapeOf(LONG),
        shapeOf('1'),
        shapeOf('2'),
        mapOf('map-1', 'pdf-1', `${LONG.slice(1)}p`),
        mapOf(`${LONG.slice(1)}c`, LONG, 'svg-2'),
      ],
    },
  ],
  files: [
    file('pdf-1', 'application/pdf'),
    file(`${LONG.slice(1)}p`, 'image/svg+xml'),
    file(LONG, 'application/pdf'),
    file('svg-2', 'image/svg+xml'),
  ],
  metadata: { author: '', date: '2026-01-15T00:00:00Z', revision: 1, sources: [], dataDate: null },
});

test('ten numbered pages share no identifier, and each map keeps its files', () => {
  const made = Array.from({ length: 10 }, (_, i) =>
    computedDocumentSchema.parse(numbered(DOCUMENT, i + 291)),
  );
  const blocks = made.flatMap(({ pages }) => pages.flatMap((page) => page.blocks.map(({ id }) => id)));
  const files = made.flatMap((document) => document.files.map(({ id }) => id));
  expect(new Set(blocks).size).toBe(50);
  expect(new Set(files).size).toBe(40);
  for (const { pages, files } of made) {
    const maps = pages.flatMap((page) =>
      page.blocks.flatMap(({ content }) => (content.kind === 'map' ? [content] : [])),
    );
    // The order of the files does not change.
    expect(maps.map((map) => map.files)).toEqual([
      { pdf: files[0]?.id, svg: files[1]?.id },
      { pdf: files[2]?.id, svg: files[3]?.id },
    ]);
  }
});

test('a prefix for a short identifier, a rank for a long one', () => {
  const ids = numbered(DOCUMENT, 7).pages[0]?.blocks.map(({ id }) => id) ?? [];
  expect(ids.slice(1, 4)).toEqual(['p7-1', 'p7-2', 'p7-map-1']);
  expect(ids[0]).toMatch(/^p7-\d+$/);
});

test('a map without files stays without', () => {
  const { content } = mapOf('map', 'a', 'b');
  const empty = { ...content, files: { pdf: null, svg: null } } as ComputedBlock['content'];
  const document: ComputedDocument = {
    ...DOCUMENT,
    pages: [
      { title: 'Page 1', format: 'a4-portrait', blocks: [{ ...mapOf('map', 'a', 'b'), content: empty }] },
    ],
    files: [],
  };
  expect(numbered(document, 1).pages[0]?.blocks[0]).toMatchObject({ id: 'p1-map', content: empty });
});

test('an image keeps its file, which two blocks may share, beside a map', () => {
  const drawing: ComputedBlock = {
    ...{ id: 'drawing', rect: { x: 0, y: 0, width: 10, height: 10 }, rotation: 0, alt: 'Emblème' },
    content: {
      ...{ kind: 'drawing', caption: [], drawingRect: { x: 0, y: 0, width: 10, height: 10 } },
      drawing: { tag: 'svg', attributes: { viewBox: '0 0 1 1' }, children: [] },
    },
  };
  const blocks = [
    ...[imageOf('png', 'image-1'), imageOf('again', 'image-1'), imageOf('jpeg', LONG)],
    ...[drawing, mapOf('map', 'pdf-1', 'svg-1')],
  ];
  const document: ComputedDocument = {
    ...DOCUMENT,
    pages: [{ title: 'Page 1', format: 'a4-portrait', blocks }],
    files: [
      ...[file('image-1', 'image/png'), file(LONG, 'image/jpeg')],
      ...[file('pdf-1', 'application/pdf'), file('svg-1', 'image/svg+xml')],
    ],
  };
  // The schema refuses a block without its file.
  const made = computedDocumentSchema.parse(numbered(document, 3));
  const [png, jpeg, pdf, svg] = made.files.map(({ id }) => id);
  expect(made.files.map(({ type }) => type)).toEqual(document.files.map(({ type }) => type));
  expect(made.pages[0]?.blocks.map(({ content }) => content)).toEqual([
    ...[png, png, jpeg].map((id) => ({ kind: 'image', file: id })),
    drawing.content,
    { kind: 'map', files: { pdf, svg }, background: '#ffffff' },
  ]);
});
