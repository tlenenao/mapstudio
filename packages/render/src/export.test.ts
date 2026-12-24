import { expect, test, vi } from 'vitest';
import type { Browsers, Limits } from './browsers.ts';
import { exportFile } from './export.ts';
import { exportPdf } from './export-pdf.ts';
import { pdfToPng } from './png.ts';
import { documentOf } from './testing/documents.ts';

vi.mock('./export-pdf.ts', { spy: true });
vi.mock('./png.ts', { spy: true });

const [PDF, PNG] = [Buffer.from('pdf'), Buffer.from('png')];
function browsersOf() {
  const asked: Limits[] = [];
  const making = {
    signal: new AbortController().signal,
    open: async () => Promise.reject(new Error('unused')),
  };
  const browsers: Browsers = {
    make: (file, limits) => {
      asked.push(limits);
      return file(making);
    },
    probe: async () => true,
    close: async () => {},
  };
  return { browsers, asked, making };
}

test('one place covers the PDF, then the PNG made from it, with one signal', async () => {
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  vi.mocked(pdfToPng).mockResolvedValue(PNG);
  const { browsers, asked, making } = browsersOf();
  const document = documentOf();
  const { signal } = new AbortController();
  expect(await exportFile(browsers, document, 'pdf', signal)).toBe(PDF);
  expect(pdfToPng).not.toHaveBeenCalled();
  expect(await exportFile(browsers, document, 'png', signal)).toBe(PNG);
  expect(exportPdf).toHaveBeenLastCalledWith(making, document, 'standard');
  expect(pdfToPng).toHaveBeenCalledWith(PDF, document, making.signal);
  expect(asked.map(({ signal }) => signal)).toEqual([signal, signal]);
});
test('leaves more time to an A3 page', async () => {
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  const formats = { 'a4-landscape': 15_000, banner: 15_000, 'a3-portrait': 60_000, 'a3-landscape': 60_000 };
  for (const [format, timeoutMs] of Object.entries(formats)) {
    const { browsers, asked } = browsersOf();
    await exportFile(browsers, documentOf([], { format: format as keyof typeof formats }), 'pdf');
    expect(asked).toMatchObject([{ timeoutMs }]);
  }
});
