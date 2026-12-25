// The smallest real map, for the tests of the session: `openMap` does not need it.
import * as reactiveUtils from '@arcgis/core/core/reactiveUtils.js';
import identityManager from '@arcgis/core/identity/IdentityManager.js';
import type FeatureLayer from '@arcgis/core/layers/FeatureLayer.js';
import type { RequestOptions } from '@arcgis/core/request/types.js';
import esriRequest from '@arcgis/core/request.js';
import MapView from '@arcgis/core/views/MapView.js';
import WebMap from '@arcgis/core/WebMap.js';
import { mapError } from '../errors.ts';

export type Shown = { title: string; features: number; problem: string | null };
let view: MapView | undefined;

/** Opens this web map in place of the one before, and waits until it is drawn. */
export async function show(container: HTMLDivElement, id: string): Promise<Shown[]> {
  view?.destroy();
  view = new MapView({ container, ui: { components: [] } });
  // Not in the constructor: its type refuses a WebMap under `exactOptionalPropertyTypes`.
  (view as { map: unknown }).map = new WebMap({ portalItem: { id } });
  await view.when().catch((error: unknown) => Promise.reject(mapError(error)));
  return drawn();
}
export async function drawn(): Promise<Shown[]> {
  const shown = view;
  if (!shown?.map) throw new Error('No map');
  await reactiveUtils.whenOnce(() => !shown.updating);
  return Promise.all(
    shown.map.allLayers
      .filter(({ type, visible }) => type === 'feature' && visible)
      .toArray()
      .map(async (layer) => {
        const title = layer.title ?? '';
        if (layer.loadError) return { title, features: 0, problem: mapError(layer.loadError).code };
        const layerView = await shown.whenLayerView(layer as FeatureLayer);
        return { title, features: await layerView.queryFeatureCount(), problem: null };
      }),
  );
}
export async function move(x: number): Promise<void> {
  if (!view?.center) return;
  await view.goTo([(view.center.longitude ?? 0) + x, view.center.latitude ?? 0], { animate: false });
}
/** One request of the SDK, as any of its modules makes them. */
export const ask = (
  url: string,
  options: Pick<RequestOptions, 'method' | 'responseType'> = {},
): Promise<string> =>
  esriRequest(url, { query: { f: 'json' }, ...options }).then(
    () => 'ok',
    (error: unknown) => mapError(error).code,
  );
/** Whether a print would find a token for this layer. */
export const holdsToken = (url: string): boolean => !!identityManager.findCredential(url)?.token;
