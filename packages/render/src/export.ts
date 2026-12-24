import type { ComputedDocument } from '@mapstudio/core';
import type { Browsers } from './browsers.ts';
import { exportPdf, formatOf } from './export-pdf.ts';
import { pdfToPng } from './png.ts';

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
    async (making) => {
      const pdf = await exportPdf(making, document, 'standard');
      return output === 'png' ? pdfToPng(pdf, document, making.signal) : pdf;
    },
    { timeoutMs: exportTimeout(document), signal },
  );
}
