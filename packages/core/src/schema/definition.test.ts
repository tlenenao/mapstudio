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
  newDefinition,
  parseDefinition,
} from './index.ts';
import { z } from './zod.ts';

const kpi = (id: string): Block => ({
  id,
  type: 'kpi',
  mode: 'auto',
  alt: null,
  label: null,
  placement: { mode: 'grid', slot: 'hero', order: 0, span: null },
  data: { indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'previous-year' },
});
const table = (rows: (string | number | null)[][]): Block => ({
  id: 'table-1',
  type: 'table',
  mode: 'locked',
  alt: null,
  title: null,
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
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
  pages: [{ id: 'page-1', blocks }],
});

test('a new definition is valid and survives JSON', () => {
  const definition = withBlocks(
    kpi('kpi-1'),
    table([
      ['Amber', 29],
      [null, null],
    ]),
  );
  expect(parseDefinition(JSON.parse(JSON.stringify(definition)))).toEqual(definition);
});
test.each<[string, unknown, string]>([
  ['an unknown property', { ...newDefinition('page-1'), token: 'x' }, 'at /: Unrecognized key: "token"'],
  ['two blocks with one id', withBlocks(kpi('a'), kpi('a')), 'at /pages/0/blocks/1/id: duplicate block id'],
  ['a cell of the wrong kind', withBlocks(table([['Amber', '29']])), 'at /pages/0/blocks/0/rows/0'],
  ['a short row', withBlocks(table([['Amber']])), 'at /pages/0/blocks/0/rows/0'],
  [
    'two pages',
    {
      ...newDefinition('page-1'),
      pages: [
        { id: 'a', blocks: [] },
        { id: 'b', blocks: [] },
      ],
    },
    'at /pages',
  ],
  [
    'a table without its source',
    withBlocks({ ...table([]), source: undefined } as unknown as Block),
    'at /pages/0/blocks/0/source',
  ],
  [
    'a table without its date',
    withBlocks({ ...table([]), date: undefined } as unknown as Block),
    'at /pages/0/blocks/0/date',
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
  ['a more recent version', { ...newDefinition('page-1'), schemaVersion: 2 }, 'definition too-recent'],
])('refuses %s', (_, input, message) => {
  expect(() => parseDefinition(input)).toThrow(message);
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
    version: 1,
    title: 'Bilan',
    language: 'fr',
    bleed: 3,
    theme: DEFAULT_THEME,
    files: [],
    metadata: { author: 'a', date: '2026-01-15T10:00:00Z', revision: 1 },
    pages: [
      {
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
