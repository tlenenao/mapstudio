import { hexColorSchema } from './common.ts';
import { fieldSchema } from './indicator.ts';
import { z } from './zod.ts';

export const styleTypeSchema = z.enum([
  'single',
  'categories',
  'classes',
  'gradient',
  'size',
  'color-size',
  'dot-density',
  'heatmap',
]);
export type StyleType = z.infer<typeof styleTypeSchema>;
export const classMethodSchema = z.enum([
  'natural-breaks',
  'equal-interval',
  'quantile',
  'standard-deviation',
  'manual',
]);
export type ClassMethod = z.infer<typeof classMethodSchema>;

export const MAX_CLASSES = 7;
// Entries of a legend: the values, or nine of them and the others.
export const MAX_CATEGORIES = 10;

// A diverging palette cannot exist without its centre: the rule is in the type.
export const paletteSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sequential'), reversed: z.boolean() }),
  z.strictObject({ kind: z.literal('diverging'), reversed: z.boolean(), center: z.number() }),
  z.strictObject({ kind: z.literal('series') }),
  z.strictObject({ kind: z.literal('custom'), colors: z.array(hexColorSchema).min(1).max(MAX_CATEGORIES) }),
]);
export type Palette = z.infer<typeof paletteSchema>;

const points = z.number().min(0.25).max(100);
// Denominators: 1:`min` is the closest. Null: no limit.
const scalesSchema = z
  .strictObject({ min: z.number().positive().nullable(), max: z.number().positive().nullable() })
  .refine(({ min, max }) => min === null || max === null || min <= max, {
    error: 'from the lowest to the highest',
  });

// What the author wants. The drawing that comes out of it is a renderer.
export const styleSpecSchema = z
  .strictObject({
    type: styleTypeSchema,
    // Null for `single`, always, and for a `heatmap` where every point weighs the same.
    field: fieldSchema.nullable(),
    // The colour of `color-size`, and of no other. `field` gives the size.
    second: fieldSchema.nullable(),
    normalise: z
      .discriminatedUnion('by', [
        z.strictObject({ by: z.literal('field'), field: fieldSchema }),
        z.strictObject({ by: z.literal('total') }),
      ])
      .nullable(),
    method: classMethodSchema,
    classes: z.int().min(2).max(MAX_CLASSES),
    // Between the classes, for `manual` only: one less than the classes, in increasing order.
    limits: z
      .array(z.number())
      .max(MAX_CLASSES - 1)
      .nullable(),
    // `recompute`: at each refresh of the data. `fixed`: two editions stay comparable.
    breaks: z.enum(['fixed', 'recompute']),
    palette: paletteSchema,
    opacity: z.number().min(0).max(1),
    // Points.
    size: z
      .strictObject({ min: points, max: points })
      .refine(({ min, max }) => min <= max, { error: 'from the smallest to the largest' }),
    // `color` null: chosen from the theme.
    outline: z.strictObject({ color: hexColorSchema.nullable(), width: points }).nullable(),
    scales: scalesSchema,
    // Of the legend. Null: from the layer or the catalogue.
    title: z.string().min(1).max(120).nullable(),
    unit: z.string().max(40).nullable(),
  })
  .superRefine(({ type, field, second, method, classes, limits }, context) => {
    const refuse = (message: string, path: string) =>
      context.addIssue({ code: 'custom', message, path: [path] });
    if (type === 'single' && field !== null) refuse('one symbol reads no field', 'field');
    if (type !== 'single' && type !== 'heatmap' && field === null) refuse('a field is needed', 'field');
    if ((type === 'color-size') !== (second !== null)) refuse('for color-size, and only for it', 'second');
    if ((method === 'manual') !== (limits !== null)) refuse('for manual, and only for it', 'limits');
    else if (limits && limits.length !== classes - 1) refuse('one less than the classes', 'limits');
    else if (limits?.some((limit, i) => i > 0 && limit <= (limits[i - 1] as number)))
      refuse('in increasing order', 'limits');
  });
export type StyleSpec = z.infer<typeof styleSpecSchema>;

export const labelSchema = z.strictObject({
  text: z.discriminatedUnion('from', [
    z.strictObject({ from: z.literal('field'), field: fieldSchema }),
    z.strictObject({ from: z.literal('arcade'), expression: z.string().min(1).max(500) }),
  ]),
  // One of `MapSettings.labelFonts`.
  font: z.string().min(1).max(60),
  bold: z.boolean(),
  size: z.number().min(7).max(30),
  color: hexColorSchema,
  halo: z.strictObject({ color: hexColorSchema, width: points }).nullable(),
  placement: z.enum(['auto', 'above', 'center', 'below', 'right']),
  scales: scalesSchema,
  // Never twice for one feature.
  once: z.boolean(),
});
export type Label = z.infer<typeof labelSchema>;
