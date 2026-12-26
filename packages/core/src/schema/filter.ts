import { idSchema, isoDateSchema } from './common.ts';
import { z } from './zod.ts';

const valuesSchema = z
  .array(z.union([z.string().max(200), z.number()]))
  .min(1)
  .max(50);
// Two numbers, or two days, both included.
const boundSchema = z.union([z.number(), isoDateSchema]);
// By a dimension of the indicator, never by a field: its values are those that the catalogue lets a reader see.
export const conditionSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('in'), dimension: idSchema, values: valuesSchema }),
  // A row without a value is none of these: it stays.
  z.strictObject({ op: z.literal('not-in'), dimension: idSchema, values: valuesSchema }),
  z
    .strictObject({ op: z.literal('between'), dimension: idSchema, from: boundSchema, to: boundSchema })
    .refine(({ from, to }) => typeof from === typeof to && from <= to, {
      error: 'from the lowest to the highest',
    }),
  z.strictObject({ op: z.literal('empty'), dimension: idSchema }),
  z.strictObject({ op: z.literal('not-empty'), dimension: idSchema }),
]);
export type Condition = z.infer<typeof conditionSchema>;

const matchSchema = z.enum(['all', 'any']);
/** Which rows a block counts. */
export const filterSchema = z.strictObject({
  match: matchSchema,
  groups: z
    .array(z.strictObject({ match: matchSchema, conditions: z.array(conditionSchema).min(1).max(10) }))
    .min(1)
    .max(5),
});
export type DataFilter = z.infer<typeof filterSchema>;
/** Whether an indicator can be filtered so. Otherwise it must not be computed: it would count every row. */
export const mayFilter = (filter: DataFilter | null, dimensions: readonly { id: string }[]): boolean =>
  !filter ||
  filter.groups.every(({ conditions }) =>
    conditions.every(({ dimension }) => dimensions.some(({ id }) => id === dimension)),
  );
