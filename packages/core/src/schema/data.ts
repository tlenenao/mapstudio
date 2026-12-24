import { idSchema, isoDateSchema, refSchema } from './common.ts';
import { z } from './zod.ts';

export const timeUnitSchema = z.enum(['year', 'quarter', 'month']);
export type TimeUnit = z.infer<typeof timeUnitSchema>;

export const periodSchema = z.discriminatedUnion('kind', [
  // The last period entirely in the past, resolved again each time the definition is opened.
  z.strictObject({ kind: z.literal('last-complete'), unit: timeUnitSchema }),
  z.strictObject({ kind: z.literal('last-months'), count: z.int().min(1).max(120) }),
  z.strictObject({ kind: z.literal('year'), year: z.int().min(1900).max(2200) }),
  // Both days included.
  z
    .strictObject({ kind: z.literal('between'), from: isoDateSchema, to: isoDateSchema })
    .refine((period) => period.from <= period.to, { error: 'from must not be after to' })
    .refine((period) => period.from >= '1900-01-01' && period.to <= '2200-12-31', {
      error: 'years must be from 1900 to 2200',
    }),
]);
export type Period = z.infer<typeof periodSchema>;

// A zoning is declared by configuration; `level` is its identifier, never a geographic name of the code.
export const entitySchema = z.strictObject({ level: idSchema, code: z.string().min(1).max(40) });
export type Entity = z.infer<typeof entitySchema>;

export const groupBySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('none') }),
  // `limit` counts the "Autres" group.
  z.strictObject({ kind: z.literal('dimension'), dimension: idSchema, limit: z.int().min(2).max(50) }),
  z.strictObject({ kind: z.literal('time'), unit: timeUnitSchema }),
]);
export type GroupBy = z.infer<typeof groupBySchema>;

export const compareSchema = z.enum(['none', 'previous-period', 'previous-year']);
export type Compare = z.infer<typeof compareSchema>;

export const splitBySchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('dimension'), dimension: idSchema, limit: z.int().min(2).max(12) }),
  z.strictObject({ kind: z.literal('time'), unit: timeUnitSchema }),
]);
export type SplitBy = z.infer<typeof splitBySchema>;

export const dataRequestSchema = z
  .strictObject({
    indicator: refSchema,
    groupBy: groupBySchema,
    compare: compareSchema,
    // Present: it wins over the parameter of the whole infographic. Absent: that parameter applies.
    period: periodSchema.optional(),
    entity: entitySchema.nullable().optional(),
    // A second grouping: one series for each of its values.
    splitBy: splitBySchema.nullable(),
    // Other indicators, for the same groups.
    with: z.array(refSchema).max(2),
    // One of the references of the indicator.
    reference: idSchema.nullable(),
    // One of the denominators of the zoning.
    normaliseBy: idSchema.nullable(),
    // The spread of the values of each group, for a box plot.
    spread: z.boolean(),
  })
  .refine(({ splitBy, groupBy, spread }) => !splitBy || (groupBy.kind !== 'none' && !spread), {
    error: 'splitBy needs a grouping, without spread',
  });
export type DataRequest = z.infer<typeof dataRequestSchema>;
// What a request without any of these says. A new object each time: definitions are changed in place by recipes.
export const neutralRequest = (): Pick<
  DataRequest,
  'splitBy' | 'with' | 'reference' | 'normaliseBy' | 'spread'
> => ({ splitBy: null, with: [], reference: null, normaliseBy: null, spread: false });

export const MAX_TABLE_ROWS = 500;
export const MAX_TABLE_COLUMNS = 20;
// Rank of a column of a typed table.
export const columnSchema = z
  .int()
  .min(0)
  .max(MAX_TABLE_COLUMNS - 1, { abort: true });
// Where the values of a block come from. `BlockData` is already the state of a request, in the application.
export const dataBindingSchema = z.discriminatedUnion('from', [
  z.strictObject({ from: z.literal('catalogue'), request: dataRequestSchema }),
  z.strictObject({
    from: z.literal('table'),
    table: idSchema,
    label: columnSchema,
    value: columnSchema,
    previous: columnSchema.nullable(),
    with: z.array(columnSchema).max(2),
  }),
]);
export type DataBinding = z.infer<typeof dataBindingSchema>;

export const dataPointSchema = z
  .strictObject({
    key: z.string(),
    label: z.string(),
    value: z.number().nullable(),
    previous: z.number().nullable().optional(),
    // Hidden by the disclosure threshold of the indicator. `value` and `previous` are then null.
    masked: z.literal(true).optional(),
    // `previous` alone is hidden. Null without this: nothing to compare with.
    previousMasked: z.literal(true).optional(),
    spread: z
      .strictObject({
        low: z.number(),
        q1: z.number(),
        median: z.number(),
        q3: z.number(),
        high: z.number(),
      })
      .refine(({ low, q1, median, q3, high }) => low <= q1 && q1 <= median && median <= q3 && q3 <= high, {
        error: 'a spread goes from low to high',
      })
      .optional(),
  })
  .refine((point) => !point.masked || (point.value === null && point.previous == null && !point.spread), {
    error: 'a masked value must be null',
  })
  .refine((point) => !point.previousMasked || point.previous == null, {
    error: 'a masked value must be null',
  });
export type DataPoint = z.infer<typeof dataPointSchema>;

// Aggregated values only, never a row of a layer.
export const dataResultSchema = z
  .strictObject({
    indicator: refSchema,
    name: z.string(),
    unit: z.string(),
    decimals: z.int().min(0).max(6),
    additivity: z.enum(['sum', 'ratio', 'none']),
    direction: z.enum(['up-is-good', 'down-is-good', 'neutral']),
    // Days, both included, in the configured time zone. Null: the indicator has no date.
    period: z.strictObject({ from: isoDateSchema, to: isoDateSchema }).nullable(),
    // What the points are, for descriptions: nothing, consecutive periods in order, or the values of a dimension.
    grouping: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('none') }),
      z.strictObject({ kind: z.literal('time'), unit: timeUnitSchema }),
      z.strictObject({ kind: z.literal('dimension'), dimension: idSchema, name: z.string() }),
    ]),
    compare: compareSchema,
    points: z.array(dataPointSchema).max(1000),
    total: z.number().nullable(),
    // As for a point: `total` is then null.
    totalMasked: z.literal(true).optional(),
    previousTotal: z.number().nullable().optional(),
    previousTotalMasked: z.literal(true).optional(),
    // The period asked is not over.
    provisional: z.literal(true).optional(),
    // From a typed table: `indicator` is then `typed@1`.
    typed: z.literal(true).optional(),
    split: z
      .discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('dimension'), dimension: idSchema, name: z.string() }),
        z.strictObject({ kind: z.literal('time'), unit: timeUnitSchema }),
      ])
      .optional(),
    // Each with the same keys as `points`, in the same order.
    series: z
      .array(
        z.strictObject({ key: z.string(), label: z.string(), points: z.array(dataPointSchema).max(1000) }),
      )
      .max(12)
      .optional(),
    source: z.strictObject({
      label: z.string(),
      updatedAt: z.iso.datetime().nullable(),
      queriedAt: z.iso.datetime(),
    }),
  })
  .refine((result) => !result.totalMasked || result.total === null, { error: 'a masked total must be null' })
  .refine((result) => !result.previousTotalMasked || result.previousTotal == null, {
    error: 'a masked total must be null',
  })
  .refine(
    ({ points, series }) =>
      !series?.some(
        (one) =>
          one.points.length !== points.length || one.points.some(({ key }, i) => key !== points[i]?.key),
      ),
    { error: 'a series must have the keys of the points' },
  );
export type DataResult = z.infer<typeof dataResultSchema>;
