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
  output: 'pdf' | 'png',
  signal?: AbortSignal,
): Promise<Uint8Array> {
  return browsers.make(
    async ({ open, signal }) => {
      let printed = false;
      const making: Making = {
        signal,
        open: async (use) => {
          const result = await open(use);
          printed = true;
          return result;
        },
      };
      try {
        if (output === 'pdf') return await exportPdf(making, document, 'standard');
        const pdf = await exportPdf(making, document, 'standard', pngSheet(document));
        return await pdfToPng(pdf, document, signal);
      } catch (error) {
        // The page itself was quick: the person must hear of the maps.
        const late = printed && (error as { statusCode?: number }).statusCode === 504;
        if (late && document.files.some(({ type }) => type === 'application/pdf'))
          throw failure(422, 'The maps take too long');
        throw error;
      }
    },
    { timeoutMs: exportTimeout(document), signal },
  );
}
