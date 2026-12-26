import { idSchema } from './common.ts';
import { z } from './zod.ts';

const valuesSchema = z
  .array(z.union([z.string().max(200), z.number()]))
  .min(1)
  .max(50);
// By a dimension of the indicator, never by a field: its values are those that the catalogue lets a reader see.
export const conditionSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('in'), dimension: idSchema, values: valuesSchema }),
  z.strictObject({ op: z.literal('not-in'), dimension: idSchema, values: valuesSchema }),
  z
    .strictObject({ op: z.literal('between'), dimension: idSchema, from: z.number(), to: z.number() })
    .refine(({ from, to }) => from <= to, { error: 'from the lowest to the highest' }),
  z.strictObject({ op: z.literal('empty'), dimension: idSchema }),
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
