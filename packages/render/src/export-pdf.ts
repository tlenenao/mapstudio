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

// Exactly one page: see `drawnDocumentSchema`.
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
 * One sheet, cut to the exact size of the format, or to `sheet`. The same page can be printed several times. The layer
 * above the maps is on a sheet that is not painted.
 */
export async function printPage(
  page: Page,
  document: ComputedDocument,
  { layer, sheet, files = [], marks = 0 }: PrintOptions = {},
): Promise<PDFDocument> {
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
    outline: true,
    preferCSSPageSize: false,
  });
  const pdf = await loadPdf(printed);
  if (pdf.getPageCount() !== 1) throw new Error(`Chromium printed ${pdf.getPageCount()} pages`);
  const printedSheet = pdf.getPage(0);
  // From the top, where the page starts.
  printedSheet.setMediaBox(0, printedSheet.getHeight() - h, w, h);
  return pdf;
}

export async function exportPdf(
  making: Making,
  document: ComputedDocument,
  profile: PdfProfile,
  sheet?: Sheet,
): Promise<Uint8Array> {
  if (profile === 'accessible') {
    const files = document.pages[0]?.blocks.flatMap(({ id, content }) => {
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
    return accessible(await pdf.save(), { ...document, files: files ?? [] }, making.signal);
  }
  const { below, above, maps } = await printLayers(making, document, { sheet });
  // Given as it is: the files of the maps are read in the process of `overlay` only.
  return above ? overlay({ below, above, maps, offset: 0 }, making.signal) : below;
}

/** The page around its maps, and the maps to lay between. Without a map, `below` is the whole page. */
export async function printLayers(
  { open }: Making,
  document: ComputedDocument,
  options: Pick<PrintOptions, 'sheet' | 'marks'>,
): Promise<{ below: Uint8Array; above: Uint8Array | null; maps: MapFrame[] }> {
  const maps = (document.pages[0]?.blocks ?? []).flatMap(({ id, rect, rotation, content }) => {
    const file = content.kind === 'map' && document.files.find((file) => file.id === content.files.pdf);
    return file
      ? [{ id, rect, rotation, background: content.background, pdf: Buffer.from(file.base64, 'base64') }]
      : [];
  });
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
