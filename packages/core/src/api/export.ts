import { type ComputedDocument, computedDocumentSchema, idSchema } from '../schema/index.ts';
import { z } from '../schema/zod.ts';
import { request } from './envelope.ts';
import type { PrintTemplate } from './jobs.ts';

// Apart from `index.ts`: the application sends these requests, and does not carry their schema.

// A page with its maps does not fit in the 2 MB of the other requests. For the service and the renderer alike.
export const MAX_EXPORT_BYTES = 40 * 1024 * 1024;
/** Of the images of a page, together: the rest of the request is for its maps. */
export const MAX_IMAGES_BYTES = 12 * 1024 * 1024;
// Of the file made, for both too. An A3 page of noise at 300 dpi is a PNG of 52 MB.
export const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const exportOutputSchema = z.enum(['pdf', 'png', 'svg', 'pdf-accessible', 'pdf-printer']);
export type ExportOutput = z.infer<typeof exportOutputSchema>;
export const exportRequestSchema = request(
  z
    .strictObject({
      output: exportOutputSchema,
      document: computedDocumentSchema,
      // This one alone, at its own size.
      block: idSchema.optional(),
    })
    .refine(
      ({ output, document, block }) =>
        block === undefined ||
        (output === 'svg' && document.pages.some(({ blocks }) => blocks.some(({ id }) => id === block))),
      { error: 'one block of the page, as SVG only' },
    )
    // Of several, the others would be missing without a word.
    .refine(({ output, document }) => document.pages.length === 1 || output.startsWith('pdf'), {
      path: ['document', 'pages'],
      error: 'a picture has one page',
    }),
);
/** What the renderer draws. */
export type ExportRequest = z.infer<typeof exportRequestSchema>;
/** What a browser asks the service for. `prints`: what each map was printed from, that the service judges and keeps to itself. */
export type AskedExport = ExportRequest & { prints?: PrintTemplate[] };

/** The document with these files, by block, in place of the frames of its maps. */
export function withMapFiles(
  document: ComputedDocument,
  files: ReadonlyMap<string, ComputedDocument['files'][number]>,
): ComputedDocument {
  const { background } = document.theme.colors;
  const pages = document.pages.map((page) => ({
    ...page,
    blocks: page.blocks.map((block) => {
      const file = files.get(block.id);
      if (!file) return block;
      const use = file.type === 'application/pdf' ? 'pdf' : 'svg';
      const names = { pdf: null, svg: null, [use]: file.id };
      return { ...block, content: { kind: 'map' as const, files: names, background } };
    }),
  }));
  return { ...document, pages, files: [...document.files, ...files.values()] };
}

// What changed in the PDF for a printer although it was made. Without a schema: the application reads them.
export const EXPORT_WARNINGS = ['gradient-rasterized', 'transparency-shift', 'hidden-content'] as const;
export type ExportWarning = (typeof EXPORT_WARNINGS)[number];
export const EXPORT_WARNINGS_HEADER = 'X-Export-Warnings';
/** From the value of this header. Any other word is left out. */
export function exportWarningsOf(value: string | null): ExportWarning[] {
  const words = value?.split(/, */) ?? [];
  return EXPORT_WARNINGS.filter((warning) => words.includes(warning));
}

/** The problems of a page that let it be exported. Any other one: something is missing, or it would tell something false. */
export const PAGE_WARNINGS = [
  ...(['no-data', 'annotation', 'map-legend', 'map-image', 'missing-alt', 'no-bleed'] as const),
] as const;
/** `output`: a screen reader must be told of every picture. */
export const isPageWarning = (kind: string, output?: ExportOutput): boolean =>
  (PAGE_WARNINGS as readonly string[]).includes(kind) &&
  !(kind === 'missing-alt' && output === 'pdf-accessible');

// Of the maps drawn in an accessible PDF. Two exports at once with 4 MB each take 949 of the 1536 MB of the renderer;
// with 8 MB, 1431: see the `pdf` job.
export const MAX_DRAWINGS_BYTES = 4 * 1024 * 1024;
// The heaviest first.
const drawingsOf = ({ pages, files }: ComputedDocument) =>
  pages
    .flatMap(({ blocks }) => blocks)
    .flatMap(({ id, content }) => {
      const file = content.kind === 'map' && files.find((file) => file.id === content.files.svg);
      return file ? [{ id, base64: file.base64 }] : [];
    })
    .sort((a, b) => b.base64.length - a.base64.length);
export const heaviestMap = (document: ComputedDocument): string | undefined => drawingsOf(document)[0]?.id;
/** The heaviest map, when the drawings are too heavy together. */
export function tooHeavyMap(document: ComputedDocument): string | null {
  const drawings = drawingsOf(document);
  const bytes = drawings.reduce((sum, { base64 }) => sum + (base64.length * 3) / 4, 0);
  return bytes > MAX_DRAWINGS_BYTES ? (drawings[0]?.id ?? null) : null;
}

// Comments and other parts that are not read, then the start of a picture, with what follows up to the next tag.
const PICTURES =
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<(?:[^\s<>/:]+:)?(?:image|feImage)(?=[\s/])([^<]*)/g;
// Read whole, one after the other: a value can hold what looks like another one, or the end of the tag.
const ATTRIBUTE = /[\s/]*([^\s=>"'/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
function* addressesIn(svg: string): Generator<string> {
  for (const [, tag = ''] of svg.matchAll(PICTURES)) {
    ATTRIBUTE.lastIndex = 0;
    for (let found = ATTRIBUTE.exec(tag); found; found = ATTRIBUTE.exec(tag)) {
      const [, name = '', double, single] = found;
      if (/^(?:.*:)?href$/.test(name)) yield (double ?? single ?? '').trim();
    }
  }
}
/** A map with a picture that is not in its file: nothing asks for it, and it would be missing. After `tooHeavyMap`. */
export function remotePictureMap(document: ComputedDocument): string | null {
  const remote = drawingsOf(document).find(({ base64 }) => {
    // One character per byte: the names and the starts of the addresses are ASCII.
    const bytes = Uint8Array.fromBase64(base64);
    let svg = '';
    for (let at = 0; at < bytes.length; at += 8192)
      svg += String.fromCharCode(...bytes.subarray(at, at + 8192));
    return addressesIn(svg).some((address) => !/^(?:data:|#)/i.test(address));
  });
  return remote?.id ?? null;
}
