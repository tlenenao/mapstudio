import { type ComputedDocument, convert, FORMATS, type Format } from '@mapstudio/core';
import { PDFDocument } from 'pdf-lib';
import type { Page } from 'playwright';
import { fixApostrophes } from './apostrophe.ts';
import type { Making } from './browsers.ts';
import { failure } from './failure.ts';
import { setPdfMetadata } from './metadata.ts';

// What the page to print offers. `mapstudioRender` exists as soon as the page can draw. It sets `mapstudioReady`,
// which resolves once the document is drawn with its fonts, and rejects when it cannot be.
declare global {
  interface Window {
    mapstudioRender?: (document: ComputedDocument) => void;
    mapstudioReady?: Promise<void>;
  }
}

export type PdfProfile = 'standard' | 'accessible';

// Exactly one page: see the schema.
export const formatOf = (document: ComputedDocument): Format =>
  FORMATS[(document.pages[0] as ComputedDocument['pages'][0]).format];

/**
 * One sheet, cut to the exact size of the format. The same page can be printed several times: without `background`,
 * the sheet is not painted, to be laid over another one.
 */
export async function printPage(
  page: Page,
  document: ComputedDocument,
  { background = true } = {},
): Promise<PDFDocument> {
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  await page.evaluate(
    async ({ document, paint }) => {
      window.mapstudioRender?.(document);
      await window.mapstudioReady;
      // Chromium rounds the sheet up: paints it whole, beyond the edges of the page too.
      window.document.documentElement.style.background = paint;
      // Such a font is replaced without a word.
      if ([...window.document.fonts].some(({ status }) => status === 'error'))
        throw new Error('A font is missing');
    },
    // Without the files, which the page does not draw: Playwright copies them several times on their way to Chromium.
    {
      document: { ...document, files: [] },
      paint: background ? document.theme.colors.background : 'transparent',
    },
  );
  const { width, height } = formatOf(document);
  const printed = await page.pdf({
    width: `${width}mm`,
    height: `${height}mm`,
    printBackground: true,
    tagged: true,
    outline: true,
    preferCSSPageSize: false,
  });
  const pdf = await PDFDocument.load(printed, { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error(`Chromium printed ${pdf.getPageCount()} pages`);
  const sheet = pdf.getPage(0);
  const [w, h] = [convert(width, 'mm', 'pt'), convert(height, 'mm', 'pt')];
  // From the top, where the page starts.
  sheet.setMediaBox(0, sheet.getHeight() - h, w, h);
  return pdf;
}

export async function exportPdf(
  { open }: Making,
  document: ComputedDocument,
  profile: PdfProfile,
): Promise<Uint8Array> {
  if (profile === 'accessible') throw failure(501, 'The accessible profile does not exist yet');
  const pdf = await open((page) => printPage(page, document));
  fixApostrophes(pdf);
  setPdfMetadata(pdf, document);
  return pdf.save();
}
