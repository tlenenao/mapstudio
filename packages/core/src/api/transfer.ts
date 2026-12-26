import { z } from '../schema/zod.ts';
import { request } from './envelope.ts';

// As it is, like the service itself: the case alone may tell two people apart. PostgreSQL refuses a null character.
const personSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^\P{Cc}+$/u);

/** Of whom to count the contents, before a transfer. */
export const transferQuerySchema = z.strictObject({ from: personSchema });
export const transferRequestSchema = request(z.strictObject({ from: personSchema, to: personSchema }));

const countSchema = z.int().min(0);
/** Numbers only: who transfers does not read what is transferred. `definitions`: those of the bin too. */
export const transferCountsSchema = z.strictObject({
  definitions: countSchema,
  styles: countSchema,
  assets: countSchema,
  files: countSchema,
});
export type TransferCounts = z.infer<typeof transferCountsSchema>;
