import { idSchema } from './common.ts';
import { z } from './zod.ts';

export const fieldSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]{0,127}$/);
// Written by the person in charge of the data, never by an author or an assistant.
const whereSchema = z.string().min(1).max(2000);

const simpleMeasureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('count'), where: whereSchema.optional() }),
  z.strictObject({ kind: z.literal('sum'), field: fieldSchema, where: whereSchema.optional() }),
  z.strictObject({ kind: z.literal('mean'), field: fieldSchema, where: whereSchema.optional() }),
  z.strictObject({ kind: z.literal('distinct'), field: fieldSchema, where: whereSchema.optional() }),
  z.strictObject({ kind: z.literal('min'), field: fieldSchema, where: whereSchema.optional() }),
  z.strictObject({ kind: z.literal('max'), field: fieldSchema, where: whereSchema.optional() }),
  z.strictObject({ kind: z.literal('stddev'), field: fieldSchema, where: whereSchema.optional() }),
  z.strictObject({
    kind: z.literal('percentile'),
    field: fieldSchema,
    percentile: z.number().gt(0).lt(1),
    where: whereSchema.optional(),
  }),
]);
export type SimpleMeasure = z.infer<typeof simpleMeasureSchema>;

const rateMeasureSchema = z.strictObject({
  kind: z.literal('rate'),
  numerator: simpleMeasureSchema,
  denominator: simpleMeasureSchema,
  // 100 for a percentage, 1000 for a rate per thousand.
  per: z.number().positive(),
});

export const layerSourceSchema = z.strictObject({
  // Neither credentials nor a query: a token could hide there.
  layerUrl: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .regex(/^[^\s?#@\\]+$/),
  label: z.string().min(1).max(200),
});

// The defaults are for the indicators written before these fields.
export const indicatorSchema = z.strictObject({
  id: idSchema,
  version: z.int().min(1).max(999_999),
  name: z.string().min(1).max(120),
  definition: z.string().min(1).max(2000),
  // Null cannot be published.
  subject: idSchema.nullable().default(null),
  // Other words to find it by.
  keywords: z.array(z.string().min(1).max(60)).max(50).default([]),
  icon: idSchema.nullable().default(null),
  updateEvery: z.enum(['day', 'week', 'month', 'quarter', 'year']).nullable().default(null),
  source: layerSourceSchema,
  measure: z.discriminatedUnion('kind', [...simpleMeasureSchema.options, rateMeasureSchema]),
  where: whereSchema.optional(),
  date: z
    .strictObject({
      field: fieldSchema,
      // day: the field holds days, stored at midnight in the time zone of the layer. instant: it holds moments, cut in the configured time zone.
      precision: z.enum(['day', 'instant']),
      // The shortest period for which the data mean something.
      finest: z.enum(['day', 'month', 'quarter', 'year']).default('day'),
    })
    .nullable(),
  // Level of a zoning, then the field that holds the code of the entity.
  entityFields: z.record(idSchema, fieldSchema).refine((fields) => Object.keys(fields).length <= 100, {
    error: 'too many fields of entities',
  }),
  dimensions: z
    .array(
      z.strictObject({
        id: idSchema,
        name: z.string().min(1).max(120),
        field: fieldSchema,
        labelField: fieldSchema.optional(),
        // When its values are the entities of a zoning.
        zoning: idSchema.nullable().default(null),
        // All its values, in the order to show them. Needed to group by it with a threshold.
        values: z
          .array(z.strictObject({ code: z.string().min(1).max(200), label: z.string().min(1).max(120) }))
          .min(1)
          .max(50)
          .refine((values) => new Set(values.map(({ code }) => code.trim())).size === values.length, {
            error: 'duplicate value',
          })
          .optional(),
      }),
    )
    .max(100)
    .refine((dimensions) => new Set(dimensions.map(({ id }) => id)).size === dimensions.length, {
      error: 'duplicate dimension id',
    }),
  // What a value may be compared to. `level`: that of a zoning, or null for everything.
  // `source`: null for the layer of the indicator.
  references: z
    .array(
      z.strictObject({
        id: idSchema,
        label: z.string().min(1).max(120),
        level: idSchema.nullable(),
        source: layerSourceSchema.nullable(),
      }),
    )
    .max(20)
    .refine((references) => new Set(references.map(({ id }) => id)).size === references.length, {
      error: 'duplicate reference id',
    })
    .default([]),
  // How a sentence names it: "les réparations", and whether the verb is plural.
  sentence: z
    .strictObject({ subject: z.string().min(1).max(120), plural: z.boolean() })
    .nullable()
    .default(null),
  unit: z.string().max(40),
  decimals: z.int().min(0).max(6),
  additivity: z.enum(['sum', 'ratio', 'none']),
  direction: z.enum(['up-is-good', 'down-is-good', 'neutral']),
  // From 1 entity up to one less than this, a value is hidden. Zero is shown, so 2 would
  // hide nothing: the only hidden count would be 1. Null: no rule for this indicator.
  disclosureThreshold: z.int().min(3).max(1000).nullable(),
});
export type Indicator = z.infer<typeof indicatorSchema>;
export type Measure = Indicator['measure'];
