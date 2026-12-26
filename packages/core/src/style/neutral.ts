import type { BlockOf, Placement } from '../schema/definition.ts';
import type { LayerSetting, MapContent } from '../schema/map.ts';
import type { StyleSpec, StyleType } from '../schema/style.ts';

// New objects each time: definitions are changed in place by recipes.

/** A style before any choice. Every type but `single` and `heatmap` waits for its `field`, `color-size` for `second` too. */
export const neutralSpec = (type: StyleType): StyleSpec => ({
  type,
  field: null,
  second: null,
  normalise: null,
  method: 'natural-breaks',
  classes: 5,
  limits: null,
  breaks: 'recompute',
  palette:
    type === 'single' || type === 'categories' ? { kind: 'series' } : { kind: 'sequential', reversed: false },
  opacity: 1,
  size: { min: 4, max: 30 },
  outline: { color: null, width: 0.5 },
  scales: { min: null, max: null },
  title: null,
  unit: null,
});

/** A layer of the web map, as it is there. `url`: null for what is not a feature layer (group, map image, tiles, WMS). */
export const neutralLayer = (key: string, url: string | null): LayerSetting => ({
  key,
  url,
  added: false,
  visible: null,
  opacity: null,
  filters: [],
  style: null,
  labels: null,
});

/** What is behind a map before any choice: that of its web map, or that of the organisation for a blank one. */
export const neutralBasemap = (webmap: string | null): MapContent['basemap']['source'] => ({
  from: webmap === null ? 'default' : 'web-map',
});

/** A map before any choice. `webmap` null: a blank one. */
export const newMapBlock = (
  id: string,
  placement: Placement,
  webmap: string | null = null,
): BlockOf<'map'> => ({
  ...{ id, type: 'map', mode: 'locked', alt: null, group: null, placement, webmap, extent: 'auto' },
  ...{ rotation: 0, projection: 'web-map', link: null, layers: [] },
  basemap: { source: neutralBasemap(webmap), opacity: 1, grey: false },
  decor: { legend: 'below', scaleBar: true, north: false, locator: false },
});
