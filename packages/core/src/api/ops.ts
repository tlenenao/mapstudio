import { z } from '../schema/zod.ts';

const countSchema = z.int().min(0);
/** What a person with the right `settings` sees of the service. Names of closed lists and numbers: nobody, no title. */
export const opsSchema = z.strictObject({
  // The first day counted, in UTC, and how many there are.
  since: z.iso.date(),
  days: z.int().min(1),
  exports: z.strictObject({ running: countSchema }),
  measures: z.array(
    z.strictObject({
      name: z.string(),
      count: countSchema,
      // In milliseconds. Null: no single one, an A4 page and an A3 page are not given the same time.
      budget: z.int().min(1).nullable(),
      // The share that kept the budget, from 0 to 1. Null: no measure, or no budget.
      within: z.number().min(0).max(1).nullable(),
      // Three out of four took this time at most. Null: no measure, or more than the last of EDGES.
      p75: z.int().min(1).nullable(),
    }),
  ),
  failures: z.array(z.strictObject({ name: z.string(), count: countSchema })),
  databaseBytes: countSchema,
});
export type Ops = z.infer<typeof opsSchema>;
