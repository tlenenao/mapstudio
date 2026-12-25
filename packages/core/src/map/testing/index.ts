// Imaginary layers and renderers, and renderers drawn at random from a seed.
import type { LayerSetting } from '../../schema/map.ts';
import type { MapSymbol, Renderer } from '../../schema/renderer.ts';
import type { StyleSpec } from '../../schema/style.ts';
import { neutralLayer, neutralSpec } from '../../style/neutral.ts';
import type { LayerFacts } from '../layer.ts';

type Rgba = [number, number, number, number];
export const line = (color: Rgba | null, width = 0.5): Extract<MapSymbol, { type: 'esriSLS' }> => ({
  ...{ type: 'esriSLS', style: 'esriSLSSolid', color, width },
});
export const fill = (color: Rgba | null, outline?: Rgba): Extract<MapSymbol, { type: 'esriSFS' }> => ({
  ...{ type: 'esriSFS', style: 'esriSFSSolid', color },
  ...(outline && { outline: line(outline) }),
});
export const marker = (color: Rgba | null, size = 8): Extract<MapSymbol, { type: 'esriSMS' }> => ({
  ...{ type: 'esriSMS', style: 'esriSMSCircle', color, size },
  outline: { color: [255, 255, 255, 255], width: 0.5 },
});

export const ZONES: LayerFacts = {
  ...{ key: 'zones', url: 'https://maps.example/server/rest/services/z/FeatureServer/0', title: 'Zones' },
  geometry: 'polygon',
  fields: [
    { name: 'rate', alias: 'Taux de réparation', kind: 'number' },
    { name: 'repairs', alias: 'Réparations', kind: 'number' },
    { name: 'people', alias: 'Habitants', kind: 'number' },
    { name: 'kind', alias: 'Type d’atelier', kind: 'text' },
  ],
  ...{ nameField: null, sublayers: [], problem: null },
};
export const withRenderer = (
  renderer: Renderer,
  spec: Partial<StyleSpec> | null = {},
  changes: Partial<LayerSetting> = {},
): LayerSetting => ({
  ...neutralLayer('zones', ZONES.url),
  style: { from: null, spec: spec && { ...neutralSpec('single'), ...spec }, renderer, edited: false },
  ...changes,
});
const SHADES: Rgba[] = [
  [198, 212, 225, 255],
  [155, 179, 204, 255],
  [71, 116, 163, 255],
  [29, 85, 142, 255],
];
export const classes = (min: number, ...limits: number[]): Extract<Renderer, { type: 'classBreaks' }> => ({
  ...{ type: 'classBreaks', field: 'rate', minValue: min },
  classBreakInfos: limits.map((classMaxValue, i) => ({
    classMaxValue,
    symbol: fill(SHADES[i % 4] as Rgba, [255, 255, 255, 255]),
  })),
});
export const LIMITS_10_20_40 = classes(1.5, 10, 20, 40, 81);
export const colorInfo = {
  type: 'colorInfo' as const,
  field: 'rate',
  stops: [
    { value: 0, color: SHADES[0] as Rgba },
    { value: 80, color: SHADES[3] as Rgba },
  ],
};
export const sizeInfo = {
  ...{ type: 'sizeInfo' as const, field: 'repairs' },
  ...{ minDataValue: 0, maxDataValue: 100, minSize: 0, maxSize: 30 },
};
const RED: Rgba = [180, 71, 15, 255];
const BLUE: Rgba = [31, 90, 150, 255];
/** One renderer for each type of style. */
export const TYPES: Record<string, Renderer> = {
  single: { type: 'simple', symbol: marker(RED) },
  categories: {
    ...{ type: 'uniqueValue', field1: 'kind', defaultSymbol: fill([200, 200, 200, 255]) },
    uniqueValueInfos: ['Vélos', 'Téléphones', 'Ordinateurs et petit matériel'].map((value, i) => ({
      ...{ value, symbol: fill([RED, BLUE, SHADES[1] as Rgba][i] as Rgba, [255, 255, 255, 255]) },
    })),
  },
  classes: LIMITS_10_20_40,
  gradient: { type: 'simple', symbol: fill(RED), visualVariables: [colorInfo] },
  size: { type: 'simple', symbol: marker(BLUE), visualVariables: [sizeInfo] },
  'color-size': { type: 'simple', symbol: marker(BLUE), visualVariables: [colorInfo, sizeInfo] },
  'dot-density': {
    ...{ type: 'dotDensity', dotValue: 100, legendOptions: { unit: 'personnes' } },
    attributes: [
      { field: 'repairs', color: RED },
      { field: 'people', color: BLUE },
    ],
  },
  heatmap: {
    ...{ type: 'heatmap', radius: 10, minDensity: 0, maxDensity: 1 },
    colorStops: [
      { ratio: 0, color: [180, 71, 15, 0] },
      { ratio: 1, color: RED },
    ],
  },
};

/** The same numbers for the same seed, from 0 to 1. */
export function randomOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
export function randomRenderer(random: () => number): Renderer {
  const int = (max: number) => Math.floor(random() * max);
  const color = (): Rgba => [int(256), int(256), int(256), int(4) ? 255 : int(256)];
  const symbol = (kind = int(3)): MapSymbol => {
    const outline = int(2) ? { outline: line(int(5) ? color() : null, random() * 3) } : {};
    if (kind === 0) return { ...fill(color()), ...outline };
    if (kind === 1) return line(color(), random() * 6);
    const styles = ['Circle', 'Cross', 'Diamond', 'Square', 'Triangle', 'X'] as const;
    const style = `esriSMS${styles[int(6)] as (typeof styles)[number]}` as const;
    return { ...marker(color(), random() * 20), style, angle: int(360), ...outline };
  };
  const scale = 10 ** (int(9) - 3);
  const values = (count: number) => {
    const all = Array.from({ length: count }, () => (random() - (int(2) ? 0.5 : 0)) * scale);
    return [...new Set(all.map((value) => (int(2) ? value : Number(value.toPrecision(2)))))].sort(
      (a, b) => a - b,
    );
  };
  const stops = <T>(make: () => T) => {
    const found = values(2 + int(5));
    return (found.length > 1 ? found : [0, scale]).map((value) => ({ value, ...make() }));
  };
  const all = [
    { type: 'colorInfo' as const, field: 'rate', stops: stops(() => ({ color: color() })) },
    { type: 'sizeInfo' as const, field: 'repairs', stops: stops(() => ({ size: random() * 30 })) },
    {
      ...{ type: 'transparencyInfo' as const, field: 'people' },
      stops: stops(() => ({ transparency: random() * 100 })),
    },
  ];
  const visualVariables = all.filter(() => int(3) === 0);
  const variables = visualVariables.length > 0 ? { visualVariables } : {};
  const others = int(2) ? { defaultSymbol: symbol(), defaultLabel: int(2) ? 'Non disponible' : null } : {};
  const kind = int(3);
  const type = int(5);
  if (type === 0) return { type: 'simple', symbol: symbol(), ...variables };
  if (type === 1)
    return {
      ...{ type: 'uniqueValue', field1: 'kind', ...others, ...variables },
      uniqueValueInfos: Array.from({ length: int(14) }, (_, i) => ({
        ...{ value: `v${i}`, symbol: symbol(kind) },
        ...(int(2) && { label: `Atelier ${String.fromCharCode(65 + i)}` }),
      })),
    };
  if (type === 2) {
    const [first = 0, ...limits] = values(3 + int(6));
    const ends = limits.length > 0 ? limits : [first + 1];
    return {
      ...{ type: 'classBreaks', field: 'rate', minValue: first, ...others, ...variables },
      classBreakInfos: ends.map((classMaxValue, i) => {
        const before = ends[i - 1] ?? first;
        const gap = { classMinValue: before + (classMaxValue - before) * 0.25 };
        return { classMaxValue, symbol: symbol(kind), ...(int(4) ? {} : gap) };
      }),
    };
  }
  if (type === 3)
    return {
      ...{ type: 'heatmap', radius: 10, minDensity: 0, maxDensity: 1 },
      colorStops: [0, 0.3, 1].map((ratio) => ({ ratio, color: color() })),
    };
  return {
    ...{ type: 'dotDensity', dotValue: 1 + int(500) },
    attributes: ['rate', 'repairs'].slice(int(2)).map((field) => ({ field, color: color() })),
    ...(int(2) && { referenceScale: 1000 * (1 + int(500)) }),
  };
}
