import {
  bounded,
  hexColorSchema,
  idSchema,
  isoDateSchema,
  MAX_DEFINITION_VALUES,
  rectSchema,
  refSchema,
  rotationSchema,
} from './common.ts';
import {
  columnSchema,
  dataBindingSchema,
  dataRequestSchema,
  entitySchema,
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  ownBindingSchema,
  ownRef,
  periodSchema,
} from './data.ts';
import { formatIdSchema } from './format.ts';
import type { Indicator } from './indicator.ts';
import { mapContentSchema } from './map.ts';
import { indicatorOfOwn } from './own.ts';
import { richTextSchema, textRoleSchema } from './text.ts';
import { z } from './zod.ts';

// In browsers and in Node alike, but in none of the types that this package may use.
declare const URL: new (url: string) => { username: string; password: string };

// Any added, changed or removed field raises this number and adds a migration: an older version of the
// application then answers `too-recent` instead of `invalid`, and leaves the work untouched.
export const SCHEMA_VERSION = 5;

export const slotIdSchema = z.enum(['banner', 'hero', 'main', 'side', 'footer']);
export type SlotId = z.infer<typeof slotIdSchema>;

export const densitySchema = z.enum(['airy', 'standard', 'dense']);
export type Density = z.infer<typeof densitySchema>;

export const placementSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('grid'),
    slot: slotIdSchema,
    // Rank in the slot. Ties are broken by the position in `blocks`.
    order: z.int().min(0).max(999),
    // Null: chosen by the layout engine.
    span: z.strictObject({ cols: z.int().min(1).max(12), rows: z.int().min(1).max(24) }).nullable(),
  }),
  z.strictObject({
    mode: z.literal('free'),
    rect: rectSchema,
    rotation: rotationSchema,
    z: z.int().min(0).max(999),
    // The slot of the grid that it left, and the density that the page had then: they say how large it is written.
    // Null: it never was there, and is written as in the main slot.
    slot: slotIdSchema.nullable(),
    density: densitySchema.nullable(),
  }),
]);
export type Placement = z.infer<typeof placementSchema>;

const base = {
  id: idSchema,
  // auto: rewritten at each refresh. locked: edited by hand, kept as is.
  mode: z.enum(['auto', 'locked']),
  placement: placementSchema,
  // Text alternative. Null: written by the application from the content.
  alt: z.string().min(1).max(1000).nullable(),
  // The blocks of a page that say the same one move together. There is no group in a group.
  group: idSchema.nullable(),
};

export const chartKindSchema = z.enum([
  'bar',
  'grouped-bar',
  'stacked-bar-100',
  'line',
  'area',
  'donut',
  'histogram',
  'lollipop',
  'dumbbell',
  'ranking',
  'reference-bar',
  'bullet',
  'stacked-area',
  'slope',
  'timeline',
  'waffle',
  'pictograms',
  'box-plot',
  'pyramid',
  'scatter',
  'bubble',
  'heatmap',
  'schematic-map',
  'locator-map',
]);
export type ChartKind = z.infer<typeof chartKindSchema>;

const targetSchema = z.strictObject({ value: z.number(), label: z.string().min(1).max(80) }).nullable();

export const chartOptionsSchema = z.strictObject({
  // Key of a point: in the accent colour, the others in grey.
  highlight: z.string().min(1).max(200).nullable(),
  annotations: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('line'),
          at: z.union([z.literal('mean'), z.number()]),
          label: z.string().max(80),
        }),
        z.strictObject({
          kind: z.literal('band'),
          at: z.union([
            z.literal('previous'),
            z
              .strictObject({ from: z.number(), to: z.number() })
              .refine(({ from, to }) => from <= to, { error: 'from the lowest to the highest' }),
          ]),
          label: z.string().max(80),
        }),
        // Between two periods: a change of method, an opening.
        z.strictObject({
          kind: z.literal('event'),
          key: z.string().max(40),
          label: z.string().min(1).max(80),
        }),
        z.strictObject({ kind: z.literal('callout'), key: z.string().max(200), label: z.string().max(120) }),
      ]),
    )
    .max(8),
  target: targetSchema,
  // One panel for each series, with shared scales.
  multiples: z.boolean(),
  icon: idSchema.nullable(),
  // Null: chosen from the values, or written from the unit.
  axis: z
    .strictObject({
      from: z.number().nullable(),
      to: z.number().nullable(),
      title: z.string().max(80).nullable(),
    })
    .refine(({ from, to }) => from === null || to === null || from < to, {
      error: 'from the lowest to the highest',
    }),
  labels: z.enum(['auto', 'all', 'none']),
});
export type ChartOptions = z.infer<typeof chartOptionsSchema>;
// A new object each time: definitions are changed in place by recipes.
export const neutralOptions = (): ChartOptions => ({
  highlight: null,
  annotations: [],
  target: null,
  multiples: false,
  icon: null,
  axis: { from: null, to: null, title: null },
  labels: 'auto',
});

// Null: a colour of the theme.
export const paintSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('solid'), color: hexColorSchema.nullable() }),
  z.strictObject({
    kind: z.literal('pattern'),
    pattern: z.enum(['lines', 'dots']),
    color: hexColorSchema.nullable(),
  }),
  z.strictObject({
    kind: z.literal('gradient'),
    from: hexColorSchema.nullable(),
    to: hexColorSchema.nullable(),
    direction: z.enum(['down', 'right']),
  }),
]);
export type Paint = z.infer<typeof paintSchema>;

export const MAX_TABLES = 10;
export const MAX_TABLES_LENGTH = 300_000;
/**
 * Of a page. The editor and the service refuse one more. Not the schema: what has more must still open.
 * No other limit for a document: 16 maps on 4 pages, two exports at once, take 1058 of the 1536 MB of the renderer.
 * The weight of the request bounds them, not their number.
 */
export const MAX_MAPS = 4;
// Of the drawings of all the layers, as JSON: some hundred styles of seven classes.
const MAX_RENDERERS_LENGTH = 200_000;
// Entered by hand: the only data allowed in a definition. Its source and its date are required.
export const typedTableSchema = z.strictObject({
  id: idSchema,
  name: z.string().min(1).max(200),
  columns: z
    .array(z.strictObject({ name: z.string().min(1).max(80), kind: z.enum(['text', 'number']) }))
    .min(1)
    .max(MAX_TABLE_COLUMNS),
  rows: z
    .array(z.array(z.union([z.string().max(500), z.number(), z.null()])).max(MAX_TABLE_COLUMNS))
    .max(MAX_TABLE_ROWS),
  source: z.string().min(1).max(500),
  date: isoDateSchema,
});
export type TypedTable = z.infer<typeof typedTableSchema>;

// Of the whole image, from 0 to 1. Decimals do not add up exactly.
const MAX_EDGE = 1 + 1e-9;
const cropSchema = z
  .strictObject({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .refine(({ x, y, width, height }) => x + width <= MAX_EDGE && y + height <= MAX_EDGE, {
    error: 'outside the image',
  });

export const blockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...base,
    type: z.literal('text'),
    role: textRoleSchema,
    text: richTextSchema,
  }),
  z.strictObject({
    ...base,
    type: z.literal('kpi'),
    kind: z.enum(['figure', 'sparkline', 'gauge', 'progress']),
    target: targetSchema,
    data: dataBindingSchema,
    label: z.string().max(200).nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal('chart'),
    kind: chartKindSchema,
    data: dataBindingSchema,
    options: chartOptionsSchema,
    title: z.string().max(200).nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal('map'),
    ...mapContentSchema.shape,
  }),
  z.strictObject({
    ...base,
    type: z.literal('table'),
    title: z.string().max(200).nullable(),
    data: z.discriminatedUnion('from', [
      z.strictObject({ from: z.literal('catalogue'), request: dataRequestSchema }),
      z.strictObject({
        from: z.literal('table'),
        table: idSchema,
        columns: z.array(columnSchema).min(1).max(MAX_TABLE_COLUMNS),
      }),
      ownBindingSchema,
    ]),
    decor: z.strictObject({
      bars: z.boolean(),
      arrows: z.boolean(),
      heat: z.boolean(),
      sparkline: z.boolean(),
    }),
  }),
  z.strictObject({
    ...base,
    type: z.literal('pictogram'),
    icon: idSchema,
    tint: z.enum(['text', 'muted', 'primary', 'accent']),
  }),
  z.strictObject({
    ...base,
    type: z.literal('image'),
    // Null: not chosen yet.
    asset: idSchema.nullable(),
    crop: cropSchema,
    tone: z.enum(['original', 'monochrome']),
  }),
  z.strictObject({
    ...base,
    type: z.literal('shape'),
    shape: z.enum(['rectangle', 'frame', 'line', 'arrow']),
    paint: paintSchema,
  }),
  z.strictObject({
    ...base,
    type: z.literal('qr'),
    // Printed for anyone to scan: never a password, nor anything but a page.
    url: z
      .url({ protocol: /^https?$/, abort: true })
      .max(500)
      .refine(
        (url) => {
          const { username, password } = new URL(url);
          return !username && !password;
        },
        { error: 'an address without credentials' },
      ),
  }),
]);
export type Block = z.infer<typeof blockSchema>;
export type BlockType = Block['type'];
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;

export const pageSchema = z.strictObject({
  id: idSchema,
  // In millimetres. Null: that of the template and of the format. At the most, twelve columns still fit on an A4 page.
  grid: z.strictObject({ margin: z.number().min(5).max(30), gutter: z.number().min(1).max(10) }).nullable(),
  blocks: z.array(blockSchema).max(200),
});
export type Page = z.infer<typeof pageSchema>;

export const MAX_PAGES = 4;

export const definitionSchema = bounded(
  z
    .strictObject({
      schemaVersion: z.literal(SCHEMA_VERSION),
      title: z.strictObject({ mode: z.enum(['auto', 'locked']), text: z.string().min(1).max(200) }),
      parameters: z.strictObject({
        // How the page looks. `subject` is what it is about, chosen in the catalogue of indicators (2.2).
        theme: refSchema,
        subject: idSchema.nullable(),
        entity: entitySchema.nullable(),
        period: periodSchema,
        format: formatIdSchema,
      }),
      mentions: z.strictObject({
        // An identifier of the configuration, `default` for its own choice, or null for none.
        licence: idSchema.nullable(),
        note: z.string().max(500).nullable(),
      }),
      template: z.strictObject({ ref: refSchema, density: z.union([z.literal('auto'), densitySchema]) }),
      tables: z.array(typedTableSchema).max(MAX_TABLES),
      pages: z.array(pageSchema).min(1).max(MAX_PAGES),
      refresh: z.strictObject({ every: z.enum(['month', 'quarter', 'half-year', 'year']).nullable() }),
      export: z.strictObject({
        formats: z
          .array(z.enum(['pdf', 'png', 'svg']))
          .min(1)
          .max(3)
          .refine((formats) => new Set(formats).size === formats.length, { error: 'duplicate format' }),
        profile: z.enum(['standard', 'printer']),
        bleed: z.number().min(0).max(10),
      }),
    })
    .superRefine((definition, context) => {
      const refuse = (message: string, path: (string | number)[]) =>
        context.addIssue({ code: 'custom', message, path });
      const tables = new Map<string, TypedTable>();
      let length = 0;
      definition.tables.forEach((table, t) => {
        if (tables.has(table.id)) refuse('duplicate table id', ['tables', t, 'id']);
        tables.set(table.id, table);
        table.rows.forEach((row, r) => {
          for (const cell of row) if (cell !== null) length += String(cell).length;
          const valid =
            row.length === table.columns.length &&
            row.every(
              (cell, c) =>
                cell === null || typeof cell === (table.columns[c]?.kind === 'number' ? 'number' : 'string'),
            );
          if (!valid) refuse('row does not match the columns', ['tables', t, 'rows', r]);
        });
      });
      if (length > MAX_TABLES_LENGTH) refuse('the tables are too long', ['tables']);
      const seen = new Set<string>();
      const pageIds = new Set<string>();
      let hasSummary = false;
      let drawn = 0;
      definition.pages.forEach((page, p) => {
        if (pageIds.has(page.id)) refuse('duplicate page id', ['pages', p, 'id']);
        pageIds.add(page.id);
        const maps = page.blocks.filter((block) => block.type === 'map');
        page.blocks.forEach((block, b) => {
          const path = ['pages', p, 'blocks', b];
          if (seen.has(block.id)) refuse('duplicate block id', [...path, 'id']);
          seen.add(block.id);
          if (block.type === 'text' && (block.role === 'summary' || block.role === 'method')) {
            const at = [...path, 'role'];
            if (block.mode === 'locked') refuse('only written by the application', at);
            if (block.role === 'summary' && hasSummary) refuse('another summary', at);
            hasSummary ||= block.role === 'summary';
          }
          if (block.type === 'map') {
            const { link } = block;
            // Never a chain: each map is linked to one that stands by itself.
            if (link && !maps.some((map) => map !== block && map.id === link.block && !map.link))
              refuse('not another map that is linked to none', [...path, 'link', 'block']);
            block.layers.forEach(({ style }, l) => {
              const before = drawn;
              if (style) drawn += JSON.stringify(style.renderer).length;
              if (before <= MAX_RENDERERS_LENGTH && drawn > MAX_RENDERERS_LENGTH)
                refuse('the drawings of the layers are too long', [
                  ...path,
                  'layers',
                  l,
                  'style',
                  'renderer',
                ]);
            });
          }
          if (!('data' in block)) return;
          if (block.data.from === 'own') {
            // Under another name, it could pass for that of another block.
            if (block.data.request.indicator !== ownRef(block.id))
              refuse('not its own indicator', [...path, 'data', 'request', 'indicator']);
          }
          if (block.data.from !== 'table') return;
          const { data } = block;
          const table = tables.get(data.table);
          if (!table) {
            refuse('unknown table', [...path, 'data', 'table']);
            return;
          }
          for (const [key, ranks] of Object.entries(data))
            [ranks].flat().forEach((rank, i, all) => {
              const at = [...path, 'data', key, ...(Array.isArray(ranks) ? [i] : [])];
              if (typeof rank === 'number' && rank >= table.columns.length) refuse('unknown column', at);
              else if (all.indexOf(rank) < i) refuse('duplicate column', at);
            });
        });
      });
    }),
  MAX_DEFINITION_VALUES,
);
export type Definition = z.infer<typeof definitionSchema>;

/** The first one by default. `index` is one of its pages. */
export const pageOf = (definition: Definition, index = 0): Page => definition.pages[index] as Page;

/** The first block with a statistic of its author, and its place. Whoever judges only the catalogue must refuse it. */
export function ownIn({ pages }: Definition): { block: string; path: string } | null {
  for (const [p, { blocks }] of pages.entries())
    for (const [b, block] of blocks.entries())
      if ('data' in block && block.data.from === 'own')
        return { block: block.id, path: `/pages/${p}/blocks/${b}/data` };
  return null;
}

/** The indicators that the authors of its blocks wrote. */
export const ownIndicatorsOf = ({ pages }: Definition): Indicator[] =>
  pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) =>
      'data' in block && block.data.from === 'own'
        ? [indicatorOfOwn(block.data.request.indicator, block.data.indicator)]
        : [],
    ),
  );

/** Gives another identifier to a block, and to the indicator that it holds. */
export function rename(block: Block, id: string): void {
  block.id = id;
  if ('data' in block && block.data.from === 'own') block.data.request.indicator = ownRef(id);
}

export function newDefinition(
  pageId: string,
  format: Definition['parameters']['format'] = 'a4-portrait',
): Definition {
  return {
    schemaVersion: SCHEMA_VERSION,
    title: { mode: 'auto', text: 'Sans titre' },
    parameters: {
      theme: 'default@1',
      subject: null,
      entity: null,
      period: { kind: 'last-complete', unit: 'year' },
      format,
    },
    mentions: { licence: 'default', note: null },
    template: { ref: 'grid@2', density: 'auto' },
    tables: [],
    pages: [{ id: pageId, grid: null, blocks: [] }],
    refresh: { every: null },
    export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
  };
}
