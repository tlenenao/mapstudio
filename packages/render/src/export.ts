import type { ComputedDocument } from '@mapstudio/core';
import type { Browsers, Making } from './browsers.ts';
import { exportPdf, formatOf } from './export-pdf.ts';
import { failure } from './failure.ts';
import { pdfToPng, pngSheet } from './png.ts';

const exportTimeout = (document: ComputedDocument): number =>
  formatOf(document).id.startsWith('a3') ? 60_000 : 15_000;

/** One place and one timeout for the whole file. `signal` cancels it, even while it waits for its turn. */
export function exportFile(
  browsers: Browsers,
  document: ComputedDocument,
  output: 'pdf' | 'pdf-accessible' | 'png',
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const timeoutMs = exportTimeout(document);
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
        if (output === 'pdf') return await exportPdf(making, document, 'standard');
        if (output === 'pdf-accessible') return await exportPdf(making, document, 'accessible');
        const pdf = await exportPdf(making, document, 'standard', pngSheet(document));
        return await pdfToPng(pdf, document, signal);
      } catch (error) {
        // More than half of the time went after the prints of the page: the person must hear of the maps.
        // Otherwise the page itself is slow, and to remove a map would not help.
        const late = (error as { statusCode?: number }).statusCode === 504;
        const slowMaps = performance.now() - printedAt > timeoutMs / 2;
        if (late && slowMaps && document.files.some(({ type }) => type === 'application/pdf'))
          throw failure(422, 'The maps take too long');
        throw error;
      }
    },
    { timeoutMs, signal },
  );
}
