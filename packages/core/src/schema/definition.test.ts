import { expect, test } from 'vitest';
import {
  type Block,
  computedBlockSchema,
  computedDocumentSchema,
  DEFAULT_THEME,
  type Definition,
  dataResultSchema,
  definitionSchema,
  indicatorSchema,
  migrate,
  neutralRequest,
  newDefinition,
  pageOf,
  parseDefinition,
} from './index.ts';
import { z } from './zod.ts';

const kpi = (id: string): Block => ({
  id,
  type: 'kpi',
  mode: 'auto',
  alt: null,
  group: null,
  label: null,
  placement: { mode: 'grid', slot: 'hero', order: 0, span: null },
  kind: 'figure',
  target: null,
  data: {
    from: 'catalogue',
    request: {
      ...neutralRequest(),
      indicator: 'repairs@1',
      groupBy: { kind: 'none' },
      compare: 'previous-year',
    },
  },
});
type Table = Definition['tables'][number];
const table = (rows: (string | number | null)[][]): Table => ({
  id: 'table-1',
  name: 'Prix',
  columns: [
    { name: 'Zone', kind: 'text' },
    { name: 'Total', kind: 'number' },
  ],
  rows,
  source: 'Saisie manuelle',
  date: '2026-01-15',
});
const withBlocks = (...blocks: Block[]): Definition => ({
  ...newDefinition('page-1'),
  pages: [{ id: 'page-1', grid: null, blocks }],
});

const withPages = (...pages: Block[][]): Definition => ({
  ...newDefinition('page-1'),
  pages: pages.map((blocks, i) => ({ id: `page-${i + 1}`, grid: null, blocks })),
});
const written = (role: 'summary' | 'method', id: string): Block => ({
  ...{ id, type: 'text', mode: 'auto', alt: null, group: null, role, text: [] },
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
});

const withTables = (...tables: Table[]): Definition => ({ ...newDefinition('page-1'), tables });

test('a new definition is valid and survives JSON', () => {
  const definition = {
    ...withBlocks(kpi('kpi-1')),
    tables: [
      table([
        ['Amber', 29],
        [null, null],
      ]),
    ],
  };
  expect(parseDefinition(JSON.parse(JSON.stringify(definition)))).toEqual(definition);
});
test.each<[string, unknown, string]>([
  ['an unknown property', { ...newDefinition('page-1'), token: 'x' }, 'at /: Unrecognized key: "token"'],
  ['two blocks with one id', withBlocks(kpi('a'), kpi('a')), 'at /pages/0/blocks/1/id: duplicate block id'],
  ['a cell of the wrong kind', withTables(table([['Amber', '29']])), 'at /tables/0/rows/0'],
  ['a short row', withTables(table([['Amber']])), 'at /tables/0/rows/0'],
  ['no page', withPages(), 'at /pages:'],
  ['five pages', withPages([], [], [], [], []), 'at /pages:'],
  [
    'one id on two pages',
    withPages([kpi('a')], [kpi('b'), kpi('a')]),
    'at /pages/1/blocks/1/id: duplicate block id',
  ],
  [
    'two pages with one id',
    { ...newDefinition('p'), pages: [...withPages([]).pages, ...withPages([]).pages] },
    'at /pages/1/id: duplicate page id',
  ],
  [
    'two summaries',
    withPages([written('summary', 'a')], [], [written('method', 'b'), written('summary', 'c')]),
    'at /pages/2/blocks/1/role: another summary',
  ],
  ...(['summary', 'method'] as const).map((role): [string, unknown, string] => [
    `a ${role} written by hand`,
    withBlocks({ ...written(role, 'a'), mode: 'locked' }),
    'at /pages/0/blocks/0/role: only written by the application',
  ]),
  [
    'a table without its source',
    withTables({ ...table([]), source: undefined } as unknown as Table),
    'at /tables/0/source',
  ],
  [
    'a table without its date',
    withTables({ ...table([]), date: undefined } as unknown as Table),
    'at /tables/0/date',
  ],
  [
    'a period that ends before it starts',
    {
      ...newDefinition('page-1'),
      parameters: {
        ...newDefinition('page-1').parameters,
        period: { kind: 'between', from: '2026-02-01', to: '2026-01-31' },
      },
    },
    'at /parameters/period: from must not be after to',
  ],
  ['a missing version', { title: 'x' }, 'definition invalid'],
  ['a list', [], 'definition invalid'],
  ['a more recent version', { ...newDefinition('page-1'), schemaVersion: 6 }, 'definition too-recent'],
])('refuses %s', (_, input, message) => {
  expect(() => parseDefinition(input)).toThrow(message);
});
test('a definition has up to four pages, that share its typed tables', () => {
  const shown = (id: string): Block => ({
    ...{ id, mode: 'locked', alt: null, group: null, type: 'table', title: null },
    placement: { mode: 'grid', slot: 'main', order: 0, span: null },
    data: { from: 'table', table: 'table-1', columns: [0] },
    decor: { bars: false, arrows: false, heat: false, sparkline: false },
  });
  const definition = {
    ...withPages([written('summary', 's')], [shown('a')], [shown('b'), written('method', 'm')], []),
    tables: withTables(table([['Amber', 29]])).tables,
  };
  expect(parseDefinition(definition)).toEqual(definition);
  expect(pageOf(definition)).toBe(definition.pages[0]);
  expect(pageOf(definition, 2)).toBe(definition.pages[2]);
});
test('refuses rows of a layer: only a table entered by hand holds data', () => {
  const block = { ...kpi('kpi-1'), rows: [[1]] };
  expect(() => parseDefinition(withBlocks(block as Block))).toThrow('Unrecognized key: "rows"');
});
test('migrates one version at a time, without changing its input', () => {
  const old = { schemaVersion: 1, a: 1 };
  const steps = { 1: (d: object) => ({ ...d, b: 2 }), 2: (d: object) => ({ ...d, c: 3 }) };
  expect(migrate(old, steps, 3)).toEqual({ schemaVersion: 3, a: 1, b: 2, c: 3 });
  expect(old).toEqual({ schemaVersion: 1, a: 1 });
  expect(() => migrate(old, {}, 2)).toThrow('definition invalid');
});
test('every schema converts to JSON Schema', () => {
  for (const schema of [definitionSchema, indicatorSchema, computedDocumentSchema]) {
    expect(z.toJSONSchema(schema).$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  }
});
test('every object of every schema refuses unknown properties', () => {
  const open: unknown[] = [];
  let objects = 0;
  const visit = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    if ('type' in node && node.type === 'object' && 'properties' in node) {
      objects++;
      if (!('additionalProperties' in node) || node.additionalProperties !== false)
        open.push(node.properties);
    }
    Object.values(node).forEach(visit);
  };
  // As input: the output form closes every object, even one that drops unknown properties silently.
  for (const schema of [definitionSchema.out, indicatorSchema, computedDocumentSchema.out, dataResultSchema])
    visit(z.toJSONSchema(schema, { io: 'input' }));
  expect(objects).toBeGreaterThan(50);
  expect(open).toEqual([]);
});
test('an indicator hides nothing, or at least the counts 1 and 2', () => {
  const accepts = (disclosureThreshold: number | null) =>
    indicatorSchema.shape.disclosureThreshold.safeParse(disclosureThreshold).success;
  expect([null, 3, 2, 0].map(accepts)).toEqual([true, true, false, false]);
});
test('a map carries one file for the overlay and one for the accessible page', () => {
  const map = (files: object) =>
    computedBlockSchema.safeParse({
      id: 'map-1',
      rect: { x: 0, y: 0, width: 10, height: 10 },
      rotation: 0,
      alt: 'Carte',
      content: { kind: 'map', files, background: '#ffffff' },
    }).success;
  expect(map({ pdf: 'map-1-pdf', svg: 'map-1-svg' })).toBe(true);
  expect(map({ pdf: null, svg: null })).toBe(true);
  expect(map({ pdf: 'map-1-pdf' })).toBe(false);
});
test('a computed document carries neither a script nor a remote address', () => {
  const block = (drawing: unknown) => ({
    version: 2,
    title: 'Bilan',
    language: 'fr',
    bleed: 3,
    theme: DEFAULT_THEME,
    files: [],
    metadata: { author: 'a', date: '2026-01-15T10:00:00Z', revision: 1, sources: [], dataDate: null },
    pages: [
      {
        title: 'Bilan',
        format: 'a4-portrait',
        blocks: [
          {
            id: 'chart-1',
            rect: { x: 0, y: 0, width: 10, height: 10 },
            rotation: 0,
            alt: 'Graphique',
            content: {
              kind: 'drawing',
              caption: [],
              drawing,
              drawingRect: { x: 0, y: 0, width: 10, height: 10 },
            },
          },
        ],
      },
    ],
  });
  const accepts = (drawing: unknown) => computedDocumentSchema.safeParse(block(drawing)).success;
  const svg = (attributes: object, children: unknown[] = []) => ({ tag: 'svg', attributes, children });
  expect(
    accepts(
      svg({ viewBox: '0 0 10 10' }, [
        { tag: 'path', attributes: { d: 'M0 0', fill: '#000000' }, children: [] },
      ]),
    ),
  ).toBe(true);
  expect(accepts(svg({}, [{ tag: 'script', attributes: {}, children: ['x'] }]))).toBe(false);
  expect(accepts(svg({ onload: 'x' }))).toBe(false);
  for (const value of ['url(https://portal.example/x)', '\nurl(http://x)', 'u\\72l(http://x)', 'red\n'])
    for (const name of ['fill', 'stroke', 'd', 'transform', 'viewBox', 'font-family', 'stroke-width'])
      expect(accepts(svg({ [name]: value }))).toBe(false);
  expect(accepts(svg({ fill: 'none', transform: 'translate(1 2) rotate(-90)', d: 'M0,0L1.5e-3,2Z' }))).toBe(
    true,
  );
});
