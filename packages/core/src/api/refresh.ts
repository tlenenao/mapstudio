import { z } from '../schema/zod.ts';
import { uuidSchema } from './envelope.ts';

// Apart from the editions: the library reads this one alone, without the schema of their figures.

// Of the infographics whose refresh period has ended, the longest without an edition first. 50 at most.
export const refreshSchema = z.strictObject({
  id: uuidSchema,
  title: z.string(),
  every: z.enum(['month', 'quarter', 'half-year', 'year']),
  // Null: never frozen. The period then runs from the creation.
  lastEdition: z.strictObject({ id: uuidSchema, createdAt: z.iso.datetime() }).nullable(),
  // False: the period of the page is fixed. It is not due, and can be made to move.
  isRolling: z.boolean(),
});
export type Refresh = z.infer<typeof refreshSchema>;
