import {
  type ComputedDocument,
  convert,
  FORMATS,
  type Format,
  remotePictureMap,
  tooHeavyMap,
} from '@mapstudio/core';
import type { PDFDocument } from 'pdf-lib';
import type { Page } from 'playwright';
import { accessible } from './accessible.ts';
import { fixApostrophes } from './apostrophe.ts';
import { bookmarkPages } from './bookmarks.ts';
import type { Making } from './browsers.ts';
import { failure } from './failure.ts';
import { setPdfMetadata } from './metadata.ts';
import { type MapFrame, overlay } from './overlay.ts';
import { loadPdf } from './pdf.ts';

// What the page to print offers. `mapstudioRender` exists as soon as the page can draw. It sets `mapstudioReady`,
// which resolves once the document is drawn with its fonts, and rejects when it cannot be. With the block of a map
// whose drawing is damaged, if there is one. `marks`: draws the bleed and its background too, and crop marks in a band of
// this width around it, in millimetres.
declare global {
  interface Window {
    mapstudioRender?: (document: ComputedDocument, layer?: Layer, marks?: number) => void;
    mapstudioReady?: Promise<string | undefined>;
  }
}

// Of the page around its maps: `layersOf`, in the application. All of it without one.
type Layer = 'below' | 'above';
export type PdfProfile = 'standard' | 'accessible';

// That of all the pages: see `printPage`.
export const formatOf = (document: ComputedDocument): Format =>
  FORMATS[(document.pages[0] as ComputedDocument['pages'][0]).format];

// Width and height, in points.
export type Sheet = readonly [number, number];

const refused = (block: string, reason: string) =>
  Object.assign(failure(422, `Map ${block}: ${reason}`), { block });

export type PrintOptions = {
  layer?: Layer | undefined;
  // In place of the size of the format.
  sheet?: Sheet | undefined;
  // Those of the maps that the page draws, beside its images. Playwright copies them several times on their way to Chromium.
  files?: ComputedDocument['files'] | undefined;
  // Millimetres: the band of the crop marks, for a printer. The bleed goes with it.
  marks?: number;
};

/**
 * One sheet for each page of the document, cut to the exact size of the format, or to `sheet`. The same document can be
 * printed several times. The layer above the maps is on sheets that are not painted.
 */
export async function printPage(
  page: Page,
  document: ComputedDocument,
  { layer, sheet, files = [], marks = 0 }: PrintOptions = {},
): Promise<PDFDocument> {
  const { pages } = document;
  // Chromium has one size of sheet for a print, and a definition one format.
  if (pages.some(({ format }) => format !== pages[0]?.format)) throw failure(400, 'Pages of several formats');
  const margin = marks > 0 ? 2 * (document.bleed + marks) : 0;
  const { width, height } = formatOf(document);
  const [w, h] = sheet ?? [convert(width + margin, 'mm', 'pt'), convert(height + margin, 'mm', 'pt')];
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  const damaged = await page.evaluate(
    async ({ document, layer, marks, paint }) => {
      window.mapstudioRender?.(document, layer, marks);
      const damaged = await window.mapstudioReady;
      // Chromium rounds the sheet up: paints it whole, beyond the edges of the page too.
      window.document.documentElement.style.background = paint;
      // Such a font is replaced without a word.
      if ([...window.document.fonts].some(({ status }) => status === 'error'))
        throw new Error('A font is missing');
      return damaged;
    },
    {
      document: {
        ...document,
        files: [...files, ...document.files.filter(({ type }) => /^image\/(?:png|jpeg)$/.test(type))],
      },
      layer,
      marks,
      // The band of the marks stays white.
      paint: layer === 'above' || marks > 0 ? 'transparent' : document.theme.colors.background,
    },
  );
  if (damaged) throw refused(damaged, 'its drawing is damaged');
  const printed = await page.pdf({
    width: `${width + margin}mm`,
    height: `${height + margin}mm`,
    printBackground: true,
    tagged: true,
    // Its titles. Several pages have a bookmark each.
    outline: pages.length === 1,
    preferCSSPageSize: false,
  });
  const pdf = await loadPdf(printed);
  if (pdf.getPageCount() !== pages.length)
    throw new Error(`Chromium printed ${pdf.getPageCount()} pages instead of ${pages.length}`);
  // From the top, where the page starts.
  for (const printed of pdf.getPages()) printed.setMediaBox(0, printed.getHeight() - h, w, h);
  if (pages.length > 1)
    bookmarkPages(
      pdf,
      pages.map(({ title }) => title),
    );
  return pdf;
}

export async function exportPdf(
  making: Making,
  document: ComputedDocument,
  profile: PdfProfile,
  sheet?: Sheet,
): Promise<Uint8Array> {
  if (profile === 'accessible') {
    const files = document.pages
      .flatMap(({ blocks }) => blocks)
      .flatMap(({ id, content }) => {
        if (content.kind !== 'map') return [];
        const file = document.files.find((file) => file.id === content.files.svg);
        if (!file) throw refused(id, 'no drawing');
        return [file];
      });
    const heavy = tooHeavyMap(document);
    if (heavy) throw refused(heavy, 'the drawings are too heavy');
    const remote = remotePictureMap(document);
    if (remote) throw refused(remote, 'a picture is not in its drawing');
    const pdf = await making.open((page) => printPage(page, document, { sheet, files }));
    fixApostrophes(pdf);
    return accessible(await pdf.save(), { ...document, files }, making.signal);
  }
  const { below, above, maps } = await printLayers(making, document, { sheet });
  // Given as it is: the files of the maps are read in the process of `overlay` only.
  return above ? overlay({ below, above, maps, offset: 0 }, making.signal) : below;
}

/** The pages around their maps, and the maps to lay between. Without a map, `below` is the whole document. */
export async function printLayers(
  { open }: Making,
  document: ComputedDocument,
  options: Pick<PrintOptions, 'sheet' | 'marks'>,
): Promise<{ below: Uint8Array; above: Uint8Array | null; maps: MapFrame[] }> {
  const maps = document.pages.flatMap(({ blocks }, page) =>
    blocks.flatMap(({ id, rect, rotation, content }) => {
      const file = content.kind === 'map' && document.files.find((file) => file.id === content.files.pdf);
      if (!file) return [];
      const { background } = content;
      return [{ id, page, rect, rotation, background, pdf: Buffer.from(file.base64, 'base64') }];
    }),
  );
  const print = async (page: Page, layer?: Layer) => {
    const pdf = await printPage(page, document, { ...options, layer });
    fixApostrophes(pdf);
    // That of the page below stays when the maps are laid.
    setPdfMetadata(pdf, document);
    return pdf.save();
  };
  return open(async (page) => ({
    below: await print(page, maps.length > 0 ? 'below' : undefined),
    above: maps.length > 0 ? await print(page, 'above') : null,
    maps,
  }));
}
