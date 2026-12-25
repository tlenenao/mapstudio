import {
  type Label,
  type LayerFacts,
  type LayerSetting,
  type MapStyle,
  mapStyleSchema,
  neutralLayer,
  type PolicyProblem,
  type Renderer,
  rgbOf,
  type StyleList,
  styleListSchema,
} from '@mapstudio/core';
import { ApiFailure, type SignedRequest } from '../persistence/api.ts';

/** A style that the person sees. `mine`: they may publish it again, and retire it. */
export type Shared = StyleList['items'][number];
/** Rejects with an `ApiFailure` only. */
export function createStyleClient(request: SignedRequest) {
  return {
    /** Those of the layer at this address, the last version of each. */
    async list(layer: string): Promise<Shared[]> {
      const response = await request('GET', `/api/styles?${new URLSearchParams({ layer })}`);
      try {
        return styleListSchema.parse(await response.json()).items;
      } catch {
        // Not from the service: a proxy, an access point.
        throw new ApiFailure('unavailable');
      }
    },
    /** `base`: the version that this one replaces. Null: a new style. */
    async save(base: Pick<MapStyle, 'id' | 'version'> | null, content: MapStyle): Promise<void> {
      const from = base && { id: base.id, version: base.version };
      await request('POST', '/api/styles', { body: { base: from, content } });
    },
    async retire({ id, version }: Pick<MapStyle, 'id' | 'version'>): Promise<void> {
      await request('POST', `/api/styles/${id}/retire`, { body: { base: version } });
    },
  };
}

/**
 * The style of a layer, to be kept. That its symbols were changed by hand is not: they are the drawing itself.
 * Null: there is nothing to keep, or it does not fit.
 */
export function styleFrom(
  layer: LayerSetting | null,
  about: Pick<MapStyle, 'id' | 'version' | 'name' | 'groups'>,
): MapStyle | null {
  if (!layer?.style || layer.url === null) return null;
  const { spec, renderer } = layer.style;
  const labels = layer.labels === 'none' ? null : layer.labels;
  return mapStyleSchema.safeParse({ ...about, layer: layer.url, spec, renderer, labels }).data ?? null;
}
const refOf = ({ id, version }: Pick<MapStyle, 'id' | 'version'>) => `${id}@${version}`;
/** A copy: a later version of the style changes no infographic. */
export function applyStyle(setting: LayerSetting, style: MapStyle): void {
  const { spec, renderer, labels } = structuredClone(style);
  setting.style = { from: refOf(style), spec, renderer, edited: false };
  if (labels) setting.labels = labels;
}
export const isFrom = (from: string | null, style: MapStyle): boolean => from === refOf(style);
/** The last version of the style that a layer took, if it took an older one. */
export function newerOf(from: string | null, items: readonly Shared[]): MapStyle | null {
  const [id, version] = from?.split('@') ?? [];
  return items.find(({ style }) => style.id === id && style.version > Number(version))?.style ?? null;
}

/** Every field that a drawing reads, wherever it is: `field`, `field1`, `normalizationField`. */
function fieldsOf(renderer: Renderer): string[] {
  const found: string[] = [];
  JSON.stringify(renderer, (key, value) => {
    if (/^(field\d?|normalizationField)$/.test(key) && typeof value === 'string') found.push(value);
    return value;
  });
  return found;
}
type Refusal = PolicyProblem['kind'];
/** Why this layer cannot take a style. Null: it can. `judge`: what the policies say of a setting. */
export function obstacleOf(
  { spec, renderer, labels }: MapStyle,
  layer: LayerFacts,
  judge: (setting: LayerSetting) => Refusal | undefined,
): 'field' | Refusal | null {
  const names = new Set(layer.fields.map(({ name }) => name.toLowerCase()));
  const read = [
    ...[spec?.field, spec?.second, spec?.normalise?.field, ...fieldsOf(renderer)],
    // ponytail: an expression may read others. The labels are then empty.
    labels?.text.from === 'field' ? labels.text.field : null,
  ];
  if (read.some((name) => name && !names.has(name.toLowerCase()))) return 'field';
  const style = { from: null, spec, renderer, edited: false };
  return judge({ ...neutralLayer(layer.key, layer.url), style, labels }) ?? null;
}

type Shape = 'point' | 'line' | 'polygon';
/** Of the features: a circle over a filled area says that there is an area. */
function shapeOf(renderer: Renderer): Shape {
  if (renderer.type === 'heatmap') return 'point';
  if (renderer.type === 'dotDensity' || 'backgroundFillSymbol' in renderer) return 'polygon';
  const symbol =
    renderer.type === 'simple'
      ? renderer.symbol
      : ((renderer.type === 'uniqueValue' ? renderer.uniqueValueInfos : renderer.classBreakInfos)[0]
          ?.symbol ?? renderer.defaultSymbol);
  return symbol?.type === 'esriSMS' ? 'point' : symbol?.type === 'esriSLS' ? 'line' : 'polygon';
}
const PLACES: Record<Shape, Partial<Record<Label['placement'], string>>> = {
  point: {
    above: 'esriServerPointLabelPlacementAboveCenter',
    center: 'esriServerPointLabelPlacementCenterCenter',
    below: 'esriServerPointLabelPlacementBelowCenter',
    right: 'esriServerPointLabelPlacementCenterRight',
  },
  line: {
    above: 'esriServerLinePlacementAboveAlong',
    center: 'esriServerLinePlacementCenterAlong',
    below: 'esriServerLinePlacementBelowAlong',
  },
  polygon: {},
};
const rgba = (hex: string) => [...rgbOf(hex), 255];
/** A label class of the ArcGIS REST API. It has no word for « never twice ». */
function labelClassOf({ text, font, bold, size, color, halo, placement, scales }: Label, shape: Shape) {
  const place = shape === 'polygon' ? 'esriServerPolygonPlacementAlwaysHorizontal' : PLACES[shape][placement];
  return {
    labelExpressionInfo: {
      expression: text.from === 'field' ? `$feature[${JSON.stringify(text.field)}]` : text.expression,
    },
    ...(place ? { labelPlacement: place } : {}),
    // There, the smallest scale is the farthest. Zero: no limit.
    ...{ minScale: scales.max ?? 0, maxScale: scales.min ?? 0 },
    symbol: {
      ...{ type: 'esriTS', color: rgba(color) },
      ...(halo ? { haloColor: rgba(halo.color), haloSize: halo.width } : {}),
      font: { family: font, size, style: 'normal', weight: bold ? 'bold' : 'normal' },
    },
  };
}
/** The `drawingInfo` of a layer, for another tool. Without its address. */
export function exportDrawingInfo({ style, labels, opacity }: LayerSetting): Blob {
  const renderer = style?.renderer ?? null;
  const info = {
    renderer,
    labelingInfo: renderer && labels && labels !== 'none' ? [labelClassOf(labels, shapeOf(renderer))] : null,
    transparency: Math.round(100 * (1 - (opacity ?? 1))),
  };
  return new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' });
}
