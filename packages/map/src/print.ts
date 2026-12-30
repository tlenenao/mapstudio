import Extent from '@arcgis/core/geometry/Extent.js';
import esriRequest from '@arcgis/core/request.js';
import { execute, submitJob } from '@arcgis/core/rest/geoprocessor.js';
import { getGpPrintParams, getMode, getPrintCache } from '@arcgis/core/rest/print.js';
import PrintParameters from '@arcgis/core/rest/support/PrintParameters.js';
import PrintTemplate from '@arcgis/core/rest/support/PrintTemplate.js';
import type MapView from '@arcgis/core/views/MapView.js';
import { MAX_TEMPLATE } from '@mapstudio/core';
import { MapError, type MapErrorCode, mapError, NOT_ASKED, statusOf } from './errors.ts';
import { isOfFormat, isWhole, type PrintFormat, pixelsOf, readable, sizeOf, unpacked } from './print-size.ts';
import { renewCredentials } from './session.ts';
import { type MapState, plainAddress } from './state.ts';
import { type OpenMap, shownBy, viewOf, within } from './view.ts';

/** `url`: of the task that prints, on a server of the settings. */
export type PrintRequest = {
  widthMm: number;
  heightMm: number;
  dpi: number;
  format: PrintFormat;
  url: string;
};

const LONGEST = 60_000;
const PAUSE = 1000;
// More than an export takes. ponytail: known once received; to be read by parts if a trusted server ever sends more.
const HEAVIEST = 40 * 1024 * 1024;
// Millimetres.
const TOLERANCE = 0.5;
const FORMATS = { pdf: 'pdf', svg: 'svg', png: 'png32' } as const;

/**
 * The view, at the scale of the paper whatever the zoom of the page. With this scale and that of the template equal, the
 * SDK takes the layers that are shown, sizes them for the paper and gives them no range of scales: those of the layers
 * of the view are for its own zoom.
 */
const onPaper = (view: MapView, scale: number): MapView =>
  new Proxy(view, {
    get(target, name) {
      if (name === 'scale') return scale;
      const value = Reflect.get(target, name, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

export function parametersOf(
  map: OpenMap,
  { widthMm, heightMm, dpi, format }: PrintRequest,
): PrintParameters {
  const view = viewOf(map);
  const { x, y, scale } = map.extent();
  const [right, up] = [(widthMm / 2000) * scale, (heightMm / 2000) * scale];
  const template = new PrintTemplate({
    ...{ format: FORMATS[format], layout: 'map-only', showLabels: true },
    // The page has its own mentions, and its own legend.
    ...{ attributionVisible: false, layoutOptions: { legendLayers: [] } },
    ...{ scalePreserved: true, outScale: scale },
    // Whole: another resolution given later would change the size.
    exportOptions: { width: pixelsOf(widthMm, dpi), height: pixelsOf(heightMm, dpi), dpi },
  });
  // That of the view changes with its pixels.
  const extent = new Extent({
    ...{ xmin: x - right, xmax: x + right, ymin: y - up, ymax: y + up },
    spatialReference: view.spatialReference,
  });
  // `extent`: the SDK reads it, and does not declare it.
  return new PrintParameters({ view: onPaper(view, scale), template, ...{ extent } });
}

type Labelling = {
  minScale?: number;
  maxScale?: number;
  symbol?: { haloSize?: number; font?: { size: number } };
};
type Written = {
  id?: string;
  layers?: Written[];
  featureCollection?: Written;
  layerDefinition?: { drawingInfo?: { labelingInfo?: Labelling[] } };
};
/** The labels that MapStudio writes follow the zoom of the page: they go back to the size of the paper. */
function toPaper(layer: Written, { ratio, keys }: Labels, isIn = false): void {
  const isOurs = isIn || keys.includes(layer.id ?? '');
  for (const one of (isOurs && layer.layerDefinition?.drawingInfo?.labelingInfo) || []) {
    const { minScale = 0, maxScale = 0, symbol } = one;
    Object.assign(one, { minScale: minScale / ratio, maxScale: maxScale / ratio });
    if (symbol?.haloSize) symbol.haloSize *= ratio;
    if (symbol?.font) symbol.font.size *= ratio;
  }
  for (const inside of [...(layer.layers ?? []), ...(layer.featureCollection?.layers ?? [])])
    toPaper(inside, { ratio, keys }, isOurs);
}
type Labels = ReturnType<typeof shownBy>['labels'];
type Heat = { type?: unknown; radius?: number; minDensity?: number; maxDensity?: number };
/** The service reads the radius of a heatmap as 96 dots per inch where it draws 72: its spots would be a third wider. */
const PER_POINT = 96 / 72;
const heated = <T>(value: T): T => {
  const { type, radius, minDensity = 0, maxDensity } = (value ?? {}) as Heat;
  if (type !== 'heatmap' || !radius || !maxDensity) return value;
  // A density is for one dot, squared.
  const [min, max] = [minDensity * PER_POINT ** 2, maxDensity * PER_POINT ** 2];
  return { ...value, radius: radius / PER_POINT, minDensity: min, maxDensity: max };
};
// Told to nobody on paper.
const POPUP = /^popup(?:Info|Template)$/i;
/** What the SDK cannot be asked: no background, no legend and no popup at all, labels and heatmaps for the paper. */
export function finished(written: string, labels: Labels): string {
  const {
    mapOptions,
    layoutOptions: _,
    ...map
  } = JSON.parse(written, (key, value) => (POPUP.test(key) ? undefined : heated(value)));
  toPaper({ layers: map.operationalLayers }, labels);
  return JSON.stringify({ ...map, mapOptions: { ...mapOptions, background: { color: [0, 0, 0, 0] } } });
}

const TOKEN_KEY = /^(access_?|refresh_?)?token$/i;
export const tokenless = (text: string) =>
  JSON.parse(text, (key, value) => (TOKEN_KEY.test(key) ? undefined : value));
// The rows and the pictures of a map, which stay between the browser and the print service.
const CONTENT = new Set(['features', 'imageData']);
/** What a map is printed from, for the service that judges it: neither a token, nor a row, nor a picture. */
export const judgedTemplate = (written: string): string =>
  JSON.stringify(tokenless(written), (key, value) => {
    if (CONTENT.has(key)) return undefined;
    if (typeof value !== 'string') return value;
    if (/^data:/i.test(value)) return 'data:';
    return value.replace(/([?&;])token=[^&;\s"]*/gi, '$1');
  });

/** The map as it is at one moment: written again when it changes meanwhile. */
async function writtenFor(
  map: OpenMap,
  request: PrintRequest,
  service: Awaited<ReturnType<typeof getPrintCache>>,
): Promise<{ parameters: Awaited<ReturnType<typeof getGpPrintParams>>; state: MapState }> {
  for (;;) {
    const { state, labels } = shownBy(map);
    // An empty page would come back for it.
    if (state === null) throw new MapError('print-failed', null, 'a closed map');
    const parameters = await getGpPrintParams(parametersOf(map, request), service);
    const now = shownBy(map);
    // The zoom of the page may change alone.
    if (now.state !== state || now.labels.ratio !== labels.ratio) continue;
    parameters.Web_Map_as_JSON = finished(String(parameters.Web_Map_as_JSON), labels);
    return { parameters, state };
  }
}

type Answer = { results?: { value?: unknown }[] };
/** Runs the task, and gives the address of the file, with what it shows. A job that nobody waits for any more is cancelled. */
async function run(map: OpenMap, request: PrintRequest, signal: AbortSignal) {
  const { url } = request;
  const service = await getPrintCache(url, { signal });
  const { parameters, state } = await writtenFor(map, request, service);
  const template = judgedTemplate(String(parameters.Web_Map_as_JSON));
  if (template.length > MAX_TEMPLATE) throw new MapError('too-heavy');
  signal.throwIfAborted();
  let value: unknown;
  if ((await getMode(url)) === 'sync')
    value = ((await execute(url, parameters, undefined, { signal })) as Answer).results?.[0]?.value;
  else {
    // Without the signal: a job that the server has taken could no longer be cancelled.
    const job = await submitJob(url, parameters);
    let isDone = false;
    try {
      signal.throwIfAborted();
      await job.waitForJobCompletion({ interval: PAUSE, signal });
      isDone = true;
    } finally {
      const isOver = /failed|cancelled|deleted|timed-out/.test(job.jobStatus ?? '');
      // Not with the signal of the job, which is over.
      if (!isDone && !isOver) job.cancelJob({ signal: AbortSignal.timeout(PAUSE * 10) }).catch(() => {});
    }
    ({ value } = await job.fetchResultData('Output_File', undefined, { signal }));
  }
  const file = (value as { url?: unknown } | undefined)?.url;
  if (typeof file !== 'string' || /^data:/i.test(file)) throw new MapError('print-failed', null, 'no file');
  return { file, state, template };
}

async function checkFile(bytes: Uint8Array, request: PrintRequest, tokens: readonly string[]): Promise<void> {
  const { format, dpi, widthMm, heightMm } = request;
  const text = readable(bytes);
  if (!isOfFormat(text, format)) throw new MapError('print-failed', null, 'another file');
  if (!isWhole(text, format)) throw new MapError('print-failed', null, 'a file cut short');
  const parts = format === 'pdf' ? await unpacked(bytes, text) : [];
  if (parts === null) throw new MapError('print-failed', null, 'too large');
  const all = [text, ...parts];
  if (all.some((part) => tokens.some((token) => part.includes(token))))
    throw new MapError('print-failed', null, 'a token in the file');
  const size = sizeOf(all, format, dpi);
  // ponytail: one that does not say its size goes on. The renderer measures it again when it lays it on the page.
  if (!size) return;
  if (Math.max(Math.abs(size.widthMm - widthMm), Math.abs(size.heightMm - heightMm)) <= TOLERANCE) return;
  const written = (width: number, height: number) => `${width.toFixed(1)} × ${height.toFixed(1)} mm`;
  const [got, wanted] = [written(size.widthMm, size.heightMm), written(widthMm, heightMm)];
  throw new MapError('print-size', null, `${got} for ${wanted}`);
}

type Said = { message?: string; description?: string };
/** The layer that the server names in its refusal. Its words go no further: they hold addresses. */
function blamed(map: OpenMap, error: unknown): string | null {
  const { message, messages, details } = (error ?? {}) as Said & {
    messages?: (Said | string)[];
    details?: { messages?: (Said | string)[] };
  };
  const words = [message, ...(messages ?? []), ...(details?.messages ?? [])]
    .map((one) => (typeof one === 'string' ? one : (one?.description ?? '')))
    .flatMap((text) => text.split(/[\s"'<>()]+/))
    .map((word) => plainAddress(word.replace(/[.,;:]+$/, ''), null));
  return map.layers().find(({ url }) => url !== null && words.includes(url))?.key ?? null;
}
const KEPT: readonly MapErrorCode[] = ['session-lost', 'forbidden', 'redirected', 'not-found', 'sdk-missing'];
/** Without the message of ArcGIS. `isPassing`: another try may do better. */
export function printError(map: OpenMap, error: unknown): { error: MapError; isPassing: boolean } {
  if (error instanceof MapError) return { error, isPassing: false };
  const layer = blamed(map, error);
  const known = mapError(error);
  if (KEPT.includes(known.code)) return { error: new MapError(known.code, layer), isPassing: false };
  const status = statusOf(error) ?? 0;
  const { details, message = '' } = (error ?? {}) as { details?: unknown; message?: string };
  // A page where JSON is awaited: of what the browser said, the SDK keeps the message only. Each one names JSON in it.
  const isUnreadable = /\bJSON\b/.test(message) || known.message.includes(NOT_ASKED);
  // Only a request that failed has details: the SDK also fails to read an answer without a file, or a job.
  const isAnswered = !details || status > 0 || isUnreadable;
  const isPassing = !isAnswered || [502, 503, 504].includes(status);
  return { error: new MapError(isPassing ? 'unreachable' : 'print-failed', layer), isPassing };
}

/** `state`: the one that the file shows. `template`: what it was printed from (`judgedTemplate`). */
export type PrintedMap = { bytes: Uint8Array; state: MapState; template: string };
async function printOnce(map: OpenMap, request: PrintRequest, signal: AbortSignal): Promise<PrintedMap> {
  const before = await renewCredentials();
  const { file, state, template } = await run(map, request, signal);
  // With the token of now, in a header, and only to a server of the settings.
  const { data } = await esriRequest(file, { responseType: 'array-buffer', signal });
  if ((data as ArrayBuffer).byteLength > HEAVIEST) throw new MapError('print-failed', null, 'too large');
  const bytes = new Uint8Array(data as ArrayBuffer);
  // It may have been renewed on the way.
  await checkFile(bytes, request, [before, await renewCredentials()]);
  return { bytes, state, template };
}

/**
 * Prints what this map shows, at the scale of its frame, on no background. The errors say nothing of what the service
 * answered. A map that moves is printed where it was last told to be: call `settle` before.
 */
export function printMap(map: OpenMap, request: PrintRequest, signal: AbortSignal): Promise<PrintedMap> {
  const once = (all: AbortSignal) =>
    printOnce(map, request, all).catch((error: unknown) => {
      all.throwIfAborted();
      throw printError(map, error);
    });
  return within(
    signal,
    () => null,
    async (all) => {
      try {
        return await once(all).catch(async (failure) => {
          if (!failure.isPassing) throw failure;
          await new Promise((resolve) => setTimeout(resolve, PAUSE));
          all.throwIfAborted();
          return once(all);
        });
      } catch (failure) {
        throw (failure as { error?: MapError }).error ?? failure;
      }
    },
    LONGEST,
    // Also in a hidden page: the service prints, not the browser.
    (delay, act) => {
      const timer = setTimeout(act, delay);
      return () => clearTimeout(timer);
    },
  );
}
