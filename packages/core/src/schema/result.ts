import { idSchema, isoDateSchema, refSchema } from './common.ts';
import { compareSchema, timeUnitSchema } from './data.ts';
import { z } from './zod.ts';
import { MAX_ZONES } from './zones.ts';

// Only its types reach the application: in a file of its own, the schema weighs nothing there.
export const dataPointSchema = z.strictObject({
  key: z.string(),
  label: z.string(),
  // Several groups that share one value, `key` being the first of them: too few rows to show them apart.
  members: z.array(z.string()).min(2).optional(),
  value: z.number().nullable(),
  previous: z.number().nullable().optional(),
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
});
export type DataPoint = z.infer<typeof dataPointSchema>;

// Every zone of a map, and the rows without a zone.
const pointsSchema = z.array(dataPointSchema).max(MAX_ZONES + 1);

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
    // What it is compared with. A period under way is compared with as many days, not with a whole one.
    previousPeriod: z.strictObject({ from: isoDateSchema, to: isoDateSchema }).optional(),
    points: pointsSchema,
    total: z.number().nullable(),
    // Under its threshold, the whole page has too few rows: `total` is then null, and there is no point.
    totalMasked: z.literal(true).optional(),
    previousTotal: z.number().nullable().optional(),
    // The period asked is not over.
    provisional: z.literal(true).optional(),
    // Zones without a code, which are no point: the total counts them.
    uncodedZones: z.int().positive().optional(),
    // Which rows it counts, in words that its name holds too. Absent: all of them.
    filter: z.string().optional(),
    // How many groups « Autres » holds. Absent with a threshold: with their sum, it could give a small value away.
    foldedGroups: z.int().positive().optional(),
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
      .array(z.strictObject({ key: z.string(), label: z.string(), points: pointsSchema }))
      .max(12)
      .optional(),
    source: z.strictObject({
      label: z.string(),
      updatedAt: z.iso.datetime().nullable(),
      queriedAt: z.iso.datetime(),
    }),
  })
  .refine((result) => !result.totalMasked || (result.total === null && result.points.length === 0), {
    error: 'a masked total must be null, without any point',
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
