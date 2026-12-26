import { z } from './zod.ts';

const MAX_DEPTH = 40;
// A table of 500 rows and 20 columns alone holds 10,500 values.
const MAX_VALUES = 50_000;
// What an older version held must still open: the migration to version 2 writes at most 3,000 values, then 5,000 were
// free, and that to version 5 writes 7,204 more in the 800 blocks of four pages.
export const MAX_DEFINITION_VALUES = MAX_VALUES + 13_000;
// Zod makes up to six errors, each with its path, for one bad value: beyond this, only one is given.
const MAX_DETAILED = 2_000;
// PostgreSQL refuses NUL and lone surrogates; XML also refuses most control characters, U+FFFE and U+FFFF.
const UNREADABLE = /[^\P{Cc}\t\n\r]|[\uFFFE\uFFFF]/u;
const readable = (text: string) => text.isWellFormed() && !UNREADABLE.test(text);
export const LIMITS_MESSAGE = 'too deep, too large, or a text or number that cannot be stored';

// `jsonb` writes a number out in full: beyond these, three characters become more than 300.
// The noise of a computation in millimetres stays far above the smallest one.
const storable = (value: number) => value === 0 || (Math.abs(value) >= 1e-30 && Math.abs(value) <= 1e30);

// Number of values, or null beyond the limits. Iterative: the recursion of Zod overflows the stack.
// Keys are read too: the schemas refuse unknown ones, but the value of a patch is stored whatever its keys.
function countValues(input: unknown, max = MAX_VALUES, longest = Number.POSITIVE_INFINITY): number | null {
  const stack: [unknown, number][] = [[input, 0]];
  let values = 0;
  for (let item = stack.pop(); item; item = stack.pop()) {
    const [value, depth] = item;
    if (typeof value === 'string' && (value.length > longest || !readable(value))) return null;
    if (typeof value === 'number' && !storable(value)) return null;
    if (typeof value !== 'object' || value === null) continue;
    // An array as is: `Object.values` would copy it, and skip its holes.
    const children: unknown[] = Array.isArray(value) ? value : Object.values(value);
    values += children.length;
    if (depth >= MAX_DEPTH || values > max) return null;
    if (!Array.isArray(value) && !Object.keys(value).every(readable)) return null;
    for (const child of children) stack.push([child, depth + 1]);
  }
  return values;
}
// The most patches that one change holds, and that the service takes at once.
export const MAX_PATCHES = 500;
/** `longest`: the length of any text, but not of a key. */
export const withinLimits = (input: unknown, max?: number, longest?: number): boolean =>
  countValues(input, max, longest) !== null;

// For whatever comes from outside. `validate` stops at the first error, so a large input is read twice when valid.
export const bounded = <T extends z.ZodType>(schema: T, max?: number) =>
  z
    .unknown()
    .superRefine((input, context) => {
      const values = countValues(input, max);
      if (values === null) context.addIssue({ code: 'custom', message: LIMITS_MESSAGE });
      else if (values > MAX_DETAILED && !schema.validate(input))
        context.addIssue({ code: 'custom', message: 'invalid' });
    })
    .pipe(schema);

export const idSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
// A versioned reference: "repairs@3".
export const refSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}@[1-9]\d{0,5}$/);
export const isoDateSchema = z.iso.date();
// `abort`: see `bounded`. Without it, `validate` goes on after a value of the right type that fails a check.
export const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/, { abort: true });

// Millimetres from the top left corner of the trimmed page. y grows downwards.
export const rectSchema = z.strictObject({
  x: z.number().min(-2000).max(2000),
  y: z.number().min(-2000).max(2000),
  width: z.number().positive().max(2000),
  height: z.number().positive().max(2000),
});
export type Rect = z.infer<typeof rectSchema>;

// Degrees, clockwise.
export const rotationSchema = z.number().min(-180).max(180);
