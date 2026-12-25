import type { LayerFacts } from '../map/layer.ts';
import type { Label } from '../schema/style.ts';
import { rgbOf } from './palette.ts';

/** On 100 cm² of paper: with more of them, nobody reads the map. */
export const MAX_LABELS = 60;
/** How many labels there would be on 100 cm², for as many features in a frame in millimetres. */
export const labelDensity = (features: number, widthMm: number, heightMm: number): number =>
  (features * 10_000) / (widthMm * heightMm);

// The fields of the feature, whose names mean nothing else.
const OWN = /\$feature\s*(\.\s*\w+|\[\s*("[^"]*"|'[^']*')\s*\])/gi;
// By name, called or not: a function may be kept in a variable.
const ELSEWHERE = /featureset|\b(portal|getuser|import)\b|\$(?!(feature|view)\b)[a-z]/i;
/** Whether an expression reads something else than its feature: another layer, the portal, the person. */
export const readsElsewhere = (expression: string): boolean => ELSEWHERE.test(expression.replace(OWN, ' '));

const PLACES = {
  point: {
    auto: 'esriServerPointLabelPlacementAboveRight',
    above: 'esriServerPointLabelPlacementAboveCenter',
    center: 'esriServerPointLabelPlacementCenterCenter',
    below: 'esriServerPointLabelPlacementBelowCenter',
    right: 'esriServerPointLabelPlacementCenterRight',
  },
  line: {
    auto: 'esriServerLinePlacementAboveAlong',
    above: 'esriServerLinePlacementAboveAlong',
    center: 'esriServerLinePlacementCenterAlong',
    below: 'esriServerLinePlacementBelowAlong',
  },
  polygon: { auto: 'esriServerPolygonPlacementAlwaysHorizontal' },
} satisfies Record<string, Partial<Record<Label['placement'], string>>>;
/** Where a label can be on this shape. */
export const placementsOf = (geometry: NonNullable<LayerFacts['geometry']>) =>
  Object.keys(PLACES[geometry]) as Label['placement'][];

/**
 * `drawingInfo.labelingInfo` of the ArcGIS REST API. `ratio`: from a scale on paper to that of a view, 1 for a print
 * and 2 where the page is seen at half its size. The text then keeps its size against the map.
 */
export function labelingInfoOf(
  { text, font, bold, size, color, halo, placement, scales, once }: Label,
  geometry: LayerFacts['geometry'],
  ratio = 1,
): unknown[] {
  if (geometry === null || (text.from === 'arcade' && readsElsewhere(text.expression))) return [];
  const places: Partial<Record<Label['placement'], string>> = PLACES[geometry];
  const rgba = (hex: string) => [...rgbOf(hex), 255];
  return [
    {
      labelExpressionInfo: {
        expression: text.from === 'field' ? `$feature[${JSON.stringify(text.field)}]` : text.expression,
      },
      labelPlacement: places[placement] ?? PLACES[geometry].auto,
      repeatLabel: !once,
      // There, the smallest scale is the farthest. Zero: no limit. At its limit, a label is shown.
      minScale: (scales.max ?? 0) * ratio * (1 + 1e-6),
      maxScale: (scales.min ?? 0) * ratio * (1 - 1e-6),
      symbol: {
        ...{ type: 'esriTS', color: rgba(color) },
        ...(halo && { haloColor: rgba(halo.color), haloSize: halo.width / ratio }),
        font: { family: font, size: size / ratio, style: 'normal', weight: bold ? 'bold' : 'normal' },
      },
    },
  ];
}
