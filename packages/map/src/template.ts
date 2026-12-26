import { getGpPrintParams, getPrintCache } from '@arcgis/core/rest/print.js';
import { MAX_TEMPLATE, NO_ROWS } from '@mapstudio/core';
import { MapError } from './errors.ts';
import type { AnyLayer } from './facts.ts';
import { finished, type PrintRequest, parametersOf, printError } from './print.ts';
import { renewCredentials } from './session.ts';
import { drawn, type OpenMap, viewOf, within } from './view.ts';

export type TemplateRequest = Pick<PrintRequest, 'widthMm' | 'heightMm' | 'url'> & {
  /** Each entity has its own scale: the ranges of the layers are told, and whoever prints it judges them. */
  isAnyScale: boolean;
};
type Range = { minScale: number; maxScale: number };
type Ranged = AnyLayer & { effectiveScaleRange?: Range };
type WrittenLayer = Record<string, unknown> &
  Partial<Range> & { id?: string; type?: string; layerDefinition?: { definitionExpression?: string } | null };

const TOKEN_KEY = /^(access_?|refresh_?)?token$/i;
const tokenless = (text: string) =>
  JSON.parse(text, (key, value) => (TOKEN_KEY.test(key) ? undefined : value));

const isIn = (layer: AnyLayer): boolean => {
  const parent = layer.parent as (AnyLayer & { visible?: boolean }) | null;
  return layer.visible && (parent?.type !== 'group' || isIn(parent));
};
/** What the SDK would settle here once and for all, for the scale of now. */
function dependsOnScale(layer: AnyLayer): boolean {
  const { visualVariables = [] } = (layer.renderer?.toJSON() ?? {}) as {
    visualVariables?: { minSize?: unknown; maxSize?: unknown }[];
  };
  if (
    visualVariables.some(({ minSize, maxSize }) =>
      [minSize, maxSize].some((size) => typeof size === 'object'),
    )
  )
    return true;
  const parts = (layer.allSublayers ?? []) as Iterable<Partial<Range> & { visible?: boolean }>;
  return [...parts].some(({ visible, minScale, maxScale }) => visible && (minScale || maxScale));
}

/**
 * This map as the print service receives it, without any token, for a server that prints it elsewhere and for others.
 * The map is to be closed after it.
 */
export function templateOf(map: OpenMap, request: TemplateRequest, signal: AbortSignal): Promise<string> {
  const work = async (all: AbortSignal): Promise<string> => {
    const view = viewOf(map);
    const isBase = (layer: AnyLayer) =>
      [...(view.map?.basemap?.baseLayers ?? []), ...(view.map?.basemap?.referenceLayers ?? [])].includes(
        layer as never,
      );
    const layers = ((view.map?.allLayers.toArray() ?? []) as Ranged[]).filter(
      (layer) => layer.type !== 'group' && isIn(layer),
    );
    const ranges = new Map<string, Range>();
    if (request.isAnyScale) {
      const ratio = view.scale / map.extent().scale;
      for (const layer of layers) {
        if (dependsOnScale(layer)) throw new MapError('unsupported', layer.id, 'a drawing for one scale');
        const { minScale = 0, maxScale = 0 } = layer.effectiveScaleRange ?? layer;
        // Those of the background are never fitted to the view.
        const by = isBase(layer) ? 1 : ratio;
        ranges.set(layer.id, { minScale: minScale / by, maxScale: maxScale / by });
      }
      for (const layer of (view.map?.allLayers.toArray() ?? []) as AnyLayer[])
        if (layer.minScale || layer.maxScale) Object.assign(layer, { minScale: 0, maxScale: 0 });
      await drawn(view, all);
    }
    await renewCredentials();
    const service = await getPrintCache(request.url, { signal: all });
    const { Web_Map_as_JSON } = await getGpPrintParams(
      parametersOf(map, { ...request, dpi: 300, format: 'pdf' }),
      service,
    );
    const written = tokenless(finished(String(Web_Map_as_JSON))) as { operationalLayers?: WrittenLayer[] };
    const found = new Set<string>();
    for (const layer of written.operationalLayers ?? []) {
      const id = String(layer.id ?? '');
      // One layer may be written as several, each with its name before its own.
      const own = layers
        .filter((one) => id.startsWith(one.id))
        .toSorted((a, b) => b.id.length - a.id.length)[0]?.id;
      // Its filter is filled in by its name.
      const isLost = own !== id && layer.layerDefinition?.definitionExpression?.endsWith(NO_ROWS);
      // A picture, or the rows themselves: those of this place only, and rows never go to the service.
      if (layer.type === 'image' || layer.featureCollection || own === undefined || isLost)
        throw new MapError('unsupported', own ?? null, 'not read by its address');
      found.add(own);
      Object.assign(layer, ranges.get(own));
    }
    // Still out of its range, or unknown to the SDK: it would be missing without a word.
    const missing = request.isAnyScale && layers.find(({ id }) => !found.has(id));
    if (missing) throw new MapError('unsupported', missing.id, 'not written');
    const text = JSON.stringify(written);
    if (text.length > MAX_TEMPLATE) throw new MapError('too-heavy');
    return text;
  };
  return within(signal, () => null, work).catch((error: unknown) => {
    signal.throwIfAborted();
    throw printError(map, error).error;
  });
}
