import { type ComputedDocument, convert, FORMATS } from '@mapstudio/core';
import { PDFDocument } from 'pdf-lib';
import type { Browsers } from './browsers.ts';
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

const formatOf = (document: ComputedDocument) =>
  FORMATS[(document.pages[0] as ComputedDocument['pages'][0]).format];
export const exportTimeout = (document: ComputedDocument): number =>
  formatOf(document).id.startsWith('a3') ? 60_000 : 15_000;

export async function exportPdf(
  browsers: Browsers,
  document: ComputedDocument,
  profile: PdfProfile,
): Promise<Uint8Array> {
  if (profile === 'accessible') throw failure(501, 'The accessible profile does not exist yet');
  const { width, height } = formatOf(document);
  const printed = await browsers.exportPage(async (page) => {
    await page.waitForFunction(() => window.mapstudioRender !== undefined);
    await page.evaluate(async (document) => {
      window.mapstudioRender?.(document);
      await window.mapstudioReady;
      // Chromium rounds the sheet up: paints it whole, beyond the edges of the page too.
      window.document.documentElement.style.background = document.theme.colors.background;
      // Such a font is replaced without a word.
      if ([...window.document.fonts].some(({ status }) => status === 'error'))
        throw new Error('A font is missing');
    }, document);
    return page.pdf({
      width: `${width}mm`,
      height: `${height}mm`,
      printBackground: true,
      tagged: true,
      outline: true,
      preferCSSPageSize: false,
    });
  }, exportTimeout(document));

  const pdf = await PDFDocument.load(printed, { updateMetadata: false });
  if (pdf.getPageCount() !== 1) throw new Error(`Chromium printed ${pdf.getPageCount()} pages`);
  const sheet = pdf.getPage(0);
  const [w, h] = [convert(width, 'mm', 'pt'), convert(height, 'mm', 'pt')];
  // From the top, where the page starts.
  sheet.setMediaBox(0, sheet.getHeight() - h, w, h);
  setPdfMetadata(pdf, document);
  return pdf.save();
}
