import { isLayerAddress } from '../schema/address.ts';
import { withinLimits } from '../schema/common.ts';
import { entitySchema } from '../schema/data.ts';
import { fieldSchema, layerSourceSchema } from '../schema/indicator.ts';
import { z } from '../schema/zod.ts';

// The address by which another application opens the creation: docs/entry-url.md. Anybody can forge one.
// It chooses, it never allows: whoever uses the layer checks its host against the servers of the configuration.

// In browsers and in Node alike, but in none of the types that this package may use.
declare const URLSearchParams: new (
  init: string | Record<string, string>,
) => { getAll(name: string): string[]; keys(): Iterable<string>; toString(): string };

const VERSION = '1';
const MAX_LENGTH = 2000;
const MAX_IGNORED = 20;

const layerSchema = layerSourceSchema.shape.layerUrl.refine(
  // As strict as for a map, which wants https: no query hidden by an escape or a semicolon.
  (address) => isLayerAddress(address.replace(/^http:/, 'https:')),
  { error: 'not the address of a layer' },
);
// JSON reads a longer integer as another one.
const numberSchema = z
  .number()
  .refine((value) => !Number.isInteger(value) || Number.isSafeInteger(value), { error: 'not exact' });
// Names and values, never a clause.
const conditionSchema = z.discriminatedUnion('op', [
  z.strictObject({
    field: fieldSchema,
    op: z.literal('in'),
    values: z
      .array(z.union([z.string().max(200), numberSchema]))
      .min(1)
      .max(50),
  }),
  // Both included.
  z.strictObject({
    field: fieldSchema,
    op: z.literal('between'),
    values: z
      .array(numberSchema)
      .length(2)
      .refine(([from = 0, to = 0]) => from <= to, { error: 'from the lowest to the highest' }),
  }),
]);
const filterSchema = z.array(conditionSchema).max(10);

/** At most ten conditions, all of them together. `between`: two numbers, both included. */
export type EntryFilter = { field: string; op: 'in' | 'between'; values: (string | number)[] }[];
export type Entry = {
  layer: string | null;
  entity: z.infer<typeof entitySchema> | null;
  filter: EntryFilter;
  /**
   * The parameters that were left out. `*`: all of them, the address is too long. `v`: all of them, it is of
   * another version. `?`: one whose name is not fit to be shown.
   */
  ignored: string[];
};
export const entrySchema: z.ZodType<Entry> = z.strictObject({
  layer: layerSchema.nullable(),
  entity: entitySchema.nullable(),
  filter: filterSchema,
  ignored: z.array(z.string().max(20)).max(MAX_IGNORED),
});

// Those of the creation itself, which reads them.
const OTHERS = ['subject', 'period', 'format'];
const KNOWN = new Set(['v', 'layer', 'level', 'code', 'filter', ...OTHERS]);
const NAME = /^[A-Za-z]\w{0,19}$/;

function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** Never throws. What is unknown or wrong is dropped, and named in `ignored`. A filter is read whole or not at all. */
export function readEntry(search: string): Entry {
  const nothing = { layer: null, entity: null, filter: [] };
  if (search.length > MAX_LENGTH) return { ...nothing, ignored: ['*'] };
  const parameters = new URLSearchParams(search);
  const ignored = new Set<string>();
  const has = (name: string) => parameters.getAll(name).length > 0;
  // Given twice, nobody knows which one is meant. U+FFFD stands for a broken escape: the value is another one.
  const read = <T>(
    schema: z.ZodType<T>,
    names: string[],
    valueFrom: (texts: string[]) => unknown,
  ): T | null => {
    if (!names.some(has)) return null;
    const texts = names.flatMap((name) => parameters.getAll(name));
    const value =
      names.every((name) => parameters.getAll(name).length === 1) &&
      !texts.some((text) => text.includes('\uFFFD'))
        ? valueFrom(texts)
        : undefined;
    const result = withinLimits(value) ? schema.safeParse(value) : null;
    if (result?.success) return result.data;
    for (const name of names.filter(has)) ignored.add(name);
    return null;
  };

  // Without a version: an address of the creation itself.
  if (has('v') && read(z.literal(VERSION), ['v'], ([v]) => v) === null) return { ...nothing, ignored: ['v'] };
  for (const name of parameters.keys()) if (!KNOWN.has(name)) ignored.add(NAME.test(name) ? name : '?');
  const layer = read(layerSchema, ['layer'], ([address]) => address);
  const entity = read(entitySchema, ['level', 'code'], ([level, code]) => ({ level, code }));
  const filter = read<EntryFilter>(filterSchema, ['filter'], ([json = '']) => parsed(json)) ?? [];
  return { layer, entity, filter, ignored: [...ignored].slice(0, MAX_IGNORED) };
}

/**
 * `base`: the address of MapStudio. `ignored`: name `filter` or `layer` there when the application had one that
 * could not be written: the address then says so. It does the same with what would make it too long.
 */
export function entryUrl(
  base: string,
  { layer, entity, filter, ignored = [] }: Omit<Entry, 'ignored'> & { ignored?: readonly string[] },
): string {
  // An empty value is always refused, so always named.
  const write = (left: readonly string[]) =>
    `${base.replace(/\/+$/, '')}/new?${new URLSearchParams({
      v: VERSION,
      ...(left.includes('layer') ? { layer: '' } : layer === null ? {} : { layer }),
      ...entity,
      ...(left.includes('filter')
        ? { filter: '' }
        : filter.length > 0
          ? { filter: JSON.stringify(filter) }
          : {}),
    })}`;
  // A place and a level are always short enough.
  const cut = filter.length > 0 ? [...ignored, 'filter'] : ignored;
  let address = write(ignored);
  if (address.length > MAX_LENGTH) address = write(cut);
  if (address.length > MAX_LENGTH) address = write([...cut, 'layer']);
  return address;
}
