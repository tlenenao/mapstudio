import { applyPatches as applyImmer, enablePatches, type Patch, produceWithPatches } from 'immer';
import { bounded, type Definition, DefinitionError, parseDefinition, withinLimits } from '../schema/index.ts';
import { z } from '../schema/zod.ts';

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
type Json = z.infer<typeof valueSchema>;

const encode = (path: Patch['path']) =>
  path.map((key) => `/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
const decode = (pointer: string) =>
  pointer
    .split('/')
    .slice(1)
    .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'));

// Immer writes "replace by undefined" when an optional field is emptied. JSON would lose that value.
const toJson = (patches: Patch[]): JsonPatch[] =>
  patches.map(({ op, path, value }) =>
    op === 'remove' || value === undefined
      ? { op: 'remove', path: encode(path) }
      : { op, path: encode(path), value: value as Json },
  );

// One patch for each part of the definition that differs.
const replaceParts = (from: Definition, to: Definition): JsonPatch[] =>
  (Object.keys(to) as (keyof Definition)[])
    .filter((key) => from[key] !== to[key])
    .map((key) => ({ op: 'replace', path: encode([key]), value: to[key] as Json }));

export type Edited = { next: Definition; patches: JsonPatch[]; inverse: JsonPatch[] };

export function edit(base: Definition, recipe: (draft: Definition) => void): Edited {
  // Here, not when the module loads: a screen that only reads the schema of a patch does without Immer.
  enablePatches();
  const [next, ...both] = produceWithPatches(base, (draft) => {
    recipe(draft as Definition);
  });
  const [patches, inverse] = both.map(toJson) as [JsonPatch[], JsonPatch[]];
  // Immer writes as many patches both ways. The same ones: a value written over its equal, or an absent field emptied.
  if (JSON.stringify(patches) === JSON.stringify(inverse)) return { next: base, patches: [], inverse: [] };
  // A change cut in two could be invalid halfway, and the service would refuse it for good.
  if (patches.length > MAX_PATCHES)
    return { next, patches: replaceParts(base, next), inverse: replaceParts(next, base) };
  return { next, patches, inverse };
}

// For patches made by this module: the blocks they do not touch keep their identity, so React skips them.
export function replay(base: Definition, patches: readonly JsonPatch[]): Definition {
  enablePatches();
  return applyImmer(
    base,
    patches.map((patch) => ({ ...patch, path: decode(patch.path) })),
  );
}

const clone = (value: unknown) => JSON.parse(JSON.stringify(value));

// The object or array that holds `key`. `length`, a distant index or an inherited property would let one
// patch create an array of millions of holes and exhaust the memory of the service.
function holder(target: unknown, key: string, extra = 0): Record<string, unknown> | unknown[] {
  if (typeof target !== 'object' || target === null || key === '__proto__') throw new Error('unknown path');
  if (Array.isArray(target) && !(/^(0|[1-9]\d{0,8})$/.test(key) && Number(key) < target.length + extra))
    throw new Error('index out of range');
  return target as Record<string, unknown> | unknown[];
}

function applyOne(root: unknown, patch: JsonPatch): void {
  const keys = decode(patch.path);
  const last = keys.pop();
  if (last === undefined) throw new Error('unknown path');
  // An older number would make a current definition migrate again.
  if ((keys[0] ?? last) === 'schemaVersion') throw new Error('the schema version is not editable');
  let parent = root;
  for (const key of keys) {
    const target = holder(parent, key);
    if (!Object.hasOwn(target, key)) throw new Error('unknown path');
    parent = (target as Record<string, unknown>)[key];
  }
  const target = holder(parent, last, patch.op === 'add' ? 1 : 0);
  // Copied: a later patch may change what this one adds.
  const value = patch.op === 'remove' ? undefined : clone(patch.value);
  if (Array.isArray(target)) {
    if (patch.op === 'add') target.splice(Number(last), 0, value);
    else if (patch.op === 'remove') target.splice(Number(last), 1);
    else target[Number(last)] = value;
  } else if (patch.op === 'remove') delete target[last];
  else target[last] = value;
}

// For patches received from elsewhere. Throws DefinitionError; `base` is never modified.
// Not through Immer: 500 patches on a huge array would hold the service for 15 seconds.
export function applyPatches(base: Definition, patches: readonly JsonPatch[]): Definition {
  const next = clone(base);
  for (const patch of patches) {
    try {
      applyOne(next, patch);
    } catch (error) {
      throw new DefinitionError('invalid', [{ path: patch.path, message: (error as Error).message }]);
    }
  }
  return parseDefinition(next);
}
