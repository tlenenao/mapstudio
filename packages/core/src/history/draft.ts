import { type JsonPatch, pointerOf } from './patch-schema.ts';

// Instead of Immer, of which the definition needs little: it only holds plain objects and arrays.
type Json = Extract<JsonPatch, { op: 'add' }>['value'];
type Holder = Record<string, unknown>;
const isHolder = (value: unknown): value is Holder => typeof value === 'object' && value !== null;

// What each copy was before the recipe: it tells a part that was changed from one that was replaced.
const origins = new WeakMap<object, Holder>();

/** What the recipe makes of a draft of `base`. The parts that it leaves as they were are those of `base`. */
export function produce<T extends object>(base: T, recipe: (draft: T) => void): T {
  const copies = new WeakMap<object, Holder>();
  // Everything is written in a copy, made once it is read.
  function draftOf(origin: Holder): Holder {
    const copy = (Array.isArray(origin) ? [...origin] : { ...origin }) as Holder;
    origins.set(copy, origin);
    // Its own origin has served: kept, each state would hold the one before it, back to the first.
    origins.delete(origin);
    const draft = new Proxy(copy, {
      get(_, key: string) {
        const value = copy[key];
        if (isHolder(value) && value === origin[key]) copy[key] = draftOf(value);
        return copy[key];
      },
    });
    copies.set(draft, copy);
    return draft;
  }
  // Without the drafts, wherever the recipe put them.
  function finish(value: unknown): unknown {
    if (!isHolder(value)) return value;
    const copy = copies.get(value) ?? value;
    const origin = origins.get(copy);
    // Not seen: an array made longer by its `length` alone. No recipe does it, and JSON has no holes.
    // Frozen: a change outside of a recipe would escape the history.
    if (!Object.isFrozen(copy)) {
      for (const key of Object.keys(copy)) {
        const before = copy[key];
        if (origin && before === origin[key]) continue;
        const after = finish(before);
        if (after !== before) copy[key] = after;
      }
      Object.freeze(copy);
    }
    const keys = Object.keys(copy);
    const isSame =
      origin &&
      keys.length === Object.keys(origin).length &&
      keys.every((key) => Object.hasOwn(origin, key) && copy[key] === origin[key]);
    return isSame ? origin : copy;
  }
  const draft = draftOf(base as Holder);
  recipe(draft as T);
  return finish(draft) as T;
}

// JSON has no `undefined`: an optional field that is emptied is removed.
const write = (op: 'add' | 'replace', path: string, value: unknown): JsonPatch =>
  value === undefined ? { op: 'remove', path } : { op, path, value: value as Json };

/** From what was given to `produce` to what it returned, and back. */
export function changesOf(base: object, next: object): { patches: JsonPatch[]; inverse: JsonPatch[] } {
  const patches: JsonPatch[] = [];
  const inverse: JsonPatch[] = [];
  function compare(before: Holder, after: Holder, path: readonly string[]): void {
    const added: string[] = [];
    for (const key of Object.keys(after)) {
      const [was, is] = [before[key], after[key]];
      if (!Object.hasOwn(before, key)) added.push(key);
      else if (was !== is) {
        const at = [...path, key];
        // The same part, changed inside.
        if (isHolder(was) && isHolder(is) && origins.get(is) === was) compare(was, is, at);
        else {
          patches.push(write('replace', pointerOf(at), is));
          inverse.push(write('replace', pointerOf(at), was));
        }
      }
    }
    const removed = Object.keys(before).filter((key) => !Object.hasOwn(after, key));
    // Of an array, from the last one: the places of the others do not change.
    for (const [keys, there, back, values] of [
      [added, patches, inverse, after],
      [removed, inverse, patches, before],
    ] as const) {
      for (const key of keys) there.push(write('add', pointerOf([...path, key]), values[key]));
      for (const key of keys.toReversed()) back.push({ op: 'remove', path: pointerOf([...path, key]) });
    }
  }
  if (base !== next) compare(base as Holder, next as Holder, []);
  return { patches, inverse };
}
