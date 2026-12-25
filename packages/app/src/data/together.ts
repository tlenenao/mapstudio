import { maskTogether } from '@mapstudio/data';
import type { Loaded } from './bindings.ts';

type Known = { next: WeakMap<object, Known>; shown?: Loaded };
const known: Known = { next: new WeakMap() };
const NO_REFERENCE = {};

/**
 * The indicators of one block, masked together. The same object for the same results: the page is composed again at
 * each new one.
 */
export function togetherOf(loaded: Loaded): Loaded {
  let found = known;
  for (const one of [loaded.result, ...loaded.others, loaded.reference ?? NO_REFERENCE]) {
    const next: Known = found.next.get(one) ?? { next: new WeakMap() };
    found.next.set(one, next);
    found = next;
  }
  found.shown ??= maskTogether(loaded);
  return found.shown;
}
