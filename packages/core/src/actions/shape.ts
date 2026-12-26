import { z } from '../schema/zod.ts';
import { holdsAddress } from './address.ts';

// What a source wrote. `contextOf` removes addresses; this refuses those that are left.
export const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !holdsAddress(value), { error: 'address or token' });
export const named = <T extends z.ZodType>(key: T) => z.strictObject({ key, name: text(120) });

export const oneOf = (keys: readonly string[]) => z.enum(keys as [string, ...string[]]);
export const orNull = (keys: readonly string[]) => (keys.length > 0 ? oneOf(keys).nullable() : z.null());
/** `needs`: the lists that must not be empty. Otherwise the action is not offered at all. */
export const act = <N extends string, S extends z.ZodRawShape>(
  name: N,
  needs: readonly (readonly string[])[],
  shape: S,
) => ({
  name,
  isOffered: needs.every((keys) => keys.length > 0),
  schema: z.strictObject({ do: z.literal(name), ...shape }),
});
export const keysOf = (list: readonly { key: string }[]) => list.map(({ key }) => key);
