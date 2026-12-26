import { idSchema } from './common.ts';
import { fieldSchema, type Indicator, layerSourceSchema } from './indicator.ts';
import { z } from './zod.ts';

const field = { field: fieldSchema };
// Near 0 or 1, a percentile is the value of a single row: the median alone.
const simple = [
  z.strictObject({ kind: z.literal('count') }),
  z.strictObject({ kind: z.literal('sum'), ...field }),
  z.strictObject({ kind: z.literal('mean'), ...field }),
  z.strictObject({ kind: z.literal('distinct'), ...field }),
  z.strictObject({ kind: z.literal('min'), ...field }),
  z.strictObject({ kind: z.literal('max'), ...field }),
  z.strictObject({ kind: z.literal('stddev'), ...field }),
  z.strictObject({ kind: z.literal('percentile'), ...field, percentile: z.literal(0.5) }),
] as const;
const simpleSchema = z.discriminatedUnion('kind', simple);
const isOnce = <T>(items: readonly T[], keyOf: (item: T) => string) =>
  new Set(items.map(keyOf)).size === items.length;

/**
 * What the computation reads of an indicator, and nothing else: no condition in SQL, no other layer, nothing that only
 * the catalogue shows. Not made from `indicatorSchema`: a field added there must be judged before it is allowed here.
 */
export const ownIndicatorSchema = z.strictObject({
  name: z.string().min(1).max(120),
  source: layerSourceSchema,
  measure: z.discriminatedUnion('kind', [
    ...simple,
    z.strictObject({
      kind: z.literal('rate'),
      ...{ numerator: simpleSchema, denominator: simpleSchema, per: z.number().positive() },
    }),
  ]),
  date: z
    .strictObject({
      field: fieldSchema,
      precision: z.enum(['day', 'instant']),
      finest: z.enum(['day', 'month', 'quarter', 'year']),
    })
    .nullable(),
  entityFields: z
    .record(idSchema, fieldSchema)
    .refine((fields) => Object.keys(fields).length <= 100, { error: 'too many fields of entities' }),
  dimensions: z
    .array(
      z.strictObject({
        id: idSchema,
        name: z.string().min(1).max(120),
        field: fieldSchema,
        labelField: fieldSchema.optional(),
        zoning: idSchema.nullable(),
        values: z
          .array(z.strictObject({ code: z.string().min(1).max(200), label: z.string().min(1).max(120) }))
          .min(1)
          .max(50)
          .refine((values) => isOnce(values, ({ code }) => code.trim()), { error: 'duplicate value' })
          .optional(),
      }),
    )
    .max(100)
    .refine((dimensions) => isOnce(dimensions, ({ id }) => id), { error: 'duplicate dimension id' }),
  unit: z.string().max(40),
  decimals: z.int().min(0).max(6),
  additivity: z.enum(['sum', 'ratio', 'none']),
  direction: z.enum(['up-is-good', 'down-is-good', 'neutral']),
  // Never null: nobody but the author judged this layer.
  disclosureThreshold: z.int().min(3).max(1000),
});
export type OwnIndicator = z.infer<typeof ownIndicatorSchema>;

/** As the computation takes it. `ref`: that of `ownRef`. */
export const indicatorOfOwn = (ref: string, own: OwnIndicator): Indicator => ({
  ...own,
  ...{ id: ref.slice(0, ref.indexOf('@')), version: 1, definition: own.name, subject: null, keywords: [] },
  ...{ icon: null, updateEvery: null, references: [], sentence: null },
});
