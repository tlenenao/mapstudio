import type { Page } from 'playwright';
import { expect, test, vi } from 'vitest';
import type { Browsers, Limits } from './browsers.ts';
import { exportFile } from './export.ts';
import { exportPdf } from './export-pdf.ts';
import { failure } from './failure.ts';
import { pdfToPng, pngSheet } from './png.ts';
import { blockOf, documentOf } from './testing/documents.ts';

vi.mock('./export-pdf.ts', { spy: true });
vi.mock('./png.ts', { spy: true });

const [PDF, PNG] = [Buffer.from('pdf'), Buffer.from('png')];
function browsersOf() {
  const asked: Limits[] = [];
  const making = {
    signal: new AbortController().signal,
    open: async <T>(use: (page: Page) => Promise<T>) => use({} as Page),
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
  const [used, ...others] = vi.mocked(exportPdf).mock.lastCall ?? [];
  expect(used?.signal).toBe(making.signal);
  // In whole pixels from the start: the maps are not read again to cut the sheet.
  expect(others).toEqual([document, 'standard', pngSheet(document)]);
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

test('too late once the page is printed: its maps are too heavy, and nobody knows which one', async () => {
  const map = blockOf({ kind: 'map', files: { pdf: 'file', svg: null }, background: '#dfe7ec' });
  const files = [{ id: 'file', type: 'application/pdf' as const, base64: 'AAAA' }];
  const [plain, withMap] = [documentOf(), documentOf([map], { files })];
  const late = failure(504, 'The export took too long');
  const exported = (document: typeof plain, output: 'pdf' | 'png') =>
    exportFile(browsersOf().browsers, document, output).catch((error) => error);
  const printed: typeof exportPdf = async ({ open }) => {
    await open(async () => {});
    throw late;
  };
  vi.mocked(exportPdf).mockImplementation(printed);
  expect(await exported(withMap, 'pdf')).toMatchObject({
    statusCode: 422,
    message: 'The maps take too long',
  });
  expect(await exported(plain, 'pdf')).toBe(late);
  // Ghostscript draws them.
  vi.mocked(exportPdf).mockImplementation(async ({ open }) => open(async () => PDF));
  vi.mocked(pdfToPng).mockRejectedValue(late);
  expect(await exported(withMap, 'png')).toMatchObject({ statusCode: 422 });
  // The page itself: the maps are not the cause.
  vi.mocked(exportPdf).mockRejectedValue(late);
  expect(await exported(withMap, 'pdf')).toBe(late);
  // Any other error stays what it is.
  const other = new Error('Ghostscript failed');
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  vi.mocked(pdfToPng).mockRejectedValue(other);
  expect(await exported(withMap, 'png')).toBe(other);
});
