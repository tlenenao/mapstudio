import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createInflate } from 'node:zlib';
import {
  type AtlasPrint,
  type BlockOf,
  type ComposeMaps,
  type ComposeResponse,
  type ComputedDocument,
  type Definition,
  type Entity,
  framedMaps,
  NO_ROWS,
  pageOf,
  type Rect,
  withMapFiles,
} from '@mapstudio/core';
import {
  createDataClient,
  createPortalContents,
  createPrinter,
  createTrust,
  DataError,
} from '@mapstudio/data';
import { z } from 'zod';
import { MAX_JOB_ROWS } from './data.ts';
import { notedLease } from './lease.ts';
import type { MakeDeps } from './make.ts';
import { JobFailed } from './store.ts';
import type { JobRun } from './worker.ts';

// Of the maps of one page: they take a third more once sent.
const MAX_TOGETHER = 28 * 1024 * 1024;
const MAX_UNPACKED = 128 * 1024 * 1024;
const DPI = 300;
const WEB_MERCATOR = 3857;

const layerSchema = z.looseObject({
  id: z.string().optional(),
  ...{ minScale: z.number().nullish(), maxScale: z.number().nullish() },
  ...{ url: z.string().nullish(), styleUrl: z.string().nullish(), layerType: z.string().optional() },
  additionalTokens: z.array(z.looseObject({ url: z.string() })).nullish(),
  layers: z.array(z.looseObject({})).nullish(),
  layerDefinition: z.looseObject({ definitionExpression: z.string().nullish() }).nullish(),
});
/** Of a web map to print, what is read or changed here. The rest goes on as it is. */
const templateSchema = z.looseObject({
  mapOptions: z.looseObject({
    extent: z.looseObject({
      ...{ xmin: z.number(), ymin: z.number(), xmax: z.number(), ymax: z.number() },
      spatialReference: z.looseObject({ wkid: z.int().optional(), latestWkid: z.int().optional() }),
    }),
    scale: z.number().positive(),
  }),
  operationalLayers: z.array(layerSchema).max(500),
});
export type Template = z.infer<typeof templateSchema>;
export const templateOf = (text: string): Template => templateSchema.parse(JSON.parse(text));
const wkidOf = ({ mapOptions }: Template) => {
  const { wkid, latestWkid } = mapOptions.extent.spatialReference;
  return latestWkid ?? wkid;
};

type Placed = NonNullable<ComposeResponse['maps']>[number];
/**
 * A template for one entity: its place, the layers of its scale, and their filters. What it gives then writes the token,
 * for the servers that may have it only. Null: it cannot be there.
 */
export function webMapFor(
  template: Template,
  { extent, filters }: Pick<Placed, 'extent' | 'filters'>,
  { width, height }: Pick<Rect, 'width' | 'height'>,
  isTrusted: (address: string) => boolean,
): ((token: string) => string) | null {
  const { mapOptions, operationalLayers } = template;
  const own = mapOptions.extent;
  // Another projection would show another place, without a word.
  if (extent && extent.wkid !== wkidOf(template)) return null;
  const { x, y, scale } = extent ?? {
    ...{ x: (own.xmin + own.xmax) / 2, y: (own.ymin + own.ymax) / 2, scale: mapOptions.scale },
  };
  const [right, up] = [(width / 2000) * scale, (height / 2000) * scale];
  const isShown = ({ minScale, maxScale }: Template['operationalLayers'][number]) =>
    (!minScale || scale <= minScale) && (!maxScale || scale >= maxScale);
  const conditions = new Map(filters.map(({ layer, sql }) => [layer, sql]));
  const layers = operationalLayers.filter(isShown).map((layer) => {
    const all = { ...layer, minScale: 0, maxScale: 0 };
    const expression = layer.layerDefinition?.definitionExpression;
    const condition = conditions.get(layer.id ?? '');
    // Without its filter, it goes on showing nothing.
    if (condition === undefined || !expression?.endsWith(NO_ROWS)) return all;
    const definitionExpression = `${expression.slice(0, -NO_ROWS.length)}(${condition || '1=1'})`;
    return { ...all, layerDefinition: { ...layer.layerDefinition, definitionExpression } };
  });
  const map = {
    ...template,
    mapOptions: {
      ...{ ...mapOptions, scale },
      extent: { ...own, xmin: x - right, xmax: x + right, ymin: y - up, ymax: y + up },
    },
    exportOptions: {
      ...(template.exportOptions as object | undefined),
      ...{ dpi: DPI, outputSize: [width, height].map((side) => Math.round((side / 25.4) * DPI)) },
    },
  };
  return (token) => {
    const signed = layers.map((layer) => {
      const others = layer.additionalTokens
        ?.filter(({ url }) => isTrusted(url))
        .map(({ url }) => ({ url, token }));
      const all = { ...layer, ...(others && { additionalTokens: others }) };
      const address = layer.url ?? layer.styleUrl;
      if (!address || !isTrusted(address)) return all;
      // As the map SDK does: the print service reads it there.
      if (layer.layerType === 'SubtypeGroupLayer' && layer.layers?.length)
        return { ...all, layers: layer.layers.with(-1, { ...layer.layers.at(-1), token }) };
      return { ...all, token };
    });
    return JSON.stringify({ ...map, operationalLayers: signed });
  };
}

/** Whether this is a whole PDF that holds none of these tokens, also in its packed parts. */
export async function isCleanPdf(file: Uint8Array, tokens: readonly string[]): Promise<boolean> {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.length);
  const holds = (part: Buffer) => tokens.some((token) => part.includes(token));
  if (bytes.toString('latin1', 0, 5) !== '%PDF-') return false;
  if (!bytes.subarray(-1024).includes('%%EOF') || holds(bytes)) return false;
  const longest = Math.max(1, ...tokens.map(({ length }) => length));
  let total = 0;
  for (let at = bytes.indexOf('stream'); at >= 0; at = bytes.indexOf('stream', at + 6)) {
    if (bytes.toString('latin1', at - 3, at) === 'end') continue;
    const from = at + (bytes[at + 6] === 13 ? 8 : 7);
    // The sign of a zlib stream.
    if (bytes[from] !== 0x78) continue;
    const end = bytes.indexOf('endstream', from);
    const packed = bytes.subarray(from, end < 0 ? undefined : end);
    // Piece by piece: whole, it could take all the memory of the service.
    let last: Buffer = Buffer.alloc(0);
    try {
      for await (const piece of Readable.from([packed]).pipe(createInflate())) {
        total += piece.length;
        const text = Buffer.concat([last, piece]);
        if (total > MAX_UNPACKED || holds(text)) return false;
        last = text.subarray(-longest);
      }
    } catch {
      // A picture that only looks like one, or the end of the line after the data: what came before was read.
    }
    if (end >= 0) at = end;
  }
  return true;
}

let last: Promise<unknown> = Promise.resolve();
/** One at a time for the whole service, which is one process: a page with maps takes most of the renderer. */
export async function alone<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const before = last;
  const { promise: over, resolve } = Promise.withResolvers<void>();
  // One that gives up does not let the next one in before its turn.
  last = before.then(() => over);
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort', stop, { once: true });
    await Promise.race([before, stopped]);
    return await work();
  } finally {
    signal.removeEventListener('abort', stop);
    resolve();
  }
}

export type PageMaps = ReturnType<typeof createPageMaps>;
/** The maps of the pages of an atlas, printed with the token of its job. No row of a layer is kept. */
export function createPageMaps(
  definition: Definition,
  prints: readonly AtlasPrint[],
  run: Pick<JobRun, 'id' | 'signal' | 'lease'>,
  { config, log, now }: Pick<MakeDeps, 'config' | 'log' | 'now'>,
) {
  const { id: job, signal } = run;
  const { zonings, projection, maps: settings } = config.deployment;
  const trustedUrls = [config.portalUrl, ...config.trustedUrls];
  const isTrusted = createTrust(trustedUrls);
  const { lease, tokens, reasonOf } = notedLease(run.lease);
  const refused = (reason: string, block?: string, failure: 'print' | 'heavy-map' | 'no-place' = 'print') => {
    log.warn({ job, block, reason }, 'map not made');
    return new JobFailed(failure);
  };
  /** What stops the page: the end of the job or of its session, else this. */
  const told = (error: unknown, failure: 'source' | 'print', block?: string): unknown => {
    signal.throwIfAborted();
    if (error instanceof JobFailed) return error;
    const reason = error instanceof DataError ? error.code : 'unknown';
    log.warn({ job, block, reason }, 'map not made');
    return reasonOf(new JobFailed(failure));
  };
  const templates = new Map(
    prints.map(({ block, template }) => {
      try {
        return [block, templateOf(template)] as const;
      } catch {
        throw refused('TEMPLATE', block);
      }
    }),
  );
  const { blocks } = pageOf(definition, 0);
  const own = blocks.filter((block): block is BlockOf<'map'> => block.type === 'map');
  // One for all: the application refuses maps of several projections.
  const [first] = templates.values();
  const isFramed = framedMaps(blocks).framed.length > 0;
  const wkid = (first && wkidOf(first)) ?? WEB_MERCATOR;
  const seen = prints.map(({ block, seen }): ComposeMaps['seen'][number] => {
    const named = new Set(own.find(({ id }) => id === block)?.layers.map(({ key }) => key));
    // The renderer needs the address of a layer only to know that a setting was made for it.
    const layers = seen.layers.map(({ facts, original }) => ({
      facts: { ...facts, sublayers: null, url: named.has(facts.key) ? facts.url : null },
      original,
    }));
    return { block, ...seen, layers };
  });
  const client = createDataClient({
    ...{ tokens: lease, trustedUrls, zonings, thresholds: () => [], maxRows: MAX_JOB_ROWS },
    now: () => now().getTime(),
  });
  const print = createPrinter({ tokens: lease, trustedUrls });
  let address: string | null = null;
  async function printUrl(): Promise<string> {
    if (address !== null) return address;
    const contents = createPortalContents({
      ...{ tokens: lease, trustedUrls, portalUrl: config.portalUrl },
      ...settings,
    });
    address = (await contents.readGallery(signal)).printUrl;
    if (address === null) throw refused('NO_PRINT_SERVICE');
    return address;
  }

  return {
    /** What the composition of the page of this entity needs. */
    async of(entity: Entity): Promise<ComposeMaps> {
      const zoning = zonings.find(({ id }) => id === entity.level);
      if (isFramed && !zoning?.hasShapes) throw refused('NO_OUTLINES', undefined, 'no-place');
      if (!zoning?.hasShapes) return { seen, place: { area: null, shapes: null } };
      // Its layer has no such thing: asking again would change nothing.
      const orNull = (error: unknown): null => {
        if (error instanceof DataError && error.code === 'refused') return null;
        throw error;
      };
      try {
        const [area, shapes] = await Promise.all([
          client.extent(zoning, entity, wkid, signal).catch(orNull),
          client.shapes(zoning, entity, projection ?? WEB_MERCATOR, signal, true).catch(orNull),
        ]);
        // Framed as the web map is, it would show another place without a word.
        if (isFramed && !area) throw refused('NO_OUTLINE', undefined, 'no-place');
        return {
          seen,
          place: { area: area && { ...area, wkid }, shapes: shapes as ComposeMaps['place']['shapes'] },
        };
      } catch (error) {
        throw told(error, 'source');
      }
    },
    /** The document with its printed maps, and the bytes of each by the text that stands for them. */
    async printed(document: ComputedDocument, placed: readonly Placed[]) {
      const files = new Map<string, ComputedDocument['files'][number]>();
      const bytes = new Map<string, Uint8Array>();
      let total = 0;
      for (const [i, { block, ...place }] of placed.entries()) {
        const template = templates.get(block);
        const frame = document.pages[0]?.blocks.find(({ id }) => id === block)?.rect;
        const webMap = template && frame && webMapFor(template, place, frame, isTrusted);
        if (!webMap) throw refused('NO_PLACE', block);
        let file: Uint8Array | null;
        try {
          file = await print(await printUrl(), webMap, signal);
        } catch (error) {
          throw told(error, 'print', block);
        }
        total += file?.length ?? 0;
        if (!file || total > MAX_TOGETHER) throw refused('HEAVY_MAP', block, 'heavy-map');
        if (!(await isCleanPdf(file, [...tokens]))) throw refused('NOT_A_CLEAN_PDF', block);
        signal.throwIfAborted();
        const mark = randomUUID();
        bytes.set(mark, file);
        files.set(block, { id: `map-${i + 1}`, type: 'application/pdf', base64: mark });
      }
      return { document: withMapFiles(document, files), files: bytes };
    },
  };
}
