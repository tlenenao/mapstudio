import { idSchema, isoDateSchema, refSchema } from './common.ts';
import { filterSchema } from './filter.ts';
import { ownIndicatorSchema } from './own.ts';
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

const requestSchema = <T extends z.ZodString>(indicator: T) =>
  z
    .strictObject({
      indicator,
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
      // Fewer rows than those of the indicator. Null: all of them.
      filter: filterSchema.nullable(),
    })
    .refine(({ splitBy, groupBy, spread }) => !splitBy || (groupBy.kind !== 'none' && !spread), {
      error: 'splitBy needs a grouping, without spread',
    });
export const dataRequestSchema = requestSchema(refSchema);
export type DataRequest = z.infer<typeof dataRequestSchema>;
// What a request without any of these says. A new object each time: definitions are changed in place by recipes.
export const neutralRequest = (): Pick<
  DataRequest,
  'splitBy' | 'with' | 'reference' | 'normaliseBy' | 'spread' | 'filter'
> => ({ splitBy: null, with: [], reference: null, normaliseBy: null, spread: false, filter: null });

export const MAX_TABLE_ROWS = 500;
export const MAX_TABLE_COLUMNS = 20;
// Rank of a column of a typed table.
export const columnSchema = z
  .int()
  .min(0)
  .max(MAX_TABLE_COLUMNS - 1, { abort: true });
/**
 * The reference of the statistic that a block holds. No entry of the catalogue can have it, whatever was published
 * before: an identifier has no dot. So nobody takes one for the other.
 */
export const ownRef = (block: string): string => `own.${block}@1`;
const ownRefSchema = z.string().regex(/^own\.[a-z0-9][a-z0-9-]{0,63}@1$/);
/**
 * A statistic of the author, on a layer that the catalogue does not know: its indicator is written here. It always has
 * a threshold, and no condition in SQL: only the person in charge of the catalogue writes one.
 */
export const ownBindingSchema = z.strictObject({
  from: z.literal('own'),
  indicator: ownIndicatorSchema,
  request: requestSchema(ownRefSchema),
});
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
  ownBindingSchema,
]);
export type DataBinding = z.infer<typeof dataBindingSchema>;
