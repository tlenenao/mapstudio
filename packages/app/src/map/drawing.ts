import {
  type LayerFacts,
  needsOf,
  type PageTheme,
  type Renderer,
  resolve,
  type Statistics,
  type StyleSpec,
} from '@mapstudio/core';
import { type LayerStyle, redraw, same } from './redraw.ts';

export { type LayerStyle, same } from './redraw.ts';

/** Whether the statistics of the first one are enough for the second one. Limits by hand need the values only. */
function sameNeeds(before: StyleSpec, after: StyleSpec): boolean {
  const { method, classes } = before;
  return same(needsOf(before), needsOf(after.method === 'manual' ? { ...after, method, classes } : after));
}
/**
 * The drawing of a style that takes the place of `before`, without asking for anything. `known`: the statistics of
 * `before`, if they were kept. Null: some are needed. Throws a `StyleRefusal`.
 */
export function drawnNow(
  before: LayerStyle | null,
  spec: StyleSpec,
  facts: LayerFacts,
  theme: PageTheme,
  known?: Statistics,
): { renderer: Renderer; statistics: Statistics | undefined } | null {
  if (spec.type === 'single')
    return { renderer: resolve(spec, { kind: 'none' }, facts, theme), statistics: undefined };
  if (!before?.spec || !sameNeeds(before.spec, spec)) return null;
  if (known) return { renderer: resolve(spec, known, facts, theme), statistics: known };
  // Not all that the statistics said: not kept as such.
  const renderer = redraw(before, spec, facts, theme);
  return renderer && { renderer, statistics: undefined };
}
