import {
  type AppSettings,
  type LayerFacts,
  type LayerPolicy,
  neutralSpec,
  type Palette,
  type StyleSpec,
  type StyleType,
  sameLayer,
  styleTypeSchema,
} from '@mapstudio/core';

type Allowed = { policy: LayerPolicy | null; freeColors: boolean };
export type Fields = LayerFacts['fields'];
type Kind = Fields[number]['kind'];

const ORDERED: readonly StyleType[] = ['classes', 'gradient', 'color-size', 'heatmap'];
/** Those whose symbols do not all have the same size. */
export const VARYING: readonly StyleType[] = ['size', 'color-size'];
/** Those that may show a value divided by another field. */
export const DIVIDED: readonly StyleType[] = ['classes', 'gradient', 'size', 'color-size'];

export type PaletteKey =
  'series' | 'strong' | 'sequential' | 'reversed' | 'diverging' | 'diverging-reversed' | 'custom';
/** The colours that a type can take, and that the policy and the deployment allow. */
export function palettesFor(type: StyleType, { policy, freeColors }: Allowed): PaletteKey[] {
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
export function typesFor(geometry: LayerFacts['geometry'], kind: Kind | null, allowed: Allowed): StyleType[] {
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
  allowed: Allowed,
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

// ---- The limits between classes

const tidy = (value: number) => Number(value.toPrecision(12)) + 0;
/** Of a press on an arrow: a power of ten, from 50 to 500 of them between the two ends. */
export const stepOf = (low: number, high: number): number =>
  high > low ? 10 ** Math.floor(Math.log10((high - low) / 50)) : 1;
/** Between what a limit must stay, without reaching either. */
export const roomOf = (
  limits: readonly number[],
  i: number,
  [low, high]: readonly [number, number],
): [number, number] => [limits[i - 1] ?? Math.min(low, limits[i] ?? low), limits[i + 1] ?? high];
/** The same limits, with this one there, or as near as its neighbours let it. */
export function moveLimit(
  limits: readonly number[],
  i: number,
  to: number,
  ends: readonly [number, number],
): number[] {
  const step = stepOf(...ends);
  const [above, below] = roomOf(limits, i, ends);
  let next = tidy(Math.round(to / step) * step);
  if (next <= above) next = tidy((Math.floor(above / step + 1e-9) + 1) * step);
  if (next >= below) next = tidy((Math.ceil(below / step - 1e-9) - 1) * step);
  // Not even one step between the two.
  if (next <= above || next >= below) return [...limits];
  return limits.with(i, next);
}
/** The limits by hand: as many classes as they make. */
export const toLimits = (spec: StyleSpec, limits: readonly number[]): StyleSpec => ({
  ...spec,
  method: 'manual',
  classes: limits.length + 1,
  limits: [...limits],
});

// Whole words, once the accents are gone. A digit ends a word: « part2024 ».
const RATIO =
  /%|(?<![a-z])(p(our)? 1[ 0]*0(?!\d)|(taux|part|ratio|densite|moyenne|mediane|par habitant|indice|pct|rate|percent)(?![a-z]))/;
const saysRatio = (text: string) =>
  RATIO.test(
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/[^a-z\d%]+/g, ' '),
  );
/** Which fields of a layer are ratios. The catalogue has the last word, then the alias and the name. Null: not known. */
export function ratiosOf(url: string | null, indicators: AppSettings['indicators'], fields: Fields) {
  const known = new Map<string, boolean>();
  for (const { name, alias } of fields)
    if (saysRatio(alias) || saysRatio(name)) known.set(name.toLowerCase(), true);
  for (const { source, measure, additivity } of indicators) {
    if (url === null || additivity === 'none' || !('field' in measure)) continue;
    if (sameLayer(source.layerUrl, url)) known.set(measure.field.toLowerCase(), additivity === 'ratio');
  }
  return (field: string): boolean | null => known.get(field.toLowerCase()) ?? null;
}

/** The fields of a style that its layer no longer has. */
export const isLost = ({ field, second, normalise }: StyleSpec, fields: Fields): boolean =>
  [field, second, normalise?.field].some(
    (name) => name != null && !fields.some((one) => one.name.toLowerCase() === name.toLowerCase()),
  );
