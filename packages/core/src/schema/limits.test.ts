import { expect, test } from 'vitest';
import { neutralLayer, neutralSpec, newMapBlock } from '../style/index.ts';
import {
  type Block,
  type ComputedBlock,
  type ComputedDocument,
  computedBlockSchema,
  computedDocumentSchema,
  DEFAULT_THEME,
  type Definition,
  dataPointSchema,
  dataResultSchema,
  definitionSchema,
  type FrozenParagraph,
  frozenLayoutSchema,
  indicatorSchema,
  neutralRequest,
  newDefinition,
  parseDefinition,
  periodSchema,
  rectSchema,
  svgNodeSchema,
} from './index.ts';

const TOO_LARGE = 'too deep, too large, or a text or number that cannot be stored';
const messages = (result: { error?: { issues: { message: string }[] } | undefined }) =>
  result.error?.issues.map(({ message }) => message) ?? [];

const grid = (order: number) => ({ mode: 'grid' as const, slot: 'main' as const, order, span: null });
const common = (id: string, order = 0) => ({ id, mode: 'auto' as const, alt: null, placement: grid(order) });
const request = {
  ...neutralRequest(),
  indicator: 'repairs@1',
  groupBy: { kind: 'time' as const, unit: 'month' as const },
  compare: 'previous-year' as const,
};
const shape = (id: string): Block => ({
  ...common(id),
  type: 'shape',
  shape: 'line',
  paint: { kind: 'solid', color: null },
});
type Table = Definition['tables'][number];
const table = (rows: (string | null)[][], width = 1): Table => ({
  id: 'table-1',
  name: 'Prix',
  columns: Array.from({ length: width }, () => ({ name: 'Zone', kind: 'text' as const })),
  rows,
  source: 'Saisie manuelle',
  date: '2026-01-15',
});
const withBlocks = (...blocks: Block[]): Definition => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', blocks }],
});
const withTables = (...tables: Table[]): Definition => ({ ...newDefinition('page-1'), tables });

const rect = { x: 0, y: 0, width: 10, height: 10 };
const paragraph: FrozenParagraph = {
  tag: 'p',
  style: { family: 'Source Sans 3', size: 10, lineHeight: 1.4, weight: 400, color: '#000000' },
  y: 0,
  height: 5,
  lines: [{ runs: [{ text: 'Bilan\tannuel', bold: true }], x: 0, width: 9, baseline: 4, wordSpacing: -0.1 }],
  key: 'paragraph-1',
};
const computed = (id: string, content: ComputedBlock['content']): ComputedBlock => ({
  id,
  rect,
  rotation: 0,
  alt: null,
  content,
});
const map = (pdf: string | null, svg: string | null) =>
  computed('map-1', { kind: 'map', files: { pdf, svg }, background: '#ffffff' });
const line = computed('shape-1', { kind: 'shape', shape: 'line', fill: '#000000' });
const files: ComputedDocument['files'] = [
  { id: 'map-1-pdf', type: 'application/pdf', base64: 'JVBERg==' },
  { id: 'map-1-svg', type: 'image/svg+xml', base64: 'PHN2Zz4=' },
];
const documentOf = (blocks: ComputedBlock[], changes: Partial<ComputedDocument> = {}): ComputedDocument => ({
  version: 1,
  title: 'Bilan',
  language: 'fr',
  bleed: 3,
  theme: DEFAULT_THEME,
  pages: [{ title: 'Bilan', format: 'a4-portrait', blocks }],
  files,
  metadata: { author: 'a', date: '2026-01-15T10:00:00Z', revision: 1, sources: [], dataDate: null },
  ...changes,
});
const drawing = (root: unknown): ComputedDocument =>
  documentOf([
    computed('chart-1', { kind: 'drawing', caption: [], drawingRect: rect, drawing: root } as never),
  ]);
const nested = (depth: number) => {
  let node: object = { tag: 'svg', attributes: {}, children: [] };
  for (let i = 0; i < depth; i++) node = { tag: 'svg', attributes: {}, children: [node] };
  return node;
};
const deepList = (depth: number) => {
  let list: unknown[] = [];
  for (let i = 0; i < depth; i++) list = [list];
  return list;
};
const wide = Array.from({ length: 60_000 }, () => ({}));

test.each([
  ['a definition, deep', definitionSchema, withTables(table(deepList(1000) as never))],
  ['a definition, wide', definitionSchema, withTables(table([wide] as never))],
  ['a layout, deep', frozenLayoutSchema, { version: 1, paragraphs: deepList(1000) }],
  ['a layout, wide', frozenLayoutSchema, { version: 1, paragraphs: wide }],
  ['a document, deep', computedDocumentSchema, drawing(nested(1000))],
  ['a document, wide', computedDocumentSchema, drawing({ tag: 'svg', attributes: {}, children: wide })],
])('refuses %s, with a single error', (_, schema, input) => {
  expect(messages(schema.safeParse(input))).toEqual([TOO_LARGE]);
});
test('a large input gives one error, a small one names the place', () => {
  const lines = (count: number) => ({
    version: 1,
    paragraphs: [{ key: 'k', height: 1, lines: Array.from({ length: count }, () => ({})) }],
  });
  expect(messages(frozenLayoutSchema.safeParse(lines(40_000)))).toEqual(['invalid']);
  expect(frozenLayoutSchema.safeParse(lines(1)).error?.issues[0]?.path).toEqual([
    'paragraphs',
    0,
    'lines',
    0,
    'runs',
  ]);
});
test('stops at the first bad value of a drawing, even one of the right type', () => {
  const attributes = [
    { x: 1e9 },
    { r: -1 },
    { d: '!' },
    { fill: '#FFF' },
    { 'font-family': 'Source Sans 3' },
  ];
  for (const bad of attributes) {
    let read = 0;
    const child = { tag: 'g', attributes: bad, children: [] };
    const counted = {
      ...child,
      get tag() {
        read++;
        return 'g';
      },
    };
    const { shape } = computedBlockSchema;
    const root = { tag: 'svg', attributes: {}, children: [child, counted] };
    expect(shape.content.validate({ kind: 'drawing', caption: [], drawingRect: rect, drawing: root })).toBe(
      false,
    );
    expect([bad, read]).toEqual([bad, 0]);
  }
});
test('accepts the largest table, and three of them on one page', () => {
  const full = Array.from({ length: 500 }, () => Array.from({ length: 20 }, () => 'a'));
  const tables = ['a', 'b', 'c'].map((id): Table => ({ ...table(full, 20), id }));
  expect(definitionSchema.safeParse(withTables(...tables)).success).toBe(true);
});
test('counts the holes of a sparse array', () => {
  const definition = withTables(table([]));
  Object.assign(definition.tables[0] ?? {}, { rows: new Array(20_000_000) });
  expect(messages(definitionSchema.safeParse(definition))).toEqual([TOO_LARGE]);
});
test('checks a definition before migrating it, but names a more recent version first', () => {
  const definition = withTables(table([wide] as never));
  expect(() => parseDefinition(definition)).toThrow(`definition invalid at /: ${TOO_LARGE}`);
  expect(() => parseDefinition({ ...definition, schemaVersion: 5 })).toThrow('definition too-recent');
});
test.each(['\u0000', '\u0008', '\u001b', '\u007f', '\ud800', '\udc00', '\uffff'])(
  'refuses the text %j, which PostgreSQL or XML cannot store',
  (character) => {
    const text = `a${character}b`;
    expect(messages(definitionSchema.safeParse(withTables(table([[text]]))))).toEqual([TOO_LARGE]);
    expect(messages(computedDocumentSchema.safeParse(documentOf([], { title: text })))).toEqual([TOO_LARGE]);
    const lines = paragraph.lines.map((line) => ({ ...line, runs: [{ text }] }));
    const layout = { version: 1, paragraphs: [{ key: 'k', height: 1, lines }] };
    expect(messages(frozenLayoutSchema.safeParse(layout))).toEqual([TOO_LARGE]);
  },
);
test.each(['a\u0000', '\ud800', '\uffff'])('refuses the key %j', (key) => {
  const definition = { ...withTables(table([])), [key]: 1 };
  expect(messages(definitionSchema.safeParse(definition))).toEqual([TOO_LARGE]);
});
// `jsonb` writes a number out in full: 5e-324 takes three characters here, and more than 300 once stored.
test.each([1.1e30, -1.1e30, 1e308, 9e-31, -9e-31, 5e-324])('refuses the number %d', (value) => {
  expect(messages(definitionSchema.safeParse(withTables(table([[value]] as never))))).toEqual([TOO_LARGE]);
  expect(messages(computedDocumentSchema.safeParse(at(value)))).toEqual([TOO_LARGE]);
});
test('keeps zero and the noise of a computation', () => {
  for (const value of [0, -0, 0.1 + 0.2 - 0.3, -(2 ** -52), Math.sin(Math.PI), 1e-30])
    expect([value, computedDocumentSchema.safeParse(at(value)).success]).toEqual([value, true]);
});
test('keeps tabs, line breaks and characters outside the basic plane', () => {
  const definition = withTables(table([['a\tb\r\nc 😀']]));
  expect(parseDefinition(definition)).toEqual(definition);
});

const blocks = (count: number) => withBlocks(...Array.from({ length: count }, (_, i) => shape(`s-${i}`)));
const rows = (count: number) => withTables(table(Array.from({ length: count }, () => ['a'])));
const columns = (count: number) => withTables(table([Array.from({ length: count }, () => 'a')], count));
const bleed = (value: number) => ({
  ...newDefinition('page-1'),
  export: { formats: ['pdf'], profile: 'standard', bleed: value },
});
const indicator = {
  id: 'repairs',
  version: 1,
  name: 'Réparations',
  definition: 'Nombre de réparations.',
  source: { layerUrl: 'https://portal.example/server/rest/services/Repairs/MapServer/0', label: 'Suivi' },
  measure: { kind: 'count' },
  date: null,
  entityFields: {},
  dimensions: [],
  unit: '',
  decimals: 0,
  additivity: 'sum',
  direction: 'neutral',
  disclosureThreshold: null,
};
const percentile = (value: number) => ({
  ...indicator,
  measure: { kind: 'percentile', field: 'delay', percentile: value },
});
const between = (from: string, to: string) => ({ kind: 'between', from, to });
const turned = (rotation: number) => documentOf([{ ...line, rotation }]);
const at = (x: number) =>
  documentOf([
    computed('text-1', {
      kind: 'text',
      paragraphs: [{ ...paragraph, lines: paragraph.lines.map((line) => ({ ...line, x })) }],
    }),
  ]);
const svgWith = (attributes: object) => drawing({ tag: 'svg', attributes, children: [] });
const many = (count: number) =>
  documentOf(Array.from({ length: count }, (_, i) => ({ ...line, id: `s-${i}` })));
const cases: [string, { safeParse(input: unknown): { success: boolean } }, unknown, unknown][] = [
  ['200 blocks', definitionSchema, blocks(200), blocks(201)],
  ['500 rows', definitionSchema, rows(500), rows(501)],
  ['20 columns', definitionSchema, columns(20), columns(21)],
  ['bleed from 0', definitionSchema, bleed(0), bleed(-0.1)],
  [
    'rule of the holes',
    computedDocumentSchema,
    svgWith({ 'fill-rule': 'evenodd' }),
    svgWith({ 'fill-rule': 'inherit' }),
  ],
  [
    'corners from 1',
    computedDocumentSchema,
    svgWith({ 'stroke-miterlimit': 1 }),
    svgWith({ 'stroke-miterlimit': 0.9 }),
  ],
  [
    'corners to 100',
    computedDocumentSchema,
    svgWith({ 'stroke-miterlimit': 100 }),
    svgWith({ 'stroke-miterlimit': 101 }),
  ],
  ['bleed to 10', definitionSchema, bleed(10), bleed(10.1)],
  [
    'bleed of a document',
    computedDocumentSchema,
    documentOf([], { bleed: 10 }),
    documentOf([], { bleed: 11 }),
  ],
  ['200 computed blocks', computedDocumentSchema, many(200), many(201)],
  ['percentile above 0', indicatorSchema, percentile(0.01), percentile(0)],
  ['percentile below 1', indicatorSchema, percentile(0.99), percentile(1)],
  ['rect position', rectSchema, { ...rect, x: -2000 }, { ...rect, x: -2000.1 }],
  ['rect width', rectSchema, { ...rect, width: 2000 }, { ...rect, width: 2000.1 }],
  ['rect height', rectSchema, { ...rect, height: 0.1 }, { ...rect, height: 0 }],
  ['first year', periodSchema, between('1900-01-01', '1900-01-01'), between('1899-12-31', '1900-01-01')],
  ['last year', periodSchema, between('2200-12-31', '2200-12-31'), between('2200-12-31', '2201-01-01')],
  ['rotation', computedDocumentSchema, turned(-180), turned(180.1)],
  ['line position', computedDocumentSchema, at(-100_000), at(-100_001)],
  ['SVG number', computedDocumentSchema, svgWith({ x: 100_000 }), svgWith({ x: 100_001 })],
  ['SVG size', computedDocumentSchema, svgWith({ width: 0 }), svgWith({ width: -1 })],
];
test.each(cases)('limit: %s', (_, schema, inside, outside) => {
  expect(schema.safeParse(inside).success).toBe(true);
  expect(schema.safeParse(outside).success).toBe(false);
});
test('a row is never longer than the widest table', () => {
  const row = Array.from({ length: 21 }, () => 'a');
  expect(definitionSchema.safeParse(withTables(table([row]))).error?.issues[0]?.code).toBe('too_big');
});

test.each([
  ['https://portal.example/server/rest/services/Repairs/MapServer/0', true],
  ['http://portal.example:6080/arcgis/rest/services/Repairs/FeatureServer/12', true],
  ['https://user:secret@portal.example/MapServer/0', false],
  ['https://user@portal.example/MapServer/0', false],
  ['https://portal.example/MapServer/0?token=x', false],
  ['https://portal.example/MapServer/0#x', false],
  ['https:\\\\portal.example\\MapServer\\0', false],
  ['https://portal.example/Map Server/0', false],
  ['ftp://portal.example/MapServer/0', false],
  [`https://portal.example/${'a'.repeat(2000)}`, false],
])('layer address %s: %s', (layerUrl, accepted) => {
  const input = { ...indicator, source: { layerUrl, label: 'Suivi' } };
  expect(indicatorSchema.safeParse(input).success).toBe(accepted);
});
test('refuses a dimension or an export format given twice', () => {
  const dimension = { id: 'zone', name: 'Zone', field: 'zone' };
  const withDimensions = (...dimensions: object[]) =>
    messages(indicatorSchema.safeParse({ ...indicator, dimensions }));
  expect(withDimensions(dimension, { ...dimension, id: 'type' })).toEqual([]);
  expect(withDimensions(dimension, dimension)).toEqual(['duplicate dimension id']);
  const exporting = (...formats: string[]) =>
    messages(definitionSchema.safeParse({ ...bleed(3), export: { formats, profile: 'standard', bleed: 3 } }));
  expect(exporting('pdf', 'svg')).toEqual([]);
  expect(exporting('pdf', 'pdf')).toEqual(['duplicate format']);
});
test('a masked value is never given', () => {
  const point = { key: 'a', label: 'A', value: null, masked: true };
  expect(messages(dataPointSchema.safeParse(point))).toEqual([]);
  expect(messages(dataPointSchema.safeParse({ ...point, value: 2 }))).toEqual([
    'a masked value must be null',
  ]);
  // The comparison would give the hidden value away.
  expect(messages(dataPointSchema.safeParse({ ...point, previous: null }))).toEqual([]);
  expect(messages(dataPointSchema.safeParse({ ...point, previous: 2 }))).toEqual([
    'a masked value must be null',
  ]);
  const result = {
    indicator: 'repairs@1',
    name: 'Réparations',
    unit: '',
    decimals: 0,
    additivity: 'sum',
    direction: 'neutral',
    period: { from: '2025-01-01', to: '2025-12-31' },
    grouping: { kind: 'none' },
    compare: 'none',
    points: [],
    total: null,
    totalMasked: true,
    source: { label: 'Suivi', updatedAt: null, queriedAt: '2026-01-15T10:00:00Z' },
  };
  expect(messages(dataResultSchema.safeParse(result))).toEqual([]);
  // An indicator without a date: no period filtered anything, so none may be named.
  expect(messages(dataResultSchema.safeParse({ ...result, period: null }))).toEqual([]);
  expect(messages(dataResultSchema.safeParse({ ...result, total: 2 }))).toEqual([
    'a masked total must be null',
  ]);
});

test('every type of block survives JSON', () => {
  const catalogue = { from: 'catalogue' as const, request };
  const typed = { from: 'table' as const, table: 'table-1' };
  const definition = {
    ...withBlocks(
      {
        ...common('text-1'),
        type: 'text',
        role: 'standfirst',
        text: [
          {
            kind: 'bullet',
            align: 'justify',
            runs: [{ text: 'CO' }, { text: '2', position: 'sub', bold: true, italic: false }],
          },
        ],
      },
      {
        ...common('kpi-1', 1),
        type: 'kpi',
        kind: 'progress',
        label: 'Réparations',
        target: { value: 300, label: 'Objectif' },
        data: {
          from: 'catalogue',
          request: {
            ...{
              ...request,
              period: { kind: 'last-months', count: 12 },
              entity: { level: 'zone', code: 'Z01' },
            },
            ...{ splitBy: { kind: 'dimension', dimension: 'trade', limit: 4 }, with: ['visits@1'] },
            ...{ reference: 'network', normaliseBy: 'population' },
          },
        },
      },
      {
        ...common('chart-1', 2),
        type: 'chart',
        kind: 'bubble',
        title: null,
        data: { ...typed, label: 0, value: 1, previous: null, with: [1, 0] },
        options: {
          highlight: 'Z01',
          annotations: [
            { kind: 'line', at: 'mean', label: '' },
            { kind: 'band', at: { from: 1, to: 2 }, label: 'Habituel' },
            { kind: 'event', key: '2024-03', label: 'Ouverture' },
            { kind: 'callout', key: 'Z02', label: 'Le plus haut' },
          ],
          target: { value: 40, label: 'Objectif' },
          ...{ multiples: true, icon: 'wrench' },
        },
      },
      {
        ...newMapBlock('map-1', grid(3), '0123456789abcdef0123456789abcdef'),
        extent: { x: 1.5, y: -2, wkid: 3857, scale: 25_000 },
        layers: [
          {
            ...neutralLayer('zones', 'https://maps.example/rest/services/Zones/FeatureServer/0'),
            filters: [{ field: 'code', test: { is: 'entity' } }],
            style: {
              ...{ from: 'plain@1', spec: neutralSpec('single'), edited: true },
              renderer: {
                type: 'simple',
                symbol: { type: 'esriSFS', style: 'esriSFSSolid', color: [31, 90, 150, 255] },
              },
            },
          },
        ],
      },
      {
        ...common('table-1', 4),
        type: 'table',
        title: null,
        data: { ...typed, columns: [1, 0] },
        decor: { bars: true, arrows: false, heat: false, sparkline: false },
      },
      {
        ...common('table-2', 5),
        type: 'table',
        title: 'Zones',
        data: catalogue,
        decor: { bars: false, arrows: true, heat: true, sparkline: true },
      },
      {
        ...common('pictogram-1'),
        type: 'pictogram',
        icon: 'wrench',
        tint: 'accent',
        placement: { mode: 'free', rect, rotation: -90, z: 1 },
      },
      {
        ...common('image-1', 6),
        type: 'image',
        asset: 'photo-1',
        crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
        tone: 'monochrome',
      },
      {
        ...common('image-2', 7),
        type: 'image',
        asset: null,
        crop: { x: 0, y: 0, width: 1, height: 1 },
        tone: 'original',
      },
      {
        ...common('shape-1', 8),
        type: 'shape',
        shape: 'frame',
        paint: { kind: 'gradient', from: '#1f5a96', to: null, direction: 'down' },
      },
      {
        ...common('shape-2', 9),
        type: 'shape',
        shape: 'arrow',
        paint: { kind: 'pattern', pattern: 'dots', color: '#1f5a96' },
      },
      { ...common('qr-1', 10), type: 'qr', url: 'https://workshop.example/bilan?annee=2025#prix' },
    ),
    mentions: { licence: 'open-1', note: 'Chiffres arrondis' },
    tables: [
      {
        ...table([['Amber', null]], 2),
        columns: [
          { name: 'Lot', kind: 'text' },
          { name: 'Prix', kind: 'number' },
        ],
      },
    ],
  };
  expect(parseDefinition(JSON.parse(JSON.stringify(definition)))).toEqual(definition);
});
test('a full computed document survives JSON', () => {
  const root = {
    tag: 'svg',
    attributes: { viewBox: '0 0 10 10' },
    children: [{ tag: 'text', attributes: { x: 1, y: 2, 'font-size': 3 }, children: ['240'] }],
  } as const;
  const document = documentOf([
    computed('text-1', { kind: 'text', paragraphs: [paragraph] }),
    computed('chart-1', {
      kind: 'drawing',
      caption: [paragraph],
      drawing: { ...root, children: [...root.children] } as never,
      drawingRect: rect,
    }),
    { ...map('map-1-pdf', 'map-1-svg'), alt: 'Carte' },
    line,
  ]);
  expect(computedDocumentSchema.parse(JSON.parse(JSON.stringify(document)))).toEqual(document);
});
test.each([
  ['two blocks with one id', documentOf([line, line]), 'duplicate block id'],
  ['two files with one id', documentOf([], { files: [...files, ...files.slice(1)] }), 'duplicate file id'],
  [
    'a file laid twice',
    documentOf([map('map-1-pdf', null), { ...map('map-1-pdf', null), id: 'again' }]),
    'file of another block',
  ],
  ['a map without its file', documentOf([map('other', null)]), 'file missing or of another type'],
  ['an SVG file as the PDF', documentOf([map('map-1-svg', null)]), 'file missing or of another type'],
  ['a PDF file as the SVG', documentOf([map(null, 'map-1-pdf')]), 'file missing or of another type'],
  [
    'a drawing that is not an svg',
    drawing({ tag: 'g', attributes: {}, children: [] }),
    'the root must be svg',
  ],
])('refuses %s', (_, input, message) => {
  expect(messages(computedDocumentSchema.safeParse(input))).toEqual([message]);
});
test('a computed document has up to ten pages, one identifier each, and forty files', () => {
  const pages = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...{ title: `Page ${i + 1}`, format: 'a4-portrait' as const },
      blocks: [{ ...line, id: `line-${i}` }],
    }));
  const at = (changes: Partial<ComputedDocument>) =>
    computedDocumentSchema.safeParse(documentOf([], changes)).error?.issues.map(({ path }) => path.join('/'));
  expect(at({ pages: pages(10) })).toBeUndefined();
  expect(at({ pages: pages(11) })).toEqual(['pages']);
  expect(at({ pages: [] })).toEqual(['pages']);
  expect(at({ pages: [...pages(1), ...pages(1)] })).toEqual(['pages/1/blocks/0/id']);
  const more = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ ...(files[0] as (typeof files)[number]), id: `f${i}` }));
  expect(at({ files: more(40) })).toBeUndefined();
  expect(at({ files: more(41) })).toEqual(['files']);
});
test('refuses an empty file', () => {
  const empty = [{ ...(files[0] as (typeof files)[number]), base64: '' }];
  expect(computedDocumentSchema.safeParse(documentOf([], { files: empty })).success).toBe(false);
});
// A printer would get another tint, or a picture. Only the file of a map can hold them: see 'gradient-rasterized'.
test('a drawing holds neither a gradient nor a transparency', () => {
  const accepts = (tag: string, attributes: object) =>
    svgNodeSchema.safeParse({ tag: 'svg', attributes: {}, children: [{ tag, attributes, children: [] }] })
      .success;
  expect(accepts('path', { d: 'M0 0h1v1z', fill: '#1f5a96' })).toBe(true);
  for (const tag of ['linearGradient', 'radialGradient', 'image', 'mask', 'filter', 'style'])
    expect([tag, accepts(tag, {})]).toEqual([tag, false]);
  for (const attributes of [
    ...['opacity', 'fill-opacity', 'stroke-opacity'].map((name) => ({ [name]: 0.5 })),
    ...['url(#a)', '#1f5a9680', 'rgba(0,0,0,.5)', 'transparent'].map((fill) => ({ fill })),
    { style: 'opacity:.5' },
  ])
    expect([attributes, accepts('path', attributes)]).toEqual([attributes, false]);
});
test('a drawing holds no number that a browser cannot hold, and a box that can be laid out', () => {
  const accepts = (attributes: object) =>
    svgNodeSchema.safeParse({ tag: 'svg', attributes, children: [] }).success;
  for (const attributes of [
    { viewBox: '-5 -5.5 1e2 0.5' },
    { d: 'M0 0a1 1 0 0110 10L1e5-3.5.5' },
    { transform: 'translate(1 2) scale(1e-7)' },
  ])
    expect([attributes, accepts(attributes)]).toEqual([attributes, true]);
  for (const attributes of [
    ...[
      '0 0 10',
      '0 0 10 10 10',
      '0 0 1e9 10',
      '0 -1e9 10 10',
      '0 0 1e-300 10',
      '0 0 10 0',
      '0 0 -1 1',
      '0 0 e e',
    ],
  ].map((viewBox) => ({ viewBox })))
    expect([attributes, accepts(attributes)]).toEqual([attributes, false]);
  for (const attributes of [
    { d: 'M0 0L1e999 1' },
    // Beyond what a browser holds for a drawing, but not JavaScript.
    { d: 'M0 0L1e39 1' },
    // Two numbers without a space.
    { d: 'M0 0L.5.9e99' },
    { d: `M0 0L${'9'.repeat(400)} 1` },
    { transform: 'scale(1e999)' },
    { 'stroke-dasharray': '1 1e999' },
  ])
    expect([attributes, accepts(attributes)]).toEqual([attributes, false]);
});
