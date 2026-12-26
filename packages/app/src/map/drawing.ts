import {
  type LayerFacts,
  type LayerSetting,
  needsOf,
  type PageTheme,
  type Renderer,
  resolve,
  type Statistics,
  type StyleSpec,
} from '@mapstudio/core';

export type LayerStyle = NonNullable<LayerSetting['style']>;
const OPEN = Number.MAX_SAFE_INTEGER;
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Whether the statistics of the first one are enough for the second one. Limits by hand need the values only. */
function sameNeeds(before: StyleSpec, after: StyleSpec): boolean {
  const { method, classes } = before;
  return same(needsOf(before), needsOf(after.method === 'manual' ? { ...after, method, classes } : after));
}
/**
 * What a drawing says of the values that it was made from, so that another palette never moves its limits.
 * Null: not enough.
 */
function readBack(before: LayerStyle, spec: StyleSpec): [StyleSpec, Statistics] | null {
  const { renderer } = before;
  if (renderer.type === 'dotDensity') return [spec, { kind: 'dots', perDot: renderer.dotValue }];
  if (renderer.type === 'heatmap')
    return [spec, { kind: 'heat', radius: renderer.radius, maxDensity: renderer.maxDensity }];
  if (renderer.type !== 'classBreaks') return null;
  if (spec.type === 'classes') {
    const limits = renderer.classBreakInfos.slice(0, -1).map(({ classMaxValue }) => classMaxValue);
    // By hand, for they are rounded already.
    const kept = spec.method === 'manual' ? spec : { ...spec, method: 'manual' as const, limits };
    return [kept, { kind: 'classes', limits: [], min: -OPEN, max: OPEN }];
  }
  const rangeIn = (type: 'colorInfo' | 'sizeInfo') => {
    const stops = renderer.visualVariables?.find((one) => one.type === type)?.stops;
    return stops && { min: stops[0]?.value ?? 0, max: stops.at(-1)?.value ?? 0 };
  };
  // Around a centre, the colours go farther than the values.
  const color = before.spec?.palette.kind === 'diverging' ? undefined : rangeIn('colorInfo');
  const size = rangeIn('sizeInfo');
  if (spec.type === 'color-size') return color && size ? [spec, { kind: 'two-ranges', size, color }] : null;
  const range = spec.type === 'size' ? size : color;
  return range ? [spec, { kind: 'range', ...range }] : null;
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
  const back = readBack(before, spec);
  return back && { renderer: resolve(...back, facts, theme), statistics: undefined };
}
