import { z } from '../schema/zod.ts';
import { request } from './envelope.ts';

// As it is, like the service itself: the case alone may tell two people apart. PostgreSQL refuses a null character.
const personSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^\P{Cc}+$/u);

const countSchema = z.int().min(0);
/** Numbers only: who transfers does not read what is transferred. `definitions`: those of the bin too, as for `models`. */
export const transferCountsSchema = z.strictObject({
  definitions: countSchema,
  styles: countSchema,
  assets: countSchema,
  files: countSchema,
  models: countSchema,
});
export type TransferCounts = z.infer<typeof transferCountsSchema>;

/** Of whom to count the contents, before a transfer. */
export const transferQuerySchema = z.strictObject({ from: personSchema });
/** `counts`: what the person was told before they agreed. If it has changed since, the service answers `conflict`. */
export const transferRequestSchema = request(
  z.strictObject({ from: personSchema, to: personSchema, counts: transferCountsSchema }),
);
