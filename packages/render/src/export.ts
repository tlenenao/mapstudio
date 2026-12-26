import type { ComputedDocument } from '@mapstudio/core';
import type { Browsers, Making } from './browsers.ts';
import { exportPdf, formatOf } from './export-pdf.ts';
import { exportPrinterPdf } from './export-printer.ts';
import { failure } from './failure.ts';
import { pdfToPng, pngSheet } from './png.ts';
import type { PrinterResult } from './printer.ts';

const mapsOf = ({ pages }: ComputedDocument) =>
  pages
    .flatMap(({ blocks }) => blocks)
    .filter(({ content }) => content.kind === 'map' && content.files.pdf !== null);

// An A4 page should take 15 s, and four of them are twice an A3 one. For a printer, the thousands of drawings of a map
// are read several times, converted, then checked: 5 to 8 s, and 15 on a busy machine. It has the time of an A3 page.
const exportTimeout = (document: ComputedDocument, isForPrinter: boolean): number =>
  document.pages.length > 1 ||
  formatOf(document).id.startsWith('a3') ||
  (isForPrinter && mapsOf(document).length > 0)
    ? 60_000
    : 15_000;

/** One place and one timeout for the whole file. `signal` cancels it, even while it waits for its turn. */
function make<File>(
  browsers: Browsers,
  document: ComputedDocument,
  signal: AbortSignal | undefined,
  file: (making: Making) => Promise<File>,
  isForPrinter = false,
): Promise<File> {
  const timeoutMs = exportTimeout(document, isForPrinter);
  return browsers.make(
    async ({ open, signal }) => {
      let printedAt = Number.POSITIVE_INFINITY;
      const making: Making = {
        signal,
        open: async (use) => {
          const result = await open(use);
          printedAt = performance.now();
          return result;
        },
      };
      try {
        return await file(making);
      } catch (error) {
        // More than half of the time went after the prints of the page: the person must hear of the maps.
        // Otherwise the page itself is slow, and to remove a map would not help.
        const late = (error as { statusCode?: number }).statusCode === 504;
        const slowMaps = performance.now() - printedAt > timeoutMs / 2;
        const maps = mapsOf(document);
        if (late && slowMaps && maps.length > 0)
          throw Object.assign(failure(422, 'The maps take too long'), {
            block: maps.length === 1 ? maps[0]?.id : undefined,
          });
        throw error;
      }
    },
    { timeoutMs, signal },
  );
}

export const exportFile = (
  browsers: Browsers,
  document: ComputedDocument,
  output: 'pdf' | 'pdf-accessible' | 'png',
  signal?: AbortSignal,
): Promise<Uint8Array> =>
  make(browsers, document, signal, async (making) => {
    if (output === 'pdf') return exportPdf(making, document, 'standard');
    if (output === 'pdf-accessible') return exportPdf(making, document, 'accessible');
    const pdf = await exportPdf(making, document, 'standard', pngSheet(document));
    return pdfToPng(pdf, document, making.signal);
  });

/** `profile`: the path of an ICC profile, in place of ours. */
export const exportPrinterFile = (
  browsers: Browsers,
  document: ComputedDocument,
  signal?: AbortSignal,
  profile?: string,
): Promise<PrinterResult> =>
  make(browsers, document, signal, (making) => exportPrinterPdf(making, document, profile), true);
