import type Graphic from '@arcgis/core/Graphic.js';
import type FeatureLayer from '@arcgis/core/layers/FeatureLayer.js';
import { readsElsewhere } from '@mapstudio/core';
import { MapError } from './errors.ts';
import type { StatisticsSource } from './statistics.ts';
import { type OpenMap, viewOf, within } from './view.ts';

function layerIn(map: OpenMap, { key, mayRead }: StatisticsSource): FeatureLayer {
  const facts = map.layers().find((layer) => layer.key === key);
  if (!facts) throw new MapError('not-found', key);
  if (!mayRead(facts)) throw new MapError('forbidden', key, 'policy');
  const layer = viewOf(map).map?.findLayerById(key) as FeatureLayer | null | undefined;
  if (layer?.type !== 'feature') throw new MapError('unsupported', key);
  return layer;
}

/**
 * What an expression writes for one feature of a layer, before it is kept. Null: it is wrong, or reads something else
 * than its feature. Empty: also when the layer has no feature.
 */
export const tryLabel = (
  map: OpenMap,
  source: StatisticsSource,
  expression: string,
  signal: AbortSignal,
): Promise<string | null> =>
  within(
    signal,
    () => source.key,
    async (signal) => {
      const layer = layerIn(map, source);
      if (readsElsewhere(expression)) return null;
      const { createArcadeExecutor, createArcadeProfile } = await import('@arcgis/core/arcade.js');
      const executor = await createArcadeExecutor(expression, createArcadeProfile('labeling')).catch(
        () => null,
      );
      signal.throwIfAborted();
      if (!executor || executor.isAsync) return null;
      const known = new Set(layer.fields.map(({ name }) => name.toLowerCase()));
      if (executor.fieldsUsed.some((name) => !known.has(name.toLowerCase()))) return null;
      const query = layer.createQuery();
      Object.assign(query, { num: 1, returnGeometry: executor.geometryUsed, outFields: executor.fieldsUsed });
      const { features } = await layer.queryFeatures(query as never, { signal });
      const [feature] = features as Graphic[];
      if (!feature) return '';
      try {
        const { spatialReference } = viewOf(map);
        const text = executor.execute(
          { $feature: feature, $view: { scale: viewOf(map).scale } },
          { spatialReference },
        );
        return typeof text === 'object' && text !== null ? null : `${text ?? ''}`;
      } catch {
        return null;
      }
    },
  );

/**
 * How many features of a layer are in its frame.
 * ponytail: labels that would cover others are not drawn, and are counted here: the SDK does not say which ones.
 */
export const labelledIn = (map: OpenMap, source: StatisticsSource, signal: AbortSignal): Promise<number> =>
  within(
    signal,
    () => source.key,
    async () => {
      const layer = layerIn(map, source);
      const view = viewOf(map);
      const drawn = await view.whenLayerView(layer);
      return drawn.queryFeatureCount({ geometry: view.extent } as never);
    },
  );
