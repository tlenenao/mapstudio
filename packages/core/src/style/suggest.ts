import type { LayerFacts } from '../map/index.ts';
import {
  type LayerSetting,
  type PageTheme,
  type Palette,
  type StyleSpec,
  type StyleType,
  styleSpecSchema,
} from '../schema/index.ts';
import { neutralLayer, neutralSpec } from './neutral.ts';
import { type LayerPolicy, type ProtectedLayer, policyFor, policyProblems } from './policy.ts';
import { resolve, type Statistics } from './resolve.ts';
import { denominatorOf, diagnose, type StyleContext } from './rules.ts';

export type SuggestContext = StyleContext & {
  policies: readonly LayerPolicy[];
  protectedLayers: readonly ProtectedLayer[];
  /** Whether the field has values below zero, when it is known. Otherwise a size may be offered that `resolve` refuses. */
  negative?: boolean;
};
type Geometry = NonNullable<LayerFacts['geometry']>;
type Change = Partial<StyleSpec>;

const MOST = 6;
// Points. `min`: of a symbol that does not vary.
const SIZES: Record<Geometry, StyleSpec['size']> = {
  point: { min: 7, max: 30 },
  polygon: { min: 4, max: 30 },
  line: { min: 2, max: 8 },
};
const EXAMPLES = 5;

/** Values that a style could have: for its thumbnail, before any request. Limits by hand are left out. */
export function sampleOf({ type, classes, palette }: StyleSpec): Statistics {
  const from = palette.kind === 'diverging' ? palette.center - 50 : 0;
  const range = { min: from, max: from + 100 };
  const amount = { min: 0, max: 100 };
  switch (type) {
    case 'single':
      return { kind: 'none' };
    case 'categories':
      return {
        kind: 'values',
        values: Array.from({ length: EXAMPLES }, (_, i) => ({ value: `${i}`, count: EXAMPLES - i })),
      };
    case 'classes': {
      const limits = Array.from({ length: classes - 1 }, (_, i) => from + (100 * (i + 1)) / classes);
      return { kind: 'classes', limits, ...range };
    }
    case 'gradient':
      return { kind: 'range', ...range };
    case 'size':
      return { kind: 'range', ...amount };
    case 'color-size':
      return { kind: 'two-ranges', size: amount, color: range };
    case 'dot-density':
      return { kind: 'dots', perDot: 1 };
    case 'heatmap':
      return { kind: 'heat', radius: 20, maxDensity: 1 };
  }
}

// Of symbols whose colour does not depend on a number. Each has an outline that can be seen: the symbol of the other
// categories is almost white.
function looksOf(geometry: Geometry, { colors }: PageTheme): Change[] {
  const size = (points: number) => ({ size: { min: points, max: points } });
  switch (geometry) {
    case 'polygon':
      return [
        {},
        // The basemap is seen through it. With less, some skins have categories that look the same.
        { opacity: 0.8 },
        { outline: { color: colors.text, width: 0.75 } },
        { outline: { color: null, width: 1.5 } },
      ];
    case 'point':
      return [size(7), size(11), { ...size(16), opacity: 0.8 }, size(5)];
    case 'line':
      // Always opaque: its own colour is all that shows it.
      return [size(2), size(1), size(4), size(7)];
  }
}

// One table, from the most usual. What the rules or the policy refuse goes away afterwards.
function candidates(layer: LayerFacts, field: string | null, context: SuggestContext): StyleSpec[] {
  const { geometry } = layer;
  const { theme, isRatio, negative } = context;
  if (!geometry) return [];
  const make = (type: StyleType, ...changes: Change[]): StyleSpec =>
    Object.assign({ ...neutralSpec(type), field, size: SIZES[geometry] }, ...changes);
  const looks = looksOf(geometry, theme);
  const ordered: Palette = negative
    ? { kind: 'diverging', reversed: false, center: 0 }
    : { kind: 'sequential', reversed: false };
  if (field === null) {
    const all: Change[] = [
      ...looks,
      ...(geometry === 'point' ? [{ ...looks[0], outline: null }] : []),
      { ...looks[0], palette: { kind: 'sequential', reversed: false } },
    ];
    if (geometry !== 'polygon') return all.map((look) => make('single', look));
    // Between two areas of one colour, the usual grey may not be seen: that of the page is.
    return all.map((look) => {
      const spec = make('single', look);
      const { color, width } = spec.outline as NonNullable<StyleSpec['outline']>;
      return { ...spec, outline: { color: color ?? theme.colors.background, width } };
    });
  }

  const kind = layer.fields.find(({ name }) => name === field)?.kind;
  if (kind === 'text') return looks.map((look) => make('categories', look));
  if (kind !== 'number') return [];

  const divisor = denominatorOf(layer, field, isRatio);
  const amount = isRatio(field) !== true;
  // On areas a count is divided, or it has no flat colour. Points and lines show it as it is.
  const normalise =
    amount && divisor && geometry === 'polygon' ? ({ by: 'field', field: divisor } as const) : null;
  const colored = { palette: ordered, normalise };
  const classes = make('classes', colored);
  const gradient = make('gradient', colored);
  const others = [
    make('classes', colored, { method: 'quantile', classes: 4 }),
    make('classes', colored, { method: 'equal-interval', classes: 3 }),
  ];
  if (!amount) {
    const both = divisor ? [make('color-size', colored, { field: divisor, second: field })] : [];
    return [classes, ...both, gradient, ...others];
  }
  if (negative) return [classes, gradient, ...others];
  const { min, max } = SIZES[geometry];
  return [
    make('size'),
    classes,
    make('color-size', colored, { second: field }),
    // Dots are small: the strongest colour.
    ...(geometry === 'polygon' ? [make('dot-density', { palette: { kind: 'series' } })] : []),
    gradient,
    make('size', { opacity: 0.6, size: { min, max: 1.6 * max } }),
    ...others,
  ];
}

/** Styles that fit this field, the best known first: none has a warning, and the policies allow them all. */
export function suggest(layer: LayerFacts, field: string | null, context: SuggestContext): StyleSpec[] {
  const { theme, freeColors, policies, protectedLayers } = context;
  const limits = layer.url === null ? null : policyFor(layer.url, policies)?.size;
  const within = (points: number) => (limits ? Math.min(Math.max(points, limits.min), limits.max) : points);
  const settings = { freeColors, labelFonts: [], protectedLayers };
  const isAllowed = (style: LayerSetting['style']) =>
    policyProblems(
      { setting: { ...neutralLayer(layer.key, layer.url), style }, facts: layer },
      policies,
      settings,
    ).length === 0;
  // Such as a layer whose small numbers are hidden: what is known of its values is not even read.
  if (!isAllowed(null)) return [];
  const isSound = (spec: StyleSpec) => {
    if (!styleSpecSchema.safeParse(spec).success || diagnose(spec, layer, context).length > 0) return false;
    const renderer = resolve(spec, sampleOf(spec), layer, theme);
    return isAllowed({ from: null, spec, renderer });
  };
  const all = candidates(layer, field, context).map((spec) => ({
    ...spec,
    size: { min: within(spec.size.min), max: within(spec.size.max) },
  }));
  // Once in the allowed sizes, two of them may be the same.
  const distinct = new Map(all.map((spec) => [JSON.stringify(spec), spec]));
  return [...distinct.values()].filter(isSound).slice(0, MOST);
}
