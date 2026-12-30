// A print service that truly draws what it receives, so that a preview and its export can be compared. The size of the
// page, the place of the scale and the default background are those measured on a real service. What the real one draws
// wrongly without a word is refused here: MapStudio must not send it.
import { deflateSync } from 'node:zlib';
import { COLORS, GROUND, IMAGE_TILES, STYLE } from './basemaps.ts';
import {
  centroid,
  type Feature,
  type Layer,
  layerAt,
  numberOf,
  type Point,
  partsOf,
  type Row,
  select,
  wkidOf,
} from './layers.ts';
import { compile, ServiceError, UnknownRequest } from './sql.ts';

type Color = readonly number[];
type Line = { type: 'esriSLS'; style: string; color: Color | null; width: number };
type MapSymbol =
  | Line
  | { type: 'esriSFS'; style: string; color: Color | null; outline?: Line | null }
  | {
      type: 'esriSMS';
      style: string;
      color: Color | null;
      size: number;
      outline?: Line | null;
    };
type Stop = { value: number; color?: Color; size?: number; transparency?: number };
type Variable = {
  type: string;
  field?: string;
  normalizationField?: string;
  stops?: Stop[] | null;
  minDataValue?: number;
  maxDataValue?: number;
  minSize?: number;
  maxSize?: number;
};
type Renderer = Record<string, unknown> & {
  type: string;
  field?: unknown;
  visualVariables?: Variable[];
};
type OperationalLayer = Record<string, unknown> & {
  id?: string;
  title?: string;
  url?: string;
  token?: string;
  styleUrl?: string;
  opacity?: number;
  visibility?: boolean;
  blendMode?: string;
  minScale?: number;
  maxScale?: number;
  showLabels?: boolean;
  layerDefinition?: Definition;
  featureCollection?: { layers: { layerDefinition: Definition; featureSet: { features: Feature[] } }[] };
};
type Definition = Record<string, unknown> & {
  definitionExpression?: string | null;
  geometryType?: Layer['geometryType'];
  fields?: Layer['fields'];
  drawingInfo?: { renderer?: Renderer; labelingInfo?: unknown[] | null };
};
/** What the service received in `Web_Map_as_JSON`. */
export type PrintedMap = {
  mapOptions: Record<string, unknown> & {
    extent: { xmin: number; ymin: number; xmax: number; ymax: number; spatialReference?: unknown };
    scale: number;
    rotation?: number;
    background?: { color: number[] };
  };
  exportOptions: { dpi: number; outputSize: [width: number, height: number] };
  operationalLayers: OperationalLayer[];
  baseMap?: { title?: string; baseMapLayers: OperationalLayer[] };
  layoutOptions?: { legendOptions?: unknown } | null;
};

const refuse = (reason: string): never => {
  throw new UnknownRequest(`Print: ${reason}`);
};
function only(where: string, found: object, known: string): void {
  const names = known.split(/\s+/);
  // The SDK writes the options that are off: null, false or 0.
  for (const [name, value] of Object.entries(found))
    if (value && !names.includes(name))
      refuse(`${where}.${name} is not known, ${JSON.stringify(value).slice(0, 200)}`);
}

const projection = (where: string, reference: unknown) => {
  if (reference && wkidOf(JSON.stringify(reference)) !== 'mercator')
    refuse(`${where} in another projection, ${JSON.stringify(reference)}`);
};
/** What `draw` does not draw is refused, on no feature too. */
function checked(symbol: MapSymbol | null | undefined): void {
  if (!symbol) return;
  only('symbol', symbol, 'type style color size width outline');
  const known = ['esriSLSSolid', 'esriSLSNull', 'esriSFSSolid', 'esriSFSNull', ...Object.keys(MARKS)];
  if (!known.includes(symbol.style)) refuse(`no drawing for ${symbol.style}`);
  if ('outline' in symbol) checked(symbol.outline);
}

// The blends that the service prints. Those of PDF and of CSS have the same names, but for their form.
const BLENDS =
  `normal multiply screen overlay darken lighten color-dodge color-burn hard-light soft-light difference
exclusion hue saturation color luminosity`.split(/\s+/);

// In points from the top left corner of the page.
type Shape = { parts: Point[][]; closed: boolean; fill?: Color | null; line?: Line | null };
type Drawing = { opacity: number; blend: string; shapes: Shape[]; image?: Color };
export type Page = {
  width: number;
  height: number;
  background: Color;
  drawings: Drawing[];
  notDrawn: string[];
};

/** `accepts`: whether the server that prints can read a layer with this token. `added`: the layers of one test. */
export function drawPage(
  map: PrintedMap,
  accepts: (token: string | undefined) => boolean,
  added: readonly Layer[] = [],
): Page {
  only('map', map, 'mapOptions exportOptions operationalLayers baseMap layoutOptions version');
  // Without a layout there is no legend. The SDK asks for one all the same.
  only('layoutOptions', map.layoutOptions ?? {}, 'legendOptions');
  const { mapOptions, exportOptions, baseMap } = map;
  only('mapOptions', mapOptions, 'extent scale rotation spatialReference background');
  only('exportOptions', exportOptions, 'dpi outputSize enablePdfAccessibility');
  const { extent, scale, rotation = 0 } = mapOptions;
  projection('the map', mapOptions.spatialReference);
  projection('the extent', extent.spatialReference);
  // The real one then shows the whole extent, at a scale that the page does not know.
  if (!(scale > 0)) refuse('no scale');
  const { dpi, outputSize } = exportOptions;
  if (
    !(dpi > 0) ||
    outputSize?.length !== 2 ||
    !outputSize.every((side) => Number.isInteger(side) && side > 0)
  )
    refuse(`a size in whole pixels is needed, not ${outputSize} at ${dpi} dpi`);
  const [width, height] = outputSize.map((side) => (side * 72) / dpi) as Point;
  const center: Point = [(extent.xmin + extent.xmax) / 2, (extent.ymin + extent.ymax) / 2];
  const metres = (scale * 0.0254) / 72;
  // Counterclockwise, as documented. Compared with a rotated view of the SDK, never with a real service.
  const [cos, sin] = [Math.cos((rotation * Math.PI) / 180), Math.sin((rotation * Math.PI) / 180)];
  const place = ([x, y]: Point): Point => {
    const [right, up] = [(x - center[0]) / metres, (y - center[1]) / metres];
    return [width / 2 + right * cos - up * sin, height / 2 - right * sin - up * cos];
  };
  const page: Page = {
    width,
    height,
    background: mapOptions.background?.color ?? [255, 255, 255, 255],
    drawings: [],
    notDrawn: [],
  };
  for (const layer of [...(baseMap?.baseMapLayers ?? []), ...map.operationalLayers]) {
    const name = layer.title ?? layer.id ?? '?';
    const blend = layer.blendMode ?? 'normal';
    if (!BLENDS.includes(blend)) refuse(`the blend ${blend} of ${name} cannot be printed`);
    const { minScale = 0, maxScale = 0 } = layer;
    const drawing: Drawing = { opacity: layer.opacity ?? 1, blend, shapes: [] };
    // What is hidden is checked too, but for its symbols.
    const shown =
      layer.visibility !== false && !(minScale && scale > minScale) && !(maxScale && scale < maxScale);
    if (shown) page.drawings.push(drawing);
    const common = 'id title opacity visibility blendMode minScale maxScale layerType type itemId token';
    if (layer.styleUrl) {
      only(name, layer, `${common} styleUrl additionalTokens`);
      if (layer.styleUrl.split('?')[0] !== STYLE) refuse(`no such style: ${layer.styleUrl}`);
      const { xmin, ymin, xmax, ymax } = GROUND;
      const corners: Point[] = [
        [xmin, ymax],
        [xmax, ymax],
        [xmax, ymin],
        [xmin, ymin],
      ];
      drawing.shapes.push(
        {
          parts: [
            [
              [0, 0],
              [width, 0],
              [width, height],
              [0, height],
            ],
          ],
          closed: true,
          fill: [...COLORS.water, 255],
        },
        { parts: [corners.map(place)], closed: true, fill: [...COLORS.ground, 255] },
      );
      continue;
    }
    if (layer.url === IMAGE_TILES) {
      only(name, layer, `${common} url`);
      drawing.image = COLORS.plain;
      continue;
    }
    only(name, layer, `${common} url layerDefinition featureCollection showLabels`);
    const parts = layer.featureCollection
      ? layer.featureCollection.layers.map(({ layerDefinition, featureSet }) => ({
          definition: layerDefinition,
          source: {
            geometryType: layerDefinition.geometryType,
            fields: layerDefinition.fields ?? [],
            features: featureSet.features,
          } as Layer,
        }))
      : [{ definition: layer.layerDefinition ?? {}, source: layerAt(layer.url ?? '', added) }];
    for (const { definition } of parts)
      only(
        name,
        definition,
        layer.featureCollection
          ? 'geometryType fields drawingInfo name objectIdField'
          : 'definitionExpression drawingInfo featureReduction',
      );
    for (const feature of layer.featureCollection?.layers.flatMap(({ featureSet }) => featureSet.features) ??
      []) {
      only('feature', feature, 'attributes geometry');
      projection('a feature', (feature.geometry as { spatialReference?: unknown }).spatialReference);
    }
    if (!shown) continue;
    // ASSUMPTION: the server does not use the token of the print itself to read a protected layer.
    if (layer.url && (!accepts(layer.token) || parts.some(({ source }) => source.forbidden)))
      throw new ServiceError(400, 'Error executing tool.', [`Failed to create layer from URL ${layer.url}`]);
    for (const { definition, source } of parts) {
      // ponytail: the points are drawn one by one, and the page says so. The real service draws the groups.
      const { featureReduction } = definition as { featureReduction?: { type: string } | null };
      if (featureReduction && featureReduction.type !== 'cluster')
        refuse(`no drawing for ${name} reduced by ${featureReduction.type}`);
      if (featureReduction) page.notDrawn.push(`groups of ${name}`);
      const { renderer = source.renderer as Renderer, labelingInfo, ...rest } = definition.drawingInfo ?? {};
      only(`${name}.drawingInfo`, rest, '');
      const features = select(source, { where: definition.definitionExpression ?? '' });
      // Not spread in a call: a heatmap has more squares than a call takes arguments.
      drawing.shapes = drawing.shapes.concat(drawLayer(renderer, source, features, place, scale));
      // ponytail: a text needs an embedded font and the language of its expression. Asked, but only said.
      if (layer.showLabels && labelingInfo?.length) page.notDrawn.push(`labels of ${name}`);
    }
  }
  return page;
}

const between = (from: number, to: number, share: number) => from + (to - from) * share;
/** The value that stops give, linear between two of them. */
function along(
  stops: readonly Stop[],
  value: number,
  read: (stop: Stop) => readonly number[],
): readonly number[] {
  const after = stops.findIndex((stop) => stop.value >= value);
  const [to, from] = [stops.at(after), stops[after - 1]];
  if (!to) return refuse('a variable without stops');
  if (after < 0 || !from) return read(to);
  const share = (value - from.value) / (to.value - from.value);
  return read(from).map((part, i) => between(part, read(to)[i] ?? part, share));
}

function drawLayer(
  renderer: Renderer,
  { fields, geometryType }: Layer,
  features: readonly Feature[],
  place: (point: Point) => Point,
  scale: number,
): Shape[] {
  // One value for each feature, divided as asked.
  const reader = (by: { field?: unknown; normalizationField?: unknown; normalizationType?: unknown }) => {
    const [own, total] = [numberOf(String(by.field), { fields }), renderer.normalizationTotal as number];
    const norm = by.normalizationField ? numberOf(String(by.normalizationField), { fields }) : null;
    return (row: Row): number | null => {
      const value = own(row);
      if (typeof value !== 'number') return null;
      if (by.normalizationType === 'esriNormalizeByLog') return value > 0 ? Math.log10(value) : null;
      if (by.normalizationType === 'esriNormalizeByPercentOfTotal') return (value / total) * 100;
      const divisor = norm ? norm(row) : 1;
      return typeof divisor === 'number' && divisor !== 0 ? value / divisor : null;
    };
  };
  const common = `type label description visualVariables authoringInfo legendOptions`;
  if (renderer.type === 'heatmap') return heatmap(renderer, features, place, reader);
  if (renderer.type === 'dotDensity') return dots(renderer, features, place, reader, scale);

  const infosOf = (known: string, found: unknown) => {
    const infos = (found ?? []) as { symbol: MapSymbol }[];
    for (const info of infos) {
      only('class', info, `label description symbol ${known}`);
      checked(info.symbol);
    }
    return infos;
  };
  for (const symbol of [renderer.symbol, renderer.defaultSymbol, renderer.backgroundFillSymbol])
    checked(symbol as MapSymbol | null);

  let symbolOf: (row: Row) => MapSymbol | null;
  if (renderer.type === 'simple') {
    only('renderer', renderer, `${common} symbol`);
    symbolOf = () => renderer.symbol as MapSymbol;
  } else if (renderer.type === 'uniqueValue') {
    only(
      'renderer',
      renderer,
      `${common} field1 field2 field3 fieldDelimiter defaultSymbol defaultLabel uniqueValueInfos uniqueValueGroups`,
    );
    const keys = [renderer.field1, renderer.field2, renderer.field3]
      .filter(Boolean)
      .map((field) => compile(String(field), fields));
    const infos = infosOf('value', renderer.uniqueValueInfos) as {
      value: string | number;
      symbol: MapSymbol;
    }[];
    if (infos.length === 0) refuse('categories without uniqueValueInfos');
    const symbols = new Map(infos.map(({ value, symbol }) => [String(value), symbol]));
    symbolOf = (row) =>
      symbols.get(keys.map((key) => key(row) ?? '<Null>').join(String(renderer.fieldDelimiter ?? ','))) ??
      (renderer.defaultSymbol as MapSymbol | null) ??
      null;
  } else if (renderer.type === 'classBreaks') {
    only(
      'renderer',
      renderer,
      `${common} field minValue classBreakInfos classificationMethod normalizationField normalizationType
      normalizationTotal defaultSymbol defaultLabel backgroundFillSymbol`,
    );
    const value = reader(renderer);
    const infos = infosOf('classMinValue classMaxValue', renderer.classBreakInfos) as {
      classMinValue?: number;
      classMaxValue: number;
      symbol: MapSymbol;
    }[];
    symbolOf = (row) => {
      const own = value(row);
      const found = infos.find(({ classMinValue, classMaxValue }, i) => {
        const min = classMinValue ?? infos[i - 1]?.classMaxValue ?? Number(renderer.minValue ?? -Infinity);
        return own !== null && own >= min && own <= classMaxValue;
      });
      return found?.symbol ?? (renderer.defaultSymbol as MapSymbol | null) ?? null;
    };
  } else return refuse(`no drawing for the renderer ${renderer.type}`);

  const variables = (renderer.visualVariables ?? []).map((variable) => {
    const { type, stops, minDataValue, maxDataValue, minSize, maxSize } = variable;
    only(
      'variable',
      variable,
      'type field normalizationField stops legendOptions minDataValue maxDataValue minSize maxSize',
    );
    if (!['colorInfo', 'sizeInfo', 'transparencyInfo'].includes(type)) refuse(`no drawing for ${type}`);
    const ends: Stop[] = [
      { value: Number(minDataValue), size: Number(minSize) },
      { value: Number(maxDataValue), size: Number(maxSize) },
    ];
    const used = stops ?? ends;
    if (!stops && type !== 'sizeInfo') refuse(`${type} without stops`);
    for (const stop of used) only('stop', stop, 'value color size transparency label');
    if (
      type === 'sizeInfo' &&
      !used.every(({ size, value }) => Number.isFinite(size) && Number.isFinite(value))
    )
      refuse(`sizes that are not numbers: ${JSON.stringify(variable)}`);
    return { type, stops: used, value: reader(variable) };
  });
  const background = renderer.backgroundFillSymbol as MapSymbol | null | undefined;
  return features.flatMap(({ attributes, geometry }) => {
    const parts = partsOf(geometry).map((part) => part.map(place));
    const under = background ? draw(background, parts, geometryType) : [];
    let symbol = symbolOf(attributes);
    if (!symbol) return under;
    for (const { type, stops, value } of variables) {
      const own = value(attributes);
      // ASSUMPTION: without a value, the symbol of the renderer stays as it is.
      if (own === null) continue;
      if (type === 'colorInfo') symbol = { ...symbol, color: along(stops, own, ({ color = [] }) => color) };
      else if (type === 'transparencyInfo') {
        const [transparency = 0] = along(stops, own, ({ transparency = 0 }) => [transparency]);
        const [r = 0, g = 0, b = 0]: Color = symbol.color ?? [];
        symbol = { ...symbol, color: [r, g, b, 255 * (1 - transparency / 100)] };
      } else {
        const [size = 0] = along(stops, own, ({ size = 0 }) => [size]);
        symbol =
          symbol.type === 'esriSMS'
            ? { ...symbol, size }
            : symbol.type === 'esriSLS'
              ? { ...symbol, width: size }
              : refuse('a size for an area');
      }
    }
    return [...under, ...draw(symbol, parts, geometryType)];
  });
}

const SQUARE: Point[] = [
  [-0.5, -0.5],
  [0.5, -0.5],
  [0.5, 0.5],
  [-0.5, 0.5],
];
const MARKS: Record<string, Point[]> = {
  // ponytail: 32 sides, under a hundredth of a millimetre from a circle of 10 points.
  esriSMSCircle: Array.from({ length: 32 }, (_, i): Point => {
    const angle = (i * Math.PI) / 16;
    return [Math.cos(angle) / 2, Math.sin(angle) / 2];
  }),
  esriSMSSquare: SQUARE,
};
function draw(symbol: MapSymbol, parts: Point[][], geometryType: Layer['geometryType']): Shape[] {
  if (symbol.type === 'esriSLS')
    return [{ parts, closed: geometryType === 'esriGeometryPolygon', line: symbol }];
  if (symbol.type === 'esriSFS') {
    const fill = symbol.style === 'esriSFSNull' ? null : symbol.color;
    return [{ parts, closed: true, fill, line: symbol.outline ?? null }];
  }
  const mark = MARKS[symbol.style] as Point[];
  // ASSUMPTION: a mark for an area stands at its centre of gravity.
  const [x, y] = centroid(parts[0] as Point[]);
  const ring = mark.map(([right, down]): Point => [x + right * symbol.size, y + down * symbol.size]);
  return [{ parts: [ring], closed: true, fill: symbol.color, line: symbol.outline ?? null }];
}
type Reader = (by: { field?: unknown; normalizationField?: unknown }) => (row: Row) => number | null;
// The published formula of the SDK, a quartic kernel. Its density is that of a pixel of 96 dpi: compared with a view of
// the SDK. ponytail: cells of 2 such pixels, whose joints show at other sizes. The real service sends a picture.
// Real services, 11.4 to 12.1: a radius of 18 spreads over 24 points, with the density of 24 pixels.
function heatmap(
  renderer: Renderer,
  features: readonly Feature[],
  place: (point: Point) => Point,
  reader: Reader,
) {
  only(
    'renderer',
    renderer,
    'type field colorStops radius maxDensity minDensity referenceScale legendOptions authoringInfo',
  );
  const {
    colorStops,
    radius,
    maxDensity,
    minDensity = 0,
  } = renderer as unknown as {
    colorStops: { ratio: number; color: Color }[];
    radius: number;
    maxDensity: number;
    minDensity?: number;
  };
  if (!(radius > 0 && maxDensity > 0) || renderer.referenceScale)
    refuse('a heat without a radius or a density');
  const CELL = 1.5;
  const reach = radius / 0.75;
  const weight = renderer.field ? reader({ field: renderer.field }) : () => 1;
  const cells = new Map<string, number>();
  for (const { attributes, geometry } of features) {
    const [x, y] = place(partsOf(geometry)[0]?.[0] as Point);
    for (let i = Math.floor((x - reach) / CELL); i * CELL < x + reach; i++)
      for (let j = Math.floor((y - reach) / CELL); j * CELL < y + reach; j++) {
        const near = 1 - (((i + 0.5) * CELL - x) ** 2 + ((j + 0.5) * CELL - y) ** 2) / reach ** 2;
        if (near <= 0) continue;
        const density = ((weight(attributes) ?? 0) * 3 * near ** 2) / (Math.PI * reach ** 2);
        cells.set(`${i} ${j}`, (cells.get(`${i} ${j}`) ?? 0) + density);
      }
  }
  const stops = colorStops.map(({ ratio, color }) => ({ value: ratio, color }));
  return [...cells].map(([key, density]): Shape => {
    const [i, j] = key.split(' ').map((index) => Number(index) * CELL) as Point;
    const share = (density - minDensity) / (maxDensity - minDensity);
    return {
      parts: [
        [
          [i, j],
          [i + CELL, j],
          [i + CELL, j + CELL],
          [i, j + CELL],
        ],
      ],
      closed: true,
      fill: along(stops, share, ({ color = [] }) => color),
    };
  });
}

function dots(
  renderer: Renderer,
  features: readonly Feature[],
  place: (point: Point) => Point,
  reader: Reader,
  scale: number,
): Shape[] {
  only(
    'renderer',
    renderer,
    `type attributes dotValue referenceScale backgroundColor outline dotSize dotBlendingEnabled dotShape seed legendOptions
    authoringInfo`,
  );
  const {
    attributes,
    dotValue,
    referenceScale,
    backgroundColor,
    outline,
    dotSize = 1,
  } = renderer as unknown as {
    attributes: { field: string; color: Color }[];
    dotValue: number;
    referenceScale?: number | null;
    backgroundColor?: Color | null;
    outline?: Line | null;
    dotSize?: number;
  };
  if (!(dotValue > 0)) refuse('dots without a value');
  // Closer, the same area holds more dots: each is worth less.
  const worth = referenceScale ? dotValue * (scale / referenceScale) ** 2 : dotValue;
  checked(outline);
  const reads = attributes.map(({ field, color }) => ({ color, value: reader({ field }) }));
  // ASSUMPTION: the size of a dot is in points. ponytail: their number and their colours only, in a spiral that fills a
  // disc as large as the area. The SDK and the real service place them in the area itself, as `seed` gives.
  return features.flatMap(({ attributes: row, geometry }) => {
    const parts = partsOf(geometry).map((part) => part.map(place));
    const [x, y] = centroid(parts[0] as Point[]);
    const colors = reads.flatMap(({ color, value }) => {
      const count = Math.round((value(row) ?? 0) / worth);
      if (count > 100_000) refuse(`${count} dots in one area`);
      return Array.from({ length: Math.max(0, count) }, () => color);
    });
    const ring = parts[0] as Point[];
    const area = Math.abs(
      ring.reduce((sum, [ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length] as Point;
        return sum + (ax * by - bx * ay) / 2;
      }, 0),
    );
    const apart = Math.sqrt(area / Math.PI / Math.max(1, colors.length));
    return [
      { parts, closed: true, fill: backgroundColor ?? null, line: outline ?? null },
      ...colors.map((fill, i): Shape => {
        const [across, down] = [Math.cos(i * 2.4) * Math.sqrt(i), Math.sin(i * 2.4) * Math.sqrt(i)];
        const square = SQUARE.map(
          ([sx, sy]): Point => [x + across * apart + sx * dotSize, y + down * apart + sy * dotSize],
        );
        return { parts: [square], closed: true, fill };
      }),
    ];
  });
}

const round = (value: number) => Number(value.toFixed(3));
const alphaOf = (color: Color) => round((color[3] ?? 255) / 255);
/** The line as it is drawn, or null. */
function strokeOf({ line }: Shape): { color: Color; width: number } | null {
  if (!line?.color || line.style === 'esriSLSNull' || line.width === 0) return null;
  return { color: line.color, width: line.width };
}

export function pdfOf({ width, height, background, drawings }: Page): Buffer {
  const objects: Buffer[] = [];
  const add = (dictionary: string, body?: string | Buffer) => {
    const data = body === undefined ? null : deflateSync(body);
    objects.push(
      data
        ? Buffer.concat([
            Buffer.from(`<< ${dictionary} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`),
            data,
            Buffer.from('\nendstream'),
          ])
        : Buffer.from(`<< ${dictionary} >>`),
    );
    return `${objects.length + 2} 0 R`;
  };
  const rgb = (color: Color) =>
    color
      .slice(0, 3)
      .map((part) => round(part / 255))
      .join(' ');
  const box = `[0 0 ${width.toFixed(5)} ${height.toFixed(5)}]`;
  const states = new Map<string, string>();
  const state = (key: string, dictionary: string) => {
    const name = `G${key.replace(/\W/g, '_')}`;
    if (!states.has(name)) states.set(name, add(dictionary));
    return `/${name} gs`;
  };
  const forms = drawings.map(({ shapes, image, opacity, blend }, i) => {
    const content = image ? [`${round(width)} 0 0 ${round(height)} 0 0 cm /Image Do`] : [];
    for (const shape of shapes) {
      const [fill, stroke] = [shape.fill && alphaOf(shape.fill) > 0 ? shape.fill : null, strokeOf(shape)];
      if (!fill && !stroke) continue;
      if (fill) content.push(`${rgb(fill)} rg`);
      if (stroke) content.push(`${rgb(stroke.color)} RG ${stroke.width} w`);
      const [a, b] = [fill ? alphaOf(fill) : 1, stroke ? alphaOf(stroke.color) : 1];
      content.push(state(`${a}-${b}`, `/ca ${a} /CA ${b}`));
      for (const part of shape.parts) {
        content.push(part.map(([x, y], at) => `${round(x)} ${round(y)} ${at === 0 ? 'm' : 'l'}`).join(' '));
        if (shape.closed) content.push('h');
      }
      content.push(fill ? (stroke ? 'B*' : 'f*') : 'S');
    }
    const picture =
      image &&
      add(
        '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8',
        Buffer.from(image as number[]),
      );
    const used = [...states].map(([name, ref]) => `/${name} ${ref}`).join(' ');
    const form = add(
      `/Type /XObject /Subtype /Form /BBox ${box} /Group << /S /Transparency /CS /DeviceRGB /I true >>
      /Resources << /ExtGState << ${used} >> ${picture ? `/XObject << /Image ${picture} >>` : ''} >>`,
      `1 j 1 J ${content.join('\n')}`,
    );
    const mode = blend.replace(/(^|-)(\w)/g, (_, _dash, letter: string) => letter.toUpperCase());
    const gs = state(`layer-${opacity}-${blend}`, `/ca ${round(opacity)} /CA ${round(opacity)} /BM /${mode}`);
    return { form: `/Layer${i} ${form}`, draw: `q ${gs} /Layer${i} Do Q` };
  });
  const paint = alphaOf(background) > 0;
  const under = paint ? state('background', `/ca ${alphaOf(background)}`) : '';
  const content = add(
    '',
    `${paint ? `q ${under} ${rgb(background)} rg 0 0 ${round(width)} ${round(height)} re f Q\n` : ''}q 1 0 0 -1 0 ${height.toFixed(5)} cm\n${forms.map(({ draw }) => draw).join('\n')}\nQ`,
  );
  const page = add(
    `/Type /Page /Parent 2 0 R /MediaBox ${box} /Contents ${content} /Resources <<
    /ExtGState << ${[...states].map(([name, ref]) => `/${name} ${ref}`).join(' ')} >>
    /XObject << ${forms.map(({ form }) => form).join(' ')} >> >>`,
  );
  const all = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from(`<< /Type /Pages /Kids [${page}] /Count 1 >>`),
    ...objects,
  ];
  const chunks = [Buffer.from('%PDF-1.7\n')];
  let at = 9;
  const places = all.map((object, i) => {
    const place = at;
    const written = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]);
    chunks.push(written);
    at += written.length;
    return `${String(place).padStart(10, '0')} 00000 n \n`;
  });
  chunks.push(
    Buffer.from(
      `xref\n0 ${all.length + 1}\n0000000000 65535 f \n${places.join('')}trailer\n<< /Size ${all.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(chunks);
}

// ASSUMPTION: the form of a real SVG was not recorded. The same size as the PDF, in points.
export function svgOf({ width, height, background, drawings }: Page): Buffer {
  const rgb = (color: Color) => `rgb(${color.slice(0, 3).map(Math.round).join(',')})`;
  const area = `width="${round(width)}" height="${round(height)}"`;
  const layers = drawings.map(({ shapes, image, opacity, blend }) => {
    const content = shapes.map((shape) => {
      const [fill, stroke] = [shape.fill, strokeOf(shape)];
      const d = shape.parts
        .map(
          (part) => `M${part.map((point) => point.map(round).join(' ')).join('L')}${shape.closed ? 'Z' : ''}`,
        )
        .join('');
      return `<path d="${d}" fill-rule="evenodd" ${fill ? `fill="${rgb(fill)}" fill-opacity="${alphaOf(fill)}"` : 'fill="none"'}${
        stroke
          ? ` stroke="${rgb(stroke.color)}" stroke-opacity="${alphaOf(stroke.color)}" stroke-width="${stroke.width}"`
          : ''
      }/>`;
    });
    if (image) content.push(`<rect ${area} fill="${rgb(image)}"/>`);
    return `<g opacity="${opacity}" style="mix-blend-mode:${blend}" stroke-linejoin="round" stroke-linecap="round">${content.join('\n')}</g>`;
  });
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(5)}pt" height="${height.toFixed(5)}pt" viewBox="0 0 ${width.toFixed(5)} ${height.toFixed(5)}">
<rect ${area} fill="${rgb(background)}" fill-opacity="${alphaOf(background)}"/>
${layers.join('\n')}
</svg>
`,
  );
}

const choice = (name: string, value: string, choiceList: string[]) => ({
  name,
  dataType: 'GPString',
  displayName: name.replaceAll('_', ' '),
  direction: 'esriGPParameterDirectionInput',
  defaultValue: value,
  parameterType: 'esriGPParameterTypeOptional',
  category: '',
  choiceList,
});
export const describePrintService = (executionType: 'Synchronous' | 'Asynchronous') => ({
  currentVersion: 11.5,
  // ASSUMPTION: that of 11.5. The service of the trials was a 12.1, which says 3.7.0.
  cimVersion: '3.5.0',
  serviceDescription: 'Synthetic print service',
  tasks: ['Export Web Map'],
  executionType: `esriExecutionType${executionType}`,
  resultMapServerName: '',
  maximumRecords: 1000,
});
export const describePrintTask = (executionType: 'Synchronous' | 'Asynchronous') => ({
  name: 'Export Web Map',
  displayName: 'Export Web Map',
  category: '',
  executionType: `esriExecutionType${executionType}`,
  parameters: [
    { ...choice('Web_Map_as_JSON', '', []), parameterType: 'esriGPParameterTypeRequired' },
    choice('Format', 'PDF', ['PDF', 'SVG', 'PNG32']),
    choice('Layout_Template', 'MAP_ONLY', ['MAP_ONLY']),
    {
      ...choice('Output_File', '', []),
      dataType: 'GPDataFile',
      direction: 'esriGPParameterDirectionOutput',
      parameterType: 'esriGPParameterTypeDerived',
    },
  ],
});
