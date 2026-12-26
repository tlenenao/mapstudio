import type { Page } from 'playwright';
import { expect, onTestFinished, test, vi } from 'vitest';
import type { Browsers, Limits } from './browsers.ts';
import { exportFile, exportPrinterFile } from './export.ts';
import { exportPdf } from './export-pdf.ts';
import { exportPrinterPdf } from './export-printer.ts';
import { failure } from './failure.ts';
import { pdfToPng, pngSheet } from './png.ts';
import { blockOf, documentOf, documentOfPages } from './testing/documents.ts';

vi.mock('./export-pdf.ts', { spy: true });
vi.mock('./export-printer.ts', { spy: true });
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
test('an accessible PDF has a profile of its own', async () => {
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  const document = documentOf();
  expect(await exportFile(browsersOf().browsers, document, 'pdf-accessible')).toBe(PDF);
  expect(vi.mocked(exportPdf).mock.lastCall?.slice(1)).toEqual([document, 'accessible']);
});
test('a PDF for a printer takes one place too, with the profile and the time of its format', async () => {
  const made = { pdf: PDF, warnings: ['transparency-shift' as const] };
  vi.mocked(exportPrinterPdf).mockResolvedValue(made);
  const { browsers, asked, making } = browsersOf();
  const document = documentOf([], { format: 'a3-landscape' });
  const { signal } = new AbortController();
  expect(await exportPrinterFile(browsers, document, signal, '/printer.icc')).toBe(made);
  const [used, ...others] = vi.mocked(exportPrinterPdf).mock.lastCall ?? [];
  expect(used?.signal).toBe(making.signal);
  expect(others).toEqual([document, '/printer.icc']);
  expect(asked).toEqual([{ timeoutMs: 60_000, signal }]);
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
test('leaves more time to several pages', async () => {
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  const { browsers, asked } = browsersOf();
  await exportFile(browsers, documentOfPages([], []), 'pdf');
  expect(asked).toMatchObject([{ timeoutMs: 60_000 }]);
});
test('leaves as much time to the maps of an A4 page for a printer, and to nothing else', async () => {
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  vi.mocked(pdfToPng).mockResolvedValue(PNG);
  vi.mocked(exportPrinterPdf).mockResolvedValue({ pdf: PDF, warnings: [] });
  const map = blockOf({ kind: 'map', files: { pdf: 'file', svg: null }, background: '#dfe7ec' });
  const files = [{ id: 'file', type: 'application/pdf' as const, base64: 'AAAA' }];
  const { browsers, asked } = browsersOf();
  const withMap = documentOf([map], { files });
  await exportPrinterFile(browsers, withMap);
  await exportPrinterFile(browsers, documentOf());
  for (const output of ['pdf', 'pdf-accessible', 'png'] as const) await exportFile(browsers, withMap, output);
  expect(asked.map(({ timeoutMs }) => timeoutMs)).toEqual([60_000, 15_000, 15_000, 15_000, 15_000]);
});

test('too late: the maps are to blame only if they took more than half of the time', async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const map = blockOf({ kind: 'map', files: { pdf: 'file', svg: null }, background: '#dfe7ec' });
  const files = [{ id: 'file', type: 'application/pdf' as const, base64: 'AAAA' }];
  const [plain, withMap] = [documentOf(), documentOf([map], { files })];
  const late = failure(504, 'The export took too long');
  // Alone, it has a name.
  const refused = { statusCode: 422, message: 'The maps take too long', block: map.id };
  const exported = (document: typeof plain, output: 'pdf' | 'png') =>
    exportFile(browsersOf().browsers, document, output).catch((error) => error);
  // The page takes `page` ms, then the maps the rest of the 15 s.
  const printIn = (page: number): typeof exportPdf => {
    return async ({ open }) =>
      open(async () => {
        vi.advanceTimersByTime(page);
        return PDF;
      });
  };
  const expire =
    (page: number, limit = 15_000) =>
    async () => {
      vi.advanceTimersByTime(limit - page);
      throw late;
    };
  const pdfIn = (page: number) =>
    vi.mocked(exportPdf).mockImplementation(async (...args) => {
      await printIn(page)(...args);
      return expire(page)();
    });
  // A quick page and an endless map.
  pdfIn(1000);
  expect(await exported(withMap, 'pdf')).toMatchObject(refused);
  expect(await exported(plain, 'pdf')).toBe(late);
  // A slow page and a small map: without the map, it would be late all the same.
  pdfIn(14_900);
  expect(await exported(withMap, 'pdf')).toBe(late);
  pdfIn(7500);
  expect(await exported(withMap, 'pdf')).toBe(late);
  pdfIn(7499);
  expect(await exported(withMap, 'pdf')).toMatchObject(refused);
  // Ghostscript draws them.
  for (const [page, answer] of [
    [1000, refused],
    [14_900, late],
  ] as const) {
    vi.mocked(exportPdf).mockImplementation(printIn(page));
    vi.mocked(pdfToPng).mockImplementation(expire(page));
    expect(await exported(withMap, 'png')).toMatchObject(answer);
  }
  // So does the conversion for a printer.
  vi.mocked(exportPrinterPdf).mockImplementation(async ({ open }) => {
    await open(async () => void vi.advanceTimersByTime(1000));
    return expire(1000, 60_000)();
  });
  const { signal } = new AbortController();
  expect(await exportPrinterFile(browsersOf().browsers, withMap, signal).catch((e) => e)).toMatchObject(
    refused,
  );
  // Of two, nobody knows which one.
  pdfIn(1000);
  const second = { ...map, id: 'other', content: { ...map.content, files: { pdf: 'more', svg: null } } };
  const two = documentOf([map, second as typeof map], {
    files: [...files, { ...files[0], id: 'more' }] as typeof files,
  });
  expect(await exported(two, 'pdf')).toMatchObject({ ...refused, block: undefined });
  // The page is not even printed.
  vi.mocked(exportPdf).mockImplementation(expire(0));
  expect(await exported(withMap, 'pdf')).toBe(late);
  // Any other error stays what it is.
  const other = new Error('Ghostscript failed');
  vi.mocked(exportPdf).mockResolvedValue(PDF);
  vi.mocked(pdfToPng).mockRejectedValue(other);
  expect(await exported(withMap, 'png')).toBe(other);
});
