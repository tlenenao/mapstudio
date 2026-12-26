import { expect, test } from 'vitest';
import {
  type Block,
  type Definition,
  definitionSchema,
  neutralRequest,
  newDefinition,
  parseDefinition,
  symbolSchema,
} from '../schema/index.ts';
import type { z } from '../schema/zod.ts';
import { neutralLayer, neutralSpec, newMapBlock } from '../style/index.ts';
import { keptTexts } from './kept.ts';
import { modelOf } from './model.ts';

const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const base = (id: string) => ({ id, mode: 'locked', alt: 'x', group: null, placement }) as const;
const entity = { level: 'zone', code: 'x' };
const layerUrl = 'https://portal.example/server/rest/services/repairs/FeatureServer/0';
const request = {
  ...{ indicator: 'repairs@1', groupBy: { kind: 'none' as const }, compare: 'none' as const, entity },
  ...neutralRequest(),
  filter: {
    match: 'all' as const,
    groups: [
      {
        match: 'all' as const,
        conditions: [
          { op: 'in' as const, dimension: 'kind', values: ['x'] },
          { op: 'not-in' as const, dimension: 'kind', values: ['x'] },
        ],
      },
    ],
  },
};
const asked = { from: 'catalogue' as const, request };
const symbol = {
  ...{ type: 'esriSFS' as const, style: 'esriSFSSolid' as const },
  color: [1, 2, 3, 255] as [number, number, number, number],
};
const crop = { x: 0, y: 0, width: 1, height: 1 };
const blocks: Block[] = [
  {
    ...{ ...base('text'), type: 'text', role: 'body' },
    text: [{ kind: 'body', align: 'left', runs: [{ text: 'x' }] }],
  },
  {
    ...{ ...base('kpi'), type: 'kpi', kind: 'figure', data: asked, label: 'x' },
    target: { value: 1, label: 'x' },
  },
  {
    ...{ ...base('chart'), type: 'chart', kind: 'bar', data: asked, title: 'x' },
    options: {
      axis: { from: null, to: null, title: 'x' },
      ...{ labels: 'auto', multiples: false, icon: null, highlight: 'x', target: { value: 1, label: 'x' } },
      annotations: [
        { kind: 'line', at: 'mean', label: 'x' },
        { kind: 'band', at: 'previous', label: 'x' },
        { kind: 'event', key: 'x', label: 'x' },
        { kind: 'callout', key: 'x', label: 'x' },
      ],
    },
  },
  {
    ...{ ...base('table'), type: 'table', title: 'x', data: asked },
    decor: { bars: false, arrows: false, heat: false, sparkline: false },
  },
  {
    ...newMapBlock('map', placement),
    alt: 'x',
    layers: [
      {
        ...neutralLayer('layer', layerUrl),
        filters: [{ field: 'kind', test: { is: 'one-of', values: ['x'] } }],
        style: {
          ...{ from: null, edited: false, renderer: { type: 'simple', symbol, label: 'x' } },
          spec: { ...neutralSpec('classes'), field: 'delay', title: 'x', unit: 'x' },
        },
        labels: {
          ...{
            text: { from: 'arcade', expression: '$feature.name' },
            font: 'Noto Sans',
            bold: false,
            size: 9,
          },
          ...{
            color: '#112233',
            halo: null,
            placement: 'auto',
            scales: { min: null, max: null },
            once: true,
          },
        },
      },
    ],
  },
  { ...base('pictogram'), type: 'pictogram', icon: 'wrench', tint: 'text' },
  { ...base('image'), type: 'image', asset: null, crop, tone: 'original' },
  { ...base('shape'), type: 'shape', shape: 'frame', paint: { kind: 'solid', color: null } },
  { ...base('qr'), type: 'qr', url: 'https://x.example/' },
];
/** Every place where a person may write what they want. */
const every = (): Definition => {
  const start = newDefinition('page-1');
  return {
    ...start,
    title: { mode: 'locked', text: 'x' },
    parameters: { ...start.parameters, entity },
    mentions: { licence: null, note: 'x' },
    tables: [
      {
        ...{ id: 'typed', name: 'x', source: 'x', date: '2024-06-30' },
        ...{ columns: [{ name: 'x', kind: 'text' }], rows: [['x']] },
      },
    ],
    pages: [{ id: 'page-1', grid: null, blocks: structuredClone(blocks) }],
  };
};

// Neither read on the page nor written for it: an address, a formula (see model.test.ts), a font.
const TECHNICAL = [
  'pages[].blocks[]<map>.layers[].url',
  'pages[].blocks[]<map>.layers[].labels|1.font',
  'pages[].blocks[]<map>.layers[].labels|1.text<arcade>.expression',
];
// Identifiers, references, names of fields, dates and colours. `block`: of any kind.
const PATTERNED = [
  'block.asset',
  'block.basemap.source<item>.item',
  'block.data<catalogue>.request.entity.level',
  'block.data<catalogue>.request.filter.groups[].conditions[]<between>.dimension',
  'block.data<catalogue>.request.filter.groups[].conditions[]<between>.from|1',
  'block.data<catalogue>.request.filter.groups[].conditions[]<between>.to|1',
  'block.data<catalogue>.request.filter.groups[].conditions[]<empty>.dimension',
  'block.data<catalogue>.request.filter.groups[].conditions[]<in>.dimension',
  'block.data<catalogue>.request.filter.groups[].conditions[]<not-empty>.dimension',
  'block.data<catalogue>.request.filter.groups[].conditions[]<not-in>.dimension',
  'block.data<catalogue>.request.groupBy<dimension>.dimension',
  'block.data<catalogue>.request.indicator',
  'block.data<catalogue>.request.normaliseBy',
  'block.data<catalogue>.request.period<between>.from',
  'block.data<catalogue>.request.period<between>.to',
  'block.data<catalogue>.request.reference',
  'block.data<catalogue>.request.splitBy<dimension>.dimension',
  'block.data<catalogue>.request.with[]',
  'block.data<table>.table',
  'block.group',
  'block.icon',
  'block.id',
  'block.layers[].filters[].field',
  'block.layers[].filters[].test<period>.period<between>.from',
  'block.layers[].filters[].test<period>.period<between>.to',
  'block.layers[].labels|1.color',
  'block.layers[].labels|1.halo.color',
  'block.layers[].labels|1.text<field>.field',
  'block.layers[].style.from',
  'block.layers[].style.spec.field',
  'block.layers[].style.spec.normalise.field',
  'block.layers[].style.spec.outline.color',
  'block.layers[].style.spec.palette<custom>.colors[]',
  'block.layers[].style.spec.second',
  'block.link.block',
  'block.options.icon',
  'block.paint<gradient>.from',
  'block.paint<gradient>.to',
  'block.paint<pattern>.color',
  'block.paint<solid>.color',
  'block.webmap',
  'mentions.licence',
  'pages[].id',
  'parameters.entity.level',
  'parameters.period<between>.from',
  'parameters.period<between>.to',
  'parameters.subject',
  'parameters.theme',
  'tables[].date',
  'tables[].id',
  'template.ref',
];
type Inner = {
  type: string;
  format?: string;
  checks?: { _zod: { def: { check: string } } }[];
  values?: unknown[];
  shape?: Record<string, z.ZodType>;
  options?: z.ZodType[];
} & Record<'element' | 'innerType' | 'out' | 'valueType', z.ZodType>;
const defOf = (schema: z.ZodType) => schema._zod.def as unknown as Inner;
type Leaf = { path: string; set?: (text: string) => void };
const isFree = ({ format, checks }: Inner) =>
  format === 'url' || !(format || checks?.some((one) => one._zod.def.check === 'string_format'));
/** The texts of a schema that are free, or not: those with a pattern of their own. With a value, those that it fills. */
function* free(
  schema: z.ZodType,
  path: string,
  held?: { value: unknown; set: (value: unknown) => void },
  wanted = true,
): Generator<Leaf> {
  const def = defOf(schema);
  if (held && (held.value === null || held.value === undefined)) return;
  // The drawing is written again whole, with a symbol of the page: see below.
  if (path.endsWith('.renderer')) return;
  // The whole block leaves the page: see model.test.ts.
  if (path.endsWith('.data<own>')) return;
  if (def.type === 'string') {
    if (isFree(def) !== wanted) return;
    const isUrl = def.format === 'url';
    yield {
      path,
      ...(held && { set: (text) => held.set(isUrl ? `https://${text.split(' ')[0]}.example/` : text) }),
    };
  } else if (def.type === 'object') {
    for (const [key, one] of Object.entries(def.shape ?? {})) {
      const inside = held?.value as Record<string, unknown> | undefined;
      const place = inside && {
        value: inside[key],
        set: (value: unknown) => {
          inside[key] = value;
        },
      };
      yield* free(one, `${path}${path && '.'}${key}`, place, wanted);
    }
  } else if (def.type === 'array') {
    if (!held) yield* free(def.element, `${path}[]`, undefined, wanted);
    else
      for (const [i, value] of (held.value as unknown[]).entries())
        yield* free(
          def.element,
          `${path}[]`,
          {
            value,
            set: (next) => {
              (held.value as unknown[])[i] = next;
            },
          },
          wanted,
        );
  } else if (def.type === 'union') {
    for (const [i, option] of (def.options ?? []).entries()) {
      if (held && !option.safeParse(held.value).success) continue;
      const inside = defOf(option);
      const said = Object.values(inside.shape ?? {}).flatMap((one) =>
        defOf(one).type === 'literal' ? (defOf(one).values ?? []) : [],
      );
      yield* free(option, said.length > 0 ? `${path}<${said}>` : `${path}|${i}`, held, wanted);
    }
  } else if (def.type === 'nullable' || def.type === 'optional')
    yield* free(def.innerType, path, held, wanted);
  else if (def.type === 'pipe') yield* free(def.out, path, held, wanted);
  else if (!['literal', 'enum', 'number', 'boolean', 'null', 'tuple'].includes(def.type))
    throw new Error(`${path}: ${def.type}`);
}
const letters = (rank: number) => `mot${String.fromCharCode(97 + Math.floor(rank / 26), 97 + (rank % 26))}`;
/** A different word in each free text, and those that the model still says. */
function survivorsOf(more: string) {
  const definition = every();
  const words = new Map<string, string>();
  const places = free(definitionSchema, '', { value: definition, set() {} });
  for (const { path, set } of [...places]) {
    if (TECHNICAL.includes(path)) continue;
    const word = letters(words.size);
    words.set(word, path);
    set?.(`${word}${more}`);
  }
  const model = modelOf(parseDefinition(definition), ['entity', 'period', 'layers']);
  expect(parseDefinition(model)).toEqual(model);
  const said = JSON.stringify(model);
  return { model, left: [...words].filter(([word]) => said.includes(word)) };
}

test('each free text of the schema is tried here: a new one has to be', () => {
  const tried = new Set(
    [...free(definitionSchema, '', { value: every(), set() {} })].map(({ path }) => path),
  );
  const all = [...free(definitionSchema, '')].map(({ path }) => path);
  expect(all.length).toBeGreaterThan(30);
  expect(all.filter((path) => !tried.has(path))).toEqual([]);
  expect([...free(symbolSchema, '')]).toEqual([]);
});
test('a text with a pattern is named here: a pattern may let a sentence through', () => {
  const patterned = [...free(definitionSchema, '', undefined, false)].map(({ path }) => path);
  expect(
    [...new Set(patterned.map((path) => path.replace(/^pages\[\]\.blocks\[\]<\w+>/, 'block')))].sort(),
  ).toEqual(PATTERNED);
});
test('a free text is removed, or shown to the person', () => {
  const { model, left } = survivorsOf('');
  const shown = keptTexts(model, null).map(({ text }) => text);
  expect(left.filter(([word]) => !shown.includes(word))).toEqual([]);
  expect(shown).toHaveLength(left.length);
});
test('with a figure, few are left, and each is told as such', () => {
  const { model, left } = survivorsOf(' 4521');
  expect(keptTexts(model, null)).toEqual(
    expect.arrayContaining(left.map(([word]) => ({ text: `${word} 4521`, alert: 'figure' }))),
  );
  expect(left.map(([, path]) => path).sort()).toEqual([
    'mentions.note',
    'pages[].blocks[]<map>.layers[].key',
    'pages[].blocks[]<map>.layers[].style.spec.unit',
    'pages[].blocks[]<text>.text[].runs[].text',
    'tables[].columns[].name',
    'tables[].name',
  ]);
});
test('the name of the place is told, whatever its case and its accents', () => {
  const definition = { ...every(), title: { mode: 'locked' as const, text: "L'atelier d'EMERAUDE" } };
  const model = modelOf(definition, ['entity', 'period']);
  const first = (name: string | null) => keptTexts(model, name)[0];
  expect(first('Émeraude')).toEqual({ text: "L'atelier d'EMERAUDE", alert: 'name' });
  expect(first(null)).toEqual({ text: "L'atelier d'EMERAUDE", alert: null });
  // Once each.
  expect(keptTexts(model, null).filter(({ text }) => text === 'x')).toHaveLength(1);
});
