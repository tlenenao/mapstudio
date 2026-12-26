import {
  type Definition,
  type LayerFacts,
  type LayerSetting,
  type PageTheme,
  type Renderer,
  resolve,
  type Statistics,
  type StyleSpec,
} from '@mapstudio/core';

export type LayerStyle = NonNullable<LayerSetting['style']>;
const OPEN = Number.MAX_SAFE_INTEGER;

type Shape = 'point' | 'line' | 'polygon';
/** Of the features: a circle over a filled area says that there is an area. */
export function shapeOf(renderer: Renderer): Shape {
  if (renderer.type === 'heatmap') return 'point';
  if (renderer.type === 'dotDensity' || 'backgroundFillSymbol' in renderer) return 'polygon';
  const symbol =
    renderer.type === 'simple'
      ? renderer.symbol
      : ((renderer.type === 'uniqueValue' ? renderer.uniqueValueInfos : renderer.classBreakInfos)[0]
          ?.symbol ?? renderer.defaultSymbol);
  return symbol?.type === 'esriSMS' ? 'point' : symbol?.type === 'esriSLS' ? 'line' : 'polygon';
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Exactly these classes: a limit by hand may have been left out, and a centre may be out of the values. */
function asDrawn(spec: StyleSpec, limits: number[]): [StyleSpec, Statistics] | null {
  let [min, max] = [-OPEN, OPEN];
  const { palette } = spec;
  if (palette.kind === 'diverging' && !limits.includes(palette.center)) {
    const [first, last] = [limits[0], limits.at(-1)];
    if (first === undefined || last === undefined) return null;
    if (palette.center > last) max = palette.center;
    else if (palette.center < first) min = palette.center;
  }
  return [
    { ...spec, method: 'manual', breaks: 'recompute', limits },
    { kind: 'classes', limits: [], min, max },
  ];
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
  if (renderer.type === 'uniqueValue') {
    // Values may have been taken out of it by hand.
    if (before.edited) return null;
    const { length } = renderer.uniqueValueInfos;
    const values = renderer.uniqueValueInfos.map(({ value }, i) => ({ value, count: length - i }));
    return [spec, { kind: 'values', values }];
  }
  if (renderer.type !== 'classBreaks') return null;
  if (spec.type === 'classes') {
    const limits = renderer.classBreakInfos.slice(0, -1).map(({ classMaxValue }) => classMaxValue);
    if (same(spec, before.spec)) return asDrawn(spec, limits);
    // By hand, for they are rounded already.
    const kept = spec.method === 'manual' ? spec : { ...spec, method: 'manual' as const, limits };
    return [kept, { kind: 'classes', limits: [], min: -OPEN, max: OPEN }];
  }
  const rangeIn = (type: 'colorInfo' | 'sizeInfo') => {
    const stops = renderer.visualVariables?.find((one) => one.type === type)?.stops;
    return stops && { min: stops[0]?.value ?? 0, max: stops.at(-1)?.value ?? 0 };
  };
  // Around a centre, the colours go farther than the values: as far again around the same one.
  const centerOf = (from: StyleSpec | null) =>
    from?.palette.kind === 'diverging' ? from.palette.center : null;
  const center = centerOf(before.spec);
  const color = center === null || center === centerOf(spec) ? rangeIn('colorInfo') : undefined;
  const size = rangeIn('sizeInfo');
  if (spec.type === 'color-size') return color && size ? [spec, { kind: 'two-ranges', size, color }] : null;
  const range = spec.type === 'size' ? size : color;
  return range ? [spec, { kind: 'range', ...range }] : null;
}

/** The drawing of `spec` with the values of the drawing before, which `spec` reads in the same way. Null: not enough. */
export function redraw(
  before: LayerStyle,
  spec: StyleSpec,
  layer: Pick<LayerFacts, 'geometry' | 'fields'>,
  theme: PageTheme,
): Renderer | null {
  if (spec.type === 'single') return resolve(spec, { kind: 'none' }, layer, theme);
  const back = readBack(before, spec);
  if (!back) return null;
  const drawn = resolve(...back, layer, theme);
  const { renderer } = before;
  // Whether it stands for the values that had no colour of their own: only the statistics knew.
  return drawn.type === 'uniqueValue' &&
    renderer.type === 'uniqueValue' &&
    renderer.defaultLabel !== undefined
    ? { ...drawn, defaultLabel: renderer.defaultLabel }
    : drawn;
}
/** The same style in the colours of this theme. Null: it has them, or was changed by hand, or nobody can say. */
export function recoloured(style: LayerStyle, theme: PageTheme): Renderer | null {
  const { spec, renderer, edited } = style;
  if (!spec || edited) return null;
  try {
    // Its fields were judged when it was drawn.
    const next = redraw(style, spec, { geometry: shapeOf(renderer), fields: [] }, theme);
    return next && !same(sorted(next), sorted(renderer)) ? next : null;
  } catch {
    return null;
  }
}
/** The database gives the keys back in its own order. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : typeof value === 'object' && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .toSorted(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, one]) => [key, sorted(one)]),
        )
      : value;

/** The maps « in the colours of the page » take those of its new skin. A palette that was chosen stays. */
export function followSkin(definition: Definition, theme: PageTheme): void {
  for (const { blocks } of definition.pages)
    for (const block of blocks)
      for (const { style } of block.type === 'map' ? block.layers : []) {
        const next = style?.spec?.palette.kind === 'series' && recoloured(style, theme);
        if (style && next) style.renderer = next;
      }
}
