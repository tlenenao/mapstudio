import { bounded, withinLimits } from '../schema/index.ts';
import { z } from '../schema/zod.ts';

// Apart from patch.ts: only the service reads the patches of someone else.
const pointerSchema = z
  .string()
  // `abort`: the expression below overflows the stack on a path of several megabytes.
  .max(500, { abort: true })
  .regex(/^(\/([^~/]|~[01])*)+$/)
  .refine(withinLimits);
const valueSchema = bounded(z.json());
// The three operations of RFC 6902 that the application writes. `move`, `copy` and `test` are refused.
export const patchSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('add'), path: pointerSchema, value: valueSchema }),
  z.strictObject({ op: z.literal('replace'), path: pointerSchema, value: valueSchema }),
  z.strictObject({ op: z.literal('remove'), path: pointerSchema }),
]);
export type JsonPatch = z.infer<typeof patchSchema>;

/** The JSON Pointer of a path. Here, not beside its reader: a form needs it, without the drafts. */
export const pointerOf = (path: readonly PropertyKey[]) =>
  path.map((key) => `/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
