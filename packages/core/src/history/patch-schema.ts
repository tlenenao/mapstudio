import { bounded, withinLimits } from '../schema/index.ts';
import { z } from '../schema/zod.ts';

// Apart from patch.ts: a screen that only talks to the service would load Immer with it.

// The most patches that one change holds, and that the service takes at once.
export const MAX_PATCHES = 500;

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
