import { PDFDocument } from 'pdf-lib';
import type { Page } from 'playwright';
import { afterEach, expect, test, vi } from 'vitest';
import { fixApostrophes } from './apostrophe.ts';
import type { Making } from './browsers.ts';
import { exportPdf, printPage } from './export-pdf.ts';
import { documentOf } from './testing/documents.ts';

vi.mock('./apostrophe.ts', { spy: true });
afterEach(() => void vi.unstubAllGlobals());

// Stands for Chromium and for the page of the application. The page can only draw after a while, then takes some
// time to be ready. Chromium rounds the size of a page: the file never has exactly the size asked for.
function pageOf({ pages = 1, ready = async () => {}, fonts = ['loaded', 'unloaded'] } = {}) {
  const drawn: unknown[] = [];
  const prints: { drawn: unknown; background: string; options: Parameters<Page['pdf']>[0] }[] = [];
  const style = { background: '' };
  const window: Record<string, unknown> = {
    document: { documentElement: { style }, fonts: new Set(fonts.map((status) => ({ status }))) },
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
  setTimeout(() => {
    window.mapstudioRender = (document: unknown) => {
      window.mapstudioReady = tick()
        .then(ready)
        .then(() => drawn.push(document));
    };
  }, 5);
  vi.stubGlobal('window', window);
  // Only its text and its argument reach the browser: a function sees nothing of its module.
  const inPage = (script: unknown, argument?: unknown) =>
    new Function('argument', `return (${script})(argument)`)(structuredClone(argument));
  const page = {
    waitForFunction: async (script: unknown) => {
      while (!inPage(script)) await tick();
    },
    evaluate: async (script: unknown, argument: unknown) => inPage(script, argument),
    pdf: async (options: Parameters<Page['pdf']>[0]) => {
      prints.push({ drawn: drawn.at(-1), background: style.background, options });
      const pdf = await PDFDocument.create();
      for (let i = 0; i < pages; i++) pdf.addPage([600, 847]);
      return Buffer.from(await pdf.save());
    },
  } as unknown as Page;
  const making: Making = { signal: new AbortController().signal, open: (use) => use(page) };
  return { page, making, prints };
}

test('prints the document once it is drawn, on a sheet painted whole, with its tags', async () => {
  const { making, prints } = pageOf();
  const document = documentOf();
  await exportPdf(making, document, 'standard');
  expect(prints).toMatchObject([
    {
      drawn: document,
      background: document.theme.colors.background,
      options: {
        width: '210mm',
        height: '297mm',
        printBackground: true,
        tagged: true,
        outline: true,
        preferCSSPageSize: false,
      },
    },
  ]);
});
test('the files stay out of Chromium: the page draws none, and two of 40 MB would stop the service', async () => {
  const { page, prints } = pageOf();
  const files = [{ id: 'map', type: 'application/pdf' as const, base64: 'AAAA' }];
  const document = documentOf([], { files });
  await printPage(page, document);
  expect(prints).toMatchObject([{ drawn: { ...document, files: [] } }]);
  expect(document.files).toEqual(files);
});
test('the same page is printed again, without its background', async () => {
  const { page, prints } = pageOf();
  const [below, above] = [documentOf([], { title: 'below' }), documentOf([], { title: 'above' })];
  await printPage(page, below);
  await printPage(page, above, { background: false });
  expect(prints).toMatchObject([
    { drawn: below, background: below.theme.colors.background },
    { drawn: above, background: 'transparent', options: { printBackground: true } },
  ]);
});
test.each([
  [
    'the page cannot draw',
    {
      ready: async () => {
        throw new Error('no drawing');
      },
    },
    'no drawing',
  ],
  ['a font is missing', { fonts: ['loaded', 'error'] }, 'A font is missing'],
])('prints nothing when %s', async (_label, options, message) => {
  const { making, prints } = pageOf(options);
  await expect(exportPdf(making, documentOf(), 'standard')).rejects.toThrow(message);
  expect(prints).toEqual([]);
});
test('gives the page the exact size of its format, counted from the top', async () => {
  const pdf = await PDFDocument.load(await exportPdf(pageOf().making, documentOf(), 'standard'));
  const { x, y, width, height } = pdf.getPage(0).getMediaBox();
  expect(x).toBe(0);
  expect(width).toBeCloseTo((210 * 72) / 25.4, 3);
  expect(height).toBeCloseTo((297 * 72) / 25.4, 3);
  expect(y + height).toBeCloseTo(847, 3);
});
test('writes the metadata, and gives the same bytes twice', async () => {
  const document = documentOf();
  const first = await exportPdf(pageOf().making, document, 'standard');
  const read = await PDFDocument.load(first, { updateMetadata: false });
  expect([read.getTitle(), read.getAuthor()]).toEqual([document.title, document.metadata.author]);
  const second = await exportPdf(pageOf().making, document, 'standard');
  expect(Buffer.from(second).equals(first)).toBe(true);
});
test('corrects the apostrophes of the file it gives', async () => {
  vi.mocked(fixApostrophes).mockImplementationOnce((pdf) => pdf.setSubject('corrected'));
  const file = await exportPdf(pageOf().making, documentOf(), 'standard');
  expect((await PDFDocument.load(file)).getSubject()).toBe('corrected');
});
test('refuses a page that spills over a second sheet', async () => {
  await expect(exportPdf(pageOf({ pages: 2 }).making, documentOf(), 'standard')).rejects.toThrow('2 pages');
});
test('does not pass a standard PDF off as an accessible one', async () => {
  const { making, prints } = pageOf();
  await expect(exportPdf(making, documentOf(), 'accessible')).rejects.toMatchObject({ statusCode: 501 });
  expect(prints).toEqual([]);
});
