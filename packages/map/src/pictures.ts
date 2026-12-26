// The symbols of a legend that MapStudio does not draw itself: those of ArcGIS Pro (CIM), and pictures. The SDK draws
// them, as on the map, and only their dots leave this package.
import esriRequest from '@arcgis/core/request.js';
import { convertToCIMSymbol } from '@arcgis/core/symbols/support/cimConversionUtils.js';
import { getCIMSymbolSize, scaleCIMSymbolTo } from '@arcgis/core/symbols/support/cimSymbolUtils.js';
import { fromJSON } from '@arcgis/core/symbols/support/jsonUtils.js';
import { renderPreviewHTML } from '@arcgis/core/symbols/support/symbolUtils.js';
import { MAX_PICTURE_SIDE, PICTURE_DOTS, type SymbolPicture } from '@mapstudio/core';

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const isOurs = ({ type, style }: Json) =>
  ['esriSMS', 'esriSLS', 'esriSFS'].includes(type as string) && style !== 'esriSMSPath';
// Points. A line and an area have no size of their own.
const LINE = 26;
const AREA = { width: 18, height: 10.5 };
const LARGEST = (MAX_PICTURE_SIDE * 72) / PICTURE_DOTS;
// The map draws with these files too: one that does not come is not waited for.
const PATIENCE = 5000;
const MOST = 50;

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
  const picture = new Image();
  picture.src = copy.url as string;
  await picture.decode();
  return copy;
}

async function drawn(json: Json, signal: AbortSignal): Promise<SymbolPicture> {
  // Beside its place on the map, a picture would be beside its label too.
  const centred = json.type === 'esriPMS' ? { ...json, xoffset: 0, yoffset: 0 } : json;
  const read = fromJSON((await whole(centred, signal)) as never);
  const symbol = read?.type === 'cim' ? read : convertToCIMSymbol(read as never);
  const { symbol: cim, primitiveOverrides } = symbol.data as unknown as {
    symbol: { type: string; effects?: unknown[]; symbolLayers: Json[] };
    primitiveOverrides?: unknown[];
  };
  // They change it with each row, or their size cannot be changed here.
  if (primitiveOverrides?.length || cim.effects?.length)
    throw new Error('another drawing than that of the map');
  const isPoint = cim.type === 'CIMPointSymbol';
  if (!isPoint && cim.type !== 'CIMLineSymbol' && cim.type !== 'CIMPolygonSymbol') throw new Error(cim.type);
  const own = (await renderPreviewHTML(symbol)) as HTMLImageElement;
  // Points: the SDK gives CSS pixels.
  const [width, height] = [0.75 * own.width, 0.75 * own.height];
  let size = AREA;
  if (cim.type === 'CIMLineSymbol') size = { width: LINE, height: Math.min(height, LARGEST) };
  if (isPoint) {
    const share = Math.min(1, LARGEST / Math.max(width, height));
    size = { width: share * width, height: share * height };
  }
  // The SDK draws for the screen.
  const zoom = PICTURE_DOTS / 96 / window.devicePixelRatio;
  if (!isPoint) {
    // It scales by the widest line: without any, the hatching of an area would keep its size.
    cim.symbolLayers.push({ type: 'CIMSolidStroke', enable: false, width: 1, color: [0, 0, 0, 255] });
    scaleCIMSymbolTo(symbol, zoom * getCIMSymbolSize(symbol));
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
  return { type: 'picture', columns, rows, pixels: new Uint8Array(data).toBase64() };
}

/** The renderer of a layer, with the picture of each symbol that is not one of ours. One that fails stays as it is. */
export async function withPictures(renderer: unknown, signal: AbortSignal): Promise<unknown> {
  const symbols = new Map<string, Json>();
  // Several values may share a symbol, and the SDK writes the classes twice.
  const each = (value: unknown, change: (symbol: Json) => unknown): unknown => {
    if (Array.isArray(value)) return value.map((child) => each(child, change));
    if (!isObject(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => {
        if (!/^(symbol|defaultSymbol)$/.test(key) || !isObject(child)) return [key, each(child, change)];
        return [key, isOurs(child) ? child : change(child)];
      }),
    );
  };
  each(renderer, (symbol) => symbols.set(JSON.stringify(symbol), symbol));
  // More than a legend reads: nothing would be told of them.
  if (symbols.size === 0 || symbols.size > MOST) return renderer;
  const limit = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE)]);
  const pictures = new Map<string, SymbolPicture>();
  await Promise.all(
    [...symbols].map(async ([key, symbol]) => {
      const picture = await drawn(symbol, limit).catch(() => null);
      if (picture) pictures.set(key, picture);
    }),
  );
  return each(renderer, (symbol) => pictures.get(JSON.stringify(symbol)) ?? symbol);
}
