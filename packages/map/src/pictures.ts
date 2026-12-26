// The symbols of a legend that MapStudio does not draw itself: those of ArcGIS Pro (CIM), and pictures. The SDK draws
// them, as on the map, and only their dots leave this package.
import esriRequest from '@arcgis/core/request.js';
import type CIMSymbol from '@arcgis/core/symbols/CIMSymbol.js';
import { convertToCIMSymbol } from '@arcgis/core/symbols/support/cimConversionUtils.js';
import { getCIMSymbolSize, scaleCIMSymbolTo } from '@arcgis/core/symbols/support/cimSymbolUtils.js';
import { fromJSON } from '@arcgis/core/symbols/support/jsonUtils.js';
import { renderPreviewHTML } from '@arcgis/core/symbols/support/symbolUtils.js';
import { isShownAt, MAX_PICTURE_SIDE, PICTURE_DOTS, type SymbolPicture } from '@mapstudio/core';
import { outlineOf } from './outline.ts';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const isOurs = ({ type, style }: Json) =>
  ['esriSMS', 'esriSLS', 'esriSFS'].includes(type as string) && style !== 'esriSMSPath';
// Points. A line and an area have no size of their own.
const LINE = 26;
const AREA = { width: 18, height: 10.5 };
const LARGEST = (MAX_PICTURE_SIDE * 72) / PICTURE_DOTS;
// The map draws with these files too: one that does not come is not waited for longer than the map.
const LONGEST_FILE = 40_000;
const MOST = 50;

async function decoded(url: string): Promise<HTMLImageElement> {
  const picture = new Image();
  picture.src = url;
  await picture.decode();
  return picture;
}
/**
 * With its files inside. The SDK draws a symbol without those that are refused or missing, and says nothing: here they
 * fail. Through its requests, for the guards to judge each address.
 */
async function whole(value: unknown, signal: AbortSignal): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map((child) => whole(child, signal)));
  if (!isObject(value)) return value;
  const entries = await Promise.all(
    Object.entries(value).map(async ([key, child]) => [key, await whole(child, signal)] as const),
  );
  const copy: Json = Object.fromEntries(entries);
  if (typeof copy.imageData === 'string')
    copy.url = `data:${copy.contentType ?? 'image/png'};base64,${copy.imageData}`;
  if (typeof copy.url !== 'string') return copy;
  if (!copy.url.startsWith('data:')) {
    const { data } = await esriRequest(copy.url, { responseType: 'array-buffer', signal });
    const bytes = new Uint8Array(data as ArrayBuffer);
    const isDrawing = /^\s*<(\?xml|svg|!)/i.test(new TextDecoder().decode(bytes.subarray(0, 100)));
    copy.url = `data:image/${isDrawing ? 'svg+xml' : 'png'};base64,${bytes.toBase64()}`;
  }
  await decoded(copy.url as string);
  return copy;
}

type Scales = NonNullable<SymbolPicture['scales']>;
type Ready = {
  symbol: CIMSymbol;
  isPoint: boolean;
  isLine: boolean;
  width: number;
  height: number;
  scales: Scales | null;
};
/** Null: at any scale. */
function scalesOf({ type, minScale, maxScale }: Json): Scales | null {
  const limit = (value: unknown) => (typeof value === 'number' && value > 0 ? value : undefined);
  const [min, max] = [limit(maxScale), limit(minScale)];
  return type === 'CIMSymbolReference' && (min || max) ? { min, max } : null;
}
/**
 * `renderer` with each symbol always drawn, or never, as the paper of this scale asks. The graphics card would judge a
 * range by steps of up to 1 %, and a print service in its own way.
 */
export const decidedAt = (renderer: string, scale: number): string =>
  JSON.stringify(
    JSON.parse(renderer, (_, value) => {
      const scales = isObject(value) ? scalesOf(value) : null;
      // Never: closer than 1:1 only.
      return scales ? { ...value, minScale: isShownAt(scale, scales) ? 0 : 1, maxScale: 0 } : value;
    }),
  );
/** `width` and `height`: on the map, in points. */
async function read(json: Json, signal: AbortSignal): Promise<Ready> {
  // Beside its place on the map, a picture would be beside its label too.
  const centred = json.type === 'esriPMS' ? { ...json, xoffset: 0, yoffset: 0 } : json;
  const filled = (await whole(centred, signal)) as Json;
  const own = fromJSON(filled as never);
  const symbol = own?.type === 'cim' ? own : convertToCIMSymbol(own as never);
  const { symbol: cim, primitiveOverrides } = symbol.data as unknown as {
    symbol: { type: string; effects?: unknown[]; symbolLayers: Json[] };
    primitiveOverrides?: unknown[];
  };
  // They change it with each row, or their size cannot be changed here.
  if (primitiveOverrides?.length || cim.effects?.length)
    throw new Error('another drawing than that of the map');
  // The SDK forgets the width: the map stretches the file, and this symbol would not.
  if (own?.type === 'picture-marker') {
    const { naturalWidth, naturalHeight } = await decoded(filled.url as string);
    const scaleX = (own.width * naturalHeight) / (own.height * naturalWidth);
    for (const layer of cim.symbolLayers) Object.assign(layer, { scaleX });
  }
  const isPoint = cim.type === 'CIMPointSymbol';
  const isLine = cim.type === 'CIMLineSymbol';
  if (!isPoint && !isLine && cim.type !== 'CIMPolygonSymbol') throw new Error(cim.type);
  const preview = (await renderPreviewHTML(symbol)) as HTMLImageElement;
  // The SDK gives CSS pixels.
  const size = { width: 0.75 * preview.width, height: 0.75 * preview.height };
  return { symbol, isPoint, isLine, ...size, scales: scalesOf(json) };
}
/** `share`: of its size on the map. */
async function drawn(
  { symbol, isPoint, isLine, width, height, scales }: Ready,
  share: number,
): Promise<SymbolPicture> {
  let size = AREA;
  if (isLine) size = { width: LINE, height: share * height };
  if (isPoint) size = { width: share * width, height: share * height };
  // The SDK draws for the screen.
  const zoom = PICTURE_DOTS / 96 / window.devicePixelRatio;
  if (!isPoint) {
    const cim = symbol.data.symbol as unknown as { symbolLayers: Json[] };
    // It scales by the widest line: without any, the hatching of an area would keep its size.
    cim.symbolLayers.push({ type: 'CIMSolidStroke', enable: false, width: 1, color: [0, 0, 0, 255] });
    scaleCIMSymbolTo(symbol, (isLine ? share : 1) * zoom * getCIMSymbolSize(symbol));
  }
  const large = { width: zoom * size.width, height: zoom * size.height };
  const image = (await renderPreviewHTML(symbol, {
    size: large,
    // A rectangle, as our own areas.
    symbolConfig: { isSquareFill: true },
  })) as HTMLImageElement;
  await image.decode();
  const dots = (points: number) => Math.max(1, Math.round((points * PICTURE_DOTS) / 72));
  const [columns, rows] = [dots(size.width), dots(size.height)];
  const context = new OffscreenCanvas(columns, rows).getContext('2d') as OffscreenCanvasRenderingContext2D;
  context.drawImage(image, 0, 0, columns, rows);
  const { data } = context.getImageData(0, 0, columns, rows);
  if (data.every((byte, i) => i % 4 !== 3 || byte === 0)) throw new Error('nothing drawn');
  const outline = outlineOf(columns, rows, data);
  const pixels = new Uint8Array(data).toBase64();
  return { type: 'picture', columns, rows, pixels, outline, ...(scales && { scales }) };
}

/**
 * The renderer of a layer, with the picture of each symbol that is not one of ours. One that fails stays as it is. When
 * one is too large for a legend, all are smaller, ours too: a legend tells a class by its size.
 */
export async function withPictures(renderer: unknown, signal: AbortSignal): Promise<unknown> {
  const symbols = new Map<string, Json>();
  // Several values may share a symbol, and the SDK writes the classes twice.
  const each = (value: unknown, change: (symbol: Json) => unknown): unknown => {
    if (Array.isArray(value)) return value.map((child) => each(child, change));
    if (!isObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => {
        if (!/^(symbol|defaultSymbol)$/.test(key) || !isObject(child)) return [key, each(child, change)];
        return [key, change(child)];
      }),
    );
  };
  each(renderer, (symbol) => isOurs(symbol) || symbols.set(JSON.stringify(symbol), symbol));
  // More than a legend reads: nothing would be told of them.
  if (symbols.size === 0 || symbols.size > MOST) return renderer;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(LONGEST_FILE)]);
  /** Without those that fail. */
  const all = async <From, To>(from: Map<string, From>, change: (one: From) => Promise<To>) => {
    const to = new Map<string, To>();
    await Promise.all(
      [...from].map(([key, one]) =>
        change(one).then(
          (made) => to.set(key, made),
          () => {},
        ),
      ),
    );
    return to;
  };
  const ready = await all(symbols, (symbol) => read(symbol, limit));
  const sizes = [...ready.values()].flatMap(({ isPoint, isLine, width, height }) =>
    isPoint ? [width, height] : isLine ? [height] : [],
  );
  const share = Math.min(1, LARGEST / Math.max(...sizes, 1));
  const pictures = await all(ready, (one) => drawn(one, share));
  const smaller = (symbol: Json, name: string) =>
    typeof symbol[name] === 'number' ? { ...symbol, [name]: share * symbol[name] } : symbol;
  return each(renderer, (symbol) => {
    if (symbol.type === 'esriSMS' && isOurs(symbol)) return smaller(symbol, 'size');
    if (symbol.type === 'esriSLS') return smaller(symbol, 'width');
    return pictures.get(JSON.stringify(symbol)) ?? symbol;
  });
}
