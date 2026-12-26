import type { LayerFacts } from '../map/layer.ts';
import { type Palette, type StyleSpec, type StyleType, styleTypeSchema } from '../schema/style.ts';
import { neutralSpec } from './neutral.ts';
import type { LayerPolicy } from './policy-schema.ts';

// What the panel of a map and the assistant both do to a style.
export type AllowedStyles = { policy: LayerPolicy | null; freeColors: boolean };
type Kind = LayerFacts['fields'][number]['kind'];

/** Those whose colours follow the value. */
export const ORDERED: readonly StyleType[] = ['classes', 'gradient', 'color-size', 'heatmap'];
/** Those whose symbols do not all have the same size. */
export const VARYING: readonly StyleType[] = ['size', 'color-size'];
/** Those that may show a value divided by another field. */
export const DIVIDED: readonly StyleType[] = ['classes', 'gradient', 'size', 'color-size'];

export type PaletteKey =
  'series' | 'strong' | 'sequential' | 'reversed' | 'diverging' | 'diverging-reversed' | 'custom';
/** The colours that a type can take, and that the policy and the deployment allow. */
export function palettesFor(type: StyleType, { policy, freeColors }: AllowedStyles): PaletteKey[] {
  const own: PaletteKey[] = ORDERED.includes(type)
    ? [
        ...(['sequential', 'reversed'] as const),
        ...(type === 'heatmap' ? [] : (['diverging', 'diverging-reversed'] as const)),
      ]
    : type === 'categories'
      ? ['series']
      : ['series', 'strong'];
  const kindOf = (key: PaletteKey): Palette['kind'] =>
    key === 'strong' || key === 'reversed' ? 'sequential' : key === 'diverging-reversed' ? 'diverging' : key;
  return [...own, ...(freeColors ? (['custom'] as const) : [])].filter(
    (key) => policy?.palettes?.includes(kindOf(key)) ?? true,
  );
}
export function paletteKeyOf({ type, palette }: Pick<StyleSpec, 'type' | 'palette'>): PaletteKey {
  if (palette.kind === 'diverging') return palette.reversed ? 'diverging-reversed' : 'diverging';
  // An ordered type draws those of the page as a sequence.
  if (palette.kind === 'series') return ORDERED.includes(type) ? 'sequential' : 'series';
  if (palette.kind === 'custom') return 'custom';
  if (!ORDERED.includes(type)) return 'strong';
  return palette.reversed ? 'reversed' : 'sequential';
}
/** `colors`: what to begin with, for those that the author chooses. */
export function paletteOf(key: PaletteKey, before: Palette, colors: () => string[]): Palette {
  const center = before.kind === 'diverging' ? before.center : 0;
  switch (key) {
    case 'series':
      return { kind: 'series' };
    case 'strong':
    case 'sequential':
    case 'reversed':
      return { kind: 'sequential', reversed: key === 'reversed' };
    case 'diverging':
    case 'diverging-reversed':
      return { kind: 'diverging', reversed: key === 'diverging-reversed', center };
    case 'custom':
      return { kind: 'custom', colors: colors() };
  }
}

/** The types that can draw this field on this shape, and that the policy allows. `kind` null: no field. */
export function typesFor(
  geometry: LayerFacts['geometry'],
  kind: Kind | null,
  allowed: AllowedStyles,
): StyleType[] {
  const fits = (type: StyleType) => {
    if (type === 'single') return true;
    if (type === 'heatmap') return geometry === 'point' && (kind === null || kind === 'number');
    if (type === 'categories') return kind === 'text' || kind === 'number';
    return kind === 'number' && (type !== 'dot-density' || geometry === 'polygon');
  };
  return styleTypeSchema.options.filter(
    (type) =>
      fits(type) && (allowed.policy?.types?.includes(type) ?? true) && palettesFor(type, allowed).length > 0,
  );
}

/** Points, within what the schema and the policy allow. */
export const sizesOf = (policy: LayerPolicy | null) => ({
  min: Math.max(0.25, policy?.size?.min ?? 0),
  max: Math.min(100, policy?.size?.max ?? 100),
});
/** What was chosen for a measure, and does not fit another one. */
export const forOtherMeasure = ({ method, palette }: StyleSpec): Partial<StyleSpec> => ({
  ...{ title: null, unit: null },
  ...(method === 'manual' && { method: 'natural-breaks', limits: null }),
  ...(palette.kind === 'diverging' && { palette: { ...palette, center: 0 } }),
});
/** The same style as another type, for this field. What the new type does not know is left behind. */
export function toType(
  before: StyleSpec,
  type: StyleType,
  chosen: string | null,
  geometry: LayerFacts['geometry'],
  allowed: AllowedStyles,
): StyleSpec {
  const neutral = neutralSpec(type);
  const field = type === 'single' ? null : chosen;
  const normalise = DIVIDED.includes(type) && before.field === field ? before.normalise : null;
  const isSame = before.field === field && before.normalise?.field === normalise?.field;
  const spec: StyleSpec = isSame ? before : { ...before, ...forOtherMeasure(before) };
  const varies = VARYING.includes(type);
  // One size for all says nothing of how they would vary.
  const size =
    varies && spec.size.min === spec.size.max
      ? geometry === 'line'
        ? { min: 2, max: 8 }
        : neutral.size
      : spec.size;
  const { min, max } = sizesOf(allowed.policy);
  const within = (points: number) => Math.min(Math.max(points, min), max);
  const keys = palettesFor(type, allowed);
  // As many chosen colours as the type before had uses.
  const isAlike =
    type === spec.type ||
    (ORDERED.includes(type) === ORDERED.includes(spec.type) && spec.palette.kind !== 'custom');
  const palette = isAlike ? spec.palette : neutral.palette;
  const key = paletteKeyOf({ type, palette });
  const isClassed = type === 'classes' && spec.type === 'classes';
  return {
    ...spec,
    type,
    field,
    second: type === 'color-size' ? field : null,
    normalise,
    ...(!isClassed && { method: 'natural-breaks', limits: null }),
    size: { min: within(size.min), max: within(size.max) },
    palette: keys.includes(key) ? palette : paletteOf(keys[0] ?? key, palette, () => ['#808080']),
  };
}
