// What the print service can draw as the screen does. The lists say what is allowed: anything unknown is refused.
// Read again at each update of the SDK: a test compares this version with that of the map package.
// Source: « Known Limitations » of https://developers.arcgis.com/javascript/latest/references/core/rest/print/
// read on 2026-12-24, the same text as in `rest/print.d.ts` of the package 5.2.13.
// « Not documented » marks what that page does not say: nothing was printed to check it.
export const PRINT_LIMITS_VERSION = '5.2.13';

export type PrintProblemKind =
  | 'layer-type'
  | 'group'
  | 'renderer'
  | 'theme'
  | 'blend-mode'
  | 'effect-and-blend'
  | 'pixel-filter'
  | 'turned-image'
  | 'effect'
  | 'binning'
  | 'cluster'
  | 'pie-chart'
  | 'heatmap'
  | 'tracks'
  | 'spike'
  | 'raster-basemap'
  | 'grey-basemap';
export type PrintProblem = {
  // Blocking: not printed, or wrongly. Info: printed as an image.
  level: 'blocking' | 'info';
  kind: PrintProblemKind;
  // Its key. Null: the basemap.
  layer: string | null;
};
export type PrintFacts = {
  // Of the ground, in degrees.
  rotation: number;
  layers: readonly {
    key: string;
    // Type of the layer in the SDK.
    kind: string;
    // Type of its renderer, as the service or the SDK writes it. Null: a layer that has none, such as tiles.
    renderer: string | null;
    // Of any visual variable, or of the renderer for `univariate-color-size`: the least printable one.
    theme: string | null;
    blendMode: string;
    // On the layer or on some of its features.
    effect: boolean;
    reduction: 'cluster' | 'binning' | null;
    pixelFilter: boolean;
    // Features joined along their tracks.
    tracks: boolean;
    // It has labels or symbols with an angle of their own.
    turned: boolean;
  }[];
  basemap: { raster: boolean; grey: boolean };
};

// Not documented one by one: the layers that `rest/print.js` 5.2.13 sends as such, and the containers of others.
// The few that it would photograph (OGC features, media, routes) stay refused until someone prints one.
const LAYERS = new Set([
  'bing-maps',
  'catalog',
  'catalog-footprint',
  'csv',
  'feature',
  'geojson',
  'graphics',
  'group',
  'imagery',
  'imagery-tile',
  'kml',
  'map-image',
  'map-notes',
  'open-street-map',
  'sketch',
  'stream',
  'subtype-group',
  'tile',
  'vector-tile',
  'web-tile',
  'wfs',
  'wms',
  'wmts',
]);
// Without a renderer, nobody knows how they are drawn.
const NEED_RENDERER = new Set(['csv', 'feature', 'geojson', 'stream', 'wfs']);
const RENDERERS = new Set([
  'simple',
  'uniqueValue',
  'classBreaks',
  'dotDensity',
  'heatmap',
  'pieChart',
  // Of images. Not documented: the page only says that image layers are printed.
  'rasterColormap',
  'rasterShadedRelief',
  'rasterStretch',
  'vectorField',
]);
// The page refuses `above-and-below`. Not documented: `above` and `below`, its halves, refused too.
// Not documented either: `extremes` and `reference-size`, on which the page puts no limit.
const THEMES = new Set(['high-to-low', 'centered-on', 'extremes', 'reference-size', 'spike']);
// The page also lists the fifteen others, as not supported.
const BLEND_MODES = new Set([
  'color',
  'color-burn',
  'color-dodge',
  'darken',
  'difference',
  'exclusion',
  'hard-light',
  'hue',
  'lighten',
  'luminosity',
  'multiply',
  'normal',
  'overlay',
  'saturation',
  'screen',
  'soft-light',
]);

/** What of a map, as it is shown, a print would lose or turn into an image. Hidden layers do not count. */
export function printableProblems({ rotation, layers, basemap }: PrintFacts): PrintProblem[] {
  const turnedMap = rotation % 360 !== 0;
  const problems: PrintProblem[] = [];
  for (const layer of layers) {
    const add = (level: PrintProblem['level'], kind: PrintProblemKind) =>
      problems.push({ level, kind, layer: layer.key });
    // `class-breaks` for the SDK, `classBreaks` for the service.
    const renderer =
      layer.renderer?.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()) ?? null;
    const blendMode = layer.blendMode.toLowerCase();
    const blended = blendMode !== 'normal';

    if (!LAYERS.has(layer.kind)) {
      add('blocking', 'layer-type');
      continue;
    }
    if (layer.kind === 'group') {
      if (blended || layer.effect) add('blocking', 'group');
      continue;
    }
    if (renderer === null ? NEED_RENDERER.has(layer.kind) : !RENDERERS.has(renderer))
      add('blocking', 'renderer');
    if (layer.theme !== null && !THEMES.has(layer.theme)) add('blocking', 'theme');
    if (!BLEND_MODES.has(blendMode)) add('blocking', 'blend-mode');
    if (layer.effect && blended) add('blocking', 'effect-and-blend');
    if (layer.pixelFilter) add('blocking', 'pixel-filter');

    const images: PrintProblemKind[] = [];
    if (layer.effect && !blended) images.push('effect');
    // Clusters: documented for GeoJSON layers and for servers up to 10.9.0. The facts do not give the server.
    if (layer.reduction) images.push(layer.reduction);
    if (renderer === 'pieChart') images.push('pie-chart');
    if (layer.tracks) images.push('tracks');
    // Not documented, except that the legend loses them: `rest/print.js` photographs areas drawn with spikes.
    if (layer.theme === 'spike') images.push('spike');
    for (const kind of images) add('info', kind);
    // Not documented, and `rest/print.js` sends it as features: the server makes the image. So it can be turned.
    if (renderer === 'heatmap') add('info', 'heatmap');
    if (turnedMap && images.length > 0 && layer.turned) add('blocking', 'turned-image');
  }
  if (basemap.raster) problems.push({ level: 'info', kind: 'raster-basemap', layer: null });
  if (basemap.grey) {
    // Grey is an effect. The labels of vector tiles stay upright on the screen, not in a turned image.
    problems.push({ level: 'info', kind: 'grey-basemap', layer: null });
    if (turnedMap && !basemap.raster) problems.push({ level: 'blocking', kind: 'turned-image', layer: null });
  }
  return problems;
}
