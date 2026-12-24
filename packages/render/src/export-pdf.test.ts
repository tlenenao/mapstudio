import { PDFDocument } from 'pdf-lib';
import type { Page } from 'playwright';
import { expect, test } from 'vitest';
import type { Browsers } from './browsers.ts';
import { exportPdf } from './export-pdf.ts';
import { documentOf } from './testing/documents.ts';

// Chromium rounds the size of a page: the file never has exactly the size asked for.
function browsersOf(pages = 1) {
  const calls: { timeout?: number; options?: Parameters<Page['pdf']>[0]; evaluated: unknown[] } = {
    evaluated: [],
  };
  const page = {
    waitForFunction: async () => {},
    evaluate: async (_script: unknown, argument: unknown) => void calls.evaluated.push(argument),
    pdf: async (options: Parameters<Page['pdf']>[0]) => {
      calls.options = options;
      const pdf = await PDFDocument.create();
      for (let i = 0; i < pages; i++) pdf.addPage([600, 847]);
      return Buffer.from(await pdf.save());
    },
  } as unknown as Page;
  const browsers: Browsers = {
    exportPage: (use, timeout) => {
      calls.timeout = timeout;
      return use(page);
    },
    probe: async () => true,
    close: async () => {},
  };
  return { browsers, calls };
}

test('gives the document to the page, and prints it with its tags', async () => {
  const { browsers, calls } = browsersOf();
  const document = documentOf();
  await exportPdf(browsers, document, 'standard');
  expect(calls.evaluated).toEqual([document]);
  expect(calls.options).toMatchObject({
    width: '210mm',
    height: '297mm',
    printBackground: true,
    tagged: true,
    outline: true,
    preferCSSPageSize: false,
  });
});
test('gives the page the exact size of its format, counted from the top', async () => {
  const pdf = await PDFDocument.load(await exportPdf(browsersOf().browsers, documentOf(), 'standard'));
  const { x, y, width, height } = pdf.getPage(0).getMediaBox();
  expect(x).toBe(0);
  expect(width).toBeCloseTo((210 * 72) / 25.4, 3);
  expect(height).toBeCloseTo((297 * 72) / 25.4, 3);
  expect(y + height).toBeCloseTo(847, 3);
});
test('writes the metadata, and gives the same bytes twice', async () => {
  const document = documentOf();
  const first = await exportPdf(browsersOf().browsers, document, 'standard');
  const read = await PDFDocument.load(first, { updateMetadata: false });
  expect([read.getTitle(), read.getAuthor()]).toEqual([document.title, document.metadata.author]);
  const second = await exportPdf(browsersOf().browsers, document, 'standard');
  expect(Buffer.from(second).equals(first)).toBe(true);
});
test('leaves more time to an A3 page', async () => {
  for (const [format, timeout] of [
    ['a4-landscape', 15_000],
    ['banner', 15_000],
    ['a3-portrait', 60_000],
    ['a3-landscape', 60_000],
  ] as const) {
    const { browsers, calls } = browsersOf();
    await exportPdf(browsers, documentOf([], { format }), 'standard');
    expect([format, calls.timeout]).toEqual([format, timeout]);
  }
});
test('refuses a page that spills over a second sheet', async () => {
  await expect(exportPdf(browsersOf(2).browsers, documentOf(), 'standard')).rejects.toThrow('2 pages');
});
test('does not pass a standard PDF off as an accessible one', async () => {
  const { browsers, calls } = browsersOf();
  await expect(exportPdf(browsers, documentOf(), 'accessible')).rejects.toMatchObject({ statusCode: 501 });
  expect(calls.options).toBeUndefined();
});
