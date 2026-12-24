import {
  bounded,
  hexColorSchema,
  idSchema,
  isoDateSchema,
  rectSchema,
  refSchema,
  rotationSchema,
} from './common.ts';
import { dataRequestSchema, entitySchema, periodSchema } from './data.ts';
import { formatIdSchema } from './format.ts';
import { richTextSchema } from './text.ts';
import { z } from './zod.ts';

// Any added, changed or removed field raises this number and adds a migration: an older version of the
// application then answers `too-recent` instead of `invalid`, and leaves the work untouched.
export const SCHEMA_VERSION = 1;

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
};

export const chartKindSchema = z.enum([
  'bar',
  'grouped-bar',
  'stacked-bar-100',
  'line',
  'area',
  'donut',
  'histogram',
]);
export type ChartKind = z.infer<typeof chartKindSchema>;

export const MAX_TABLE_ROWS = 500;
export const MAX_TABLE_COLUMNS = 20;

export const blockSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...base,
    type: z.literal('text'),
    role: z.enum(['title', 'subtitle', 'body', 'sources']),
    text: richTextSchema,
  }),
  z.strictObject({
    ...base,
    type: z.literal('kpi'),
    data: dataRequestSchema,
    label: z.string().max(200).nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal('chart'),
    kind: chartKindSchema,
    data: dataRequestSchema,
    title: z.string().max(200).nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal('map'),
    // Item identifier of the web map in the target Portal.
    webmap: z
      .string()
      .regex(/^[0-9a-f]{32}$/)
      .nullable(),
    style: refSchema.nullable(),
    extent: z.union([
      z.literal('auto'),
      z.strictObject({
        x: z.number(),
        y: z.number(),
        wkid: z.int().positive(),
        scale: z.number().positive(),
      }),
    ]),
  }),
  z.strictObject({
    ...base,
    type: z.literal('table'),
    title: z.string().max(200).nullable(),
    // Entered by hand: the only data allowed in a definition. Its source and its date are required.
    columns: z
      .array(z.strictObject({ name: z.string().min(1).max(80), kind: z.enum(['text', 'number']) }))
      .min(1)
      .max(MAX_TABLE_COLUMNS),
    rows: z
      .array(z.array(z.union([z.string().max(500), z.number(), z.null()])).max(MAX_TABLE_COLUMNS))
      .max(MAX_TABLE_ROWS),
    source: z.string().min(1).max(500),
    date: isoDateSchema,
  }),
  z.strictObject({ ...base, type: z.literal('pictogram'), icon: refSchema }),
  z.strictObject({ ...base, type: z.literal('image'), asset: idSchema }),
  z.strictObject({
    ...base,
    type: z.literal('shape'),
    shape: z.enum(['rectangle', 'line']),
    fill: hexColorSchema.nullable(),
  }),
]);
export type Block = z.infer<typeof blockSchema>;
export type BlockType = Block['type'];
export type BlockOf<T extends BlockType> = Extract<Block, { type: T }>;

export const pageSchema = z.strictObject({ id: idSchema, blocks: z.array(blockSchema).max(200) });
export type Page = z.infer<typeof pageSchema>;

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
      template: z.strictObject({ ref: refSchema, density: z.union([z.literal('auto'), densitySchema]) }),
      // Exactly one page until multi-page documents exist.
      pages: z.array(pageSchema).length(1),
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
      const seen = new Set<string>();
      definition.pages.forEach((page, p) => {
        page.blocks.forEach((block, b) => {
          const path = ['pages', p, 'blocks', b];
          if (seen.has(block.id))
            context.addIssue({ code: 'custom', message: 'duplicate block id', path: [...path, 'id'] });
          seen.add(block.id);
          if (block.type !== 'table') return;
          block.rows.forEach((row, r) => {
            const valid =
              row.length === block.columns.length &&
              row.every(
                (cell, c) =>
                  cell === null ||
                  typeof cell === (block.columns[c]?.kind === 'number' ? 'number' : 'string'),
              );
            if (!valid)
              context.addIssue({
                code: 'custom',
                message: 'row does not match the columns',
                path: [...path, 'rows', r],
              });
          });
        });
      });
    }),
);
export type Definition = z.infer<typeof definitionSchema>;

export const pageOf = (definition: Definition): Page => definition.pages[0] as Page;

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
    template: { ref: 'grid@1', density: 'auto' },
    pages: [{ id: pageId, blocks: [] }],
    refresh: { every: null },
    export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
  };
}
