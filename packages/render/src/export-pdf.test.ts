import { type ComputedBlock, MAX_DRAWINGS_BYTES } from '@mapstudio/core';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Page } from 'playwright';
import { afterEach, expect, test, vi } from 'vitest';
import { accessible } from './accessible.ts';
import { fixApostrophes } from './apostrophe.ts';
import type { Making } from './browsers.ts';
import { exportPdf, printPage } from './export-pdf.ts';
import { overlay } from './overlay.ts';
import { blockOf, documentOf, documentOfPages } from './testing/documents.ts';
import { LABEL, mapPdf } from './testing/map-pdf.ts';

vi.mock('./accessible.ts', { spy: true });
vi.mock('./apostrophe.ts', { spy: true });
vi.mock('./overlay.ts', { spy: true });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// Stands for Chromium and for the page of the application. The page can only draw after a while, then takes some
// time to be ready. Chromium rounds the size of a page: the file never has exactly the size asked for.
function pageOf({
  pages = 1,
  // The block of a map that cannot be drawn, if any.
  ready = async (): Promise<string | undefined> => undefined,
  fonts = ['loaded', 'unloaded'],
  size = [600, 847] as [number, number],
} = {}) {
  const drawn: { drawn: unknown; layer: unknown; marks: unknown }[] = [];
  const prints: {
    drawn?: unknown;
    layer?: unknown;
    marks?: unknown;
    background: string;
    options: Parameters<Page['pdf']>[0];
  }[] = [];
  const style = { background: '' };
  const window: Record<string, unknown> = {
    document: { documentElement: { style }, fonts: new Set(fonts.map((status) => ({ status }))) },
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
  setTimeout(() => {
    window.mapstudioRender = (document: unknown, layer: unknown, marks: unknown) => {
      window.mapstudioReady = tick()
        .then(ready)
        .then((refused) => {
          drawn.push({ drawn: document, layer, marks });
          return refused;
        });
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
      prints.push({ ...drawn.at(-1), background: style.background, options });
      const pdf = await PDFDocument.create();
      for (let i = 0; i < pages; i++) pdf.addPage(size);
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
test('the images of the page go to Chromium, which draws them', async () => {
  const { page, prints } = pageOf();
  const photo = { id: 'photo', type: 'image/png' as const, base64: 'AAAA' };
  const document = documentOf([], { files: [{ id: 'map', type: 'application/pdf', base64: 'AAAA' }, photo] });
  await printPage(page, document);
  expect(prints).toMatchObject([{ drawn: { ...document, files: [photo] } }]);
});
test('the same page is printed again, above the maps: without its background', async () => {
  const { page, prints } = pageOf();
  const [below, above] = [documentOf([], { title: 'below' }), documentOf([], { title: 'above' })];
  await printPage(page, below);
  await printPage(page, above, { layer: 'above' });
  expect(prints).toMatchObject([
    { drawn: below, layer: undefined, background: below.theme.colors.background },
    { drawn: above, layer: 'above', background: 'transparent', options: { printBackground: true } },
  ]);
});
test('with marks, the sheet has room for them and the bleed, and the page paints it itself', async () => {
  const { page, prints } = pageOf({ size: [660, 905] });
  const document = documentOf([], { bleed: 3 });
  const sheet = (await printPage(page, document, { marks: 7 })).getPage(0).getMediaBox();
  expect(prints).toMatchObject([
    { marks: 7, background: 'transparent', options: { width: '230mm', height: '317mm' } },
  ]);
  expect((sheet.width / 72) * 25.4).toBeCloseTo(230, 3);
  expect((sheet.height / 72) * 25.4).toBeCloseTo(317, 3);
  // From the top, where the page starts.
  expect(sheet.y + sheet.height).toBeCloseTo(905, 3);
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
test('cuts every print to another sheet, counted from the top too', async () => {
  const document = documentOf([mapOf('one', 'a')], { files: [fileOf('a', await mapPdf(MAP))] });
  const file = await exportPdf(pageOf().making, document, 'standard', [590, 840]);
  const box = (await PDFDocument.load(file)).getPage(0).getMediaBox();
  expect(box).toEqual({ x: 0, y: 7, width: 590, height: 840 });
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
test('prints the pages of a document in one go, each cut from its top, with a bookmark for each', async () => {
  const { making, prints } = pageOf({ pages: 3 });
  const document = documentOfPages([], [], []);
  const file = await exportPdf(making, document, 'standard');
  // The bookmarks are ours: those of Chromium would name every title of a page.
  expect(prints).toMatchObject([{ drawn: document, options: { outline: false, tagged: true } }]);
  const pdf = await PDFDocument.load(file);
  for (const page of pdf.getPages()) {
    const { x, y, width, height } = page.getMediaBox();
    expect([x, y + height, width]).toEqual([0, expect.closeTo(847, 3), expect.closeTo((210 * 72) / 25.4, 3)]);
  }
  const task = getDocument({ data: file.slice(), verbosity: 0 });
  const read = await task.promise;
  const outline = await read.getOutline();
  const pages = await Promise.all(outline.map(({ dest }) => read.getPageIndex((dest as [never])[0])));
  expect(outline.map(({ title }) => title)).toEqual(['Page 1', 'Page 2', 'Page 3']);
  expect(pages).toEqual([0, 1, 2]);
  await task.destroy();
});
test('refuses a file with fewer pages than the document, and pages of several formats', async () => {
  const document = documentOfPages([], [], []);
  await expect(exportPdf(pageOf({ pages: 2 }).making, document, 'standard')).rejects.toThrow('instead of 3');
  const { making, prints } = pageOf({ pages: 3 });
  const pages = document.pages.map((page, i) => (i === 2 ? { ...page, format: 'square' as const } : page));
  await expect(exportPdf(making, { ...document, pages }, 'standard')).rejects.toMatchObject({
    statusCode: 400,
  });
  expect(prints).toEqual([]);
});

const MAP = { x: 20, y: 30, width: 90, height: 60 };
const mapOf = (id: string, pdf: string | null, changes: Partial<ComputedBlock> = {}): ComputedBlock =>
  blockOf({ kind: 'map', files: { pdf, svg: null }, background: '#dfe7ec' }, { id, rect: MAP, ...changes });
const fileOf = (id: string, pdf: Uint8Array) => ({
  ...{ id, type: 'application/pdf' as const },
  base64: Buffer.from(pdf).toString('base64'),
});
async function textIn(data: Uint8Array): Promise<string> {
  const task = getDocument({ data: data.slice(), verbosity: 0 });
  const { items } = await (await (await task.promise).getPage(1)).getTextContent();
  await task.destroy();
  return items.map((item) => ('str' in item ? item.str : '')).join('');
}

test('without a file for a map, prints once, and lays nothing', async () => {
  const { making, prints } = pageOf();
  await exportPdf(making, documentOf([mapOf('one', null)]), 'standard');
  expect(prints).toMatchObject([{ layer: undefined }]);
  expect(overlay).not.toHaveBeenCalled();
});
test('lays the maps between two prints of the page, made in one browser', async () => {
  const { making, prints } = pageOf();
  const open = vi.fn(making.open);
  const [first, second] = [await mapPdf(MAP), await mapPdf({ ...MAP, layers: true })];
  const document = documentOf([mapOf('one', 'b'), mapOf('none', null), mapOf('two', 'a', { rotation: 30 })], {
    files: [fileOf('a', first), fileOf('b', second)],
  });
  const file = await exportPdf({ ...making, open: open as Making['open'] }, document, 'standard');
  expect(open).toHaveBeenCalledTimes(1);
  const { background } = document.theme.colors;
  expect(prints).toMatchObject([
    { drawn: { ...document, files: [] }, layer: 'below', background },
    { drawn: { ...document, files: [] }, layer: 'above', background: 'transparent' },
  ]);
  expect(overlay).toHaveBeenCalledTimes(1);
  const [input, signal] = vi.mocked(overlay).mock.calls[0] as Parameters<typeof overlay>;
  expect(signal).toBe(making.signal);
  expect(input.offset).toBe(0);
  const frame = { page: 0, rect: MAP, rotation: 0, background: '#dfe7ec' };
  // In their painting order.
  expect(input.maps.map(({ pdf, ...map }) => ({ ...map, pdf: Buffer.from(pdf) }))).toEqual([
    { ...frame, id: 'one', pdf: Buffer.from(second) },
    { ...frame, id: 'two', rotation: 30, pdf: Buffer.from(first) },
  ]);
  // As they come out of the process: nothing reads the maps again.
  expect(file).toBe(await vi.mocked(overlay).mock.results[0]?.value);
  expect(await textIn(file)).toBe(LABEL.repeat(2));
  const read = await PDFDocument.load(file, { updateMetadata: false });
  expect([read.getPageCount(), read.getTitle(), read.getAuthor()]).toEqual([
    ...[1, document.title, document.metadata.author],
  ]);
});
test('lays the maps of every page, and gives their drawings to the accessible PDF', async () => {
  vi.mocked(accessible).mockImplementation(async (pdf) => pdf);
  const mapWith = (id: string, pdf: string, svg: string) =>
    mapOf(id, pdf, { content: { kind: 'map', files: { pdf, svg }, background: '#dfe7ec' } });
  const files = [fileOf('a', await mapPdf(MAP)), fileOf('b', await mapPdf(MAP)), svgOf('c'), svgOf('d')];
  const blocks = [[], [mapWith('one', 'a', 'c')], [mapWith('two', 'b', 'd')]];
  const { pages, ...rest } = documentOfPages([], [], []);
  const document = { ...rest, pages: pages.map((page, i) => ({ ...page, blocks: blocks[i] ?? [] })), files };
  await exportPdf(pageOf({ pages: 3 }).making, document, 'standard');
  const [input] = vi.mocked(overlay).mock.calls[0] as Parameters<typeof overlay>;
  expect(input.maps.map(({ id, page }) => [id, page])).toEqual([
    ['one', 1],
    ['two', 2],
  ]);
  const { making, prints } = pageOf({ pages: 3 });
  await exportPdf(making, document, 'accessible');
  expect(prints).toMatchObject([{ drawn: { files: [svgOf('c'), svgOf('d')] } }]);
});
test('corrects the apostrophes of both prints, never those of a map', async () => {
  const document = documentOf([mapOf('one', 'a')], { files: [fileOf('a', await mapPdf(MAP))] });
  await exportPdf(pageOf().making, document, 'standard');
  expect(fixApostrophes).toHaveBeenCalledTimes(2);
  const [last] = vi.mocked(fixApostrophes).mock.invocationCallOrder.slice(-1);
  expect(last).toBeLessThan(vi.mocked(overlay).mock.invocationCallOrder[0] as number);
});
test('a map that is refused gives the identifier of its block', async () => {
  const files = [fileOf('a', await mapPdf(MAP)), fileOf('b', Buffer.from('%PDF-1.7 nothing'))];
  const document = documentOf([mapOf('good', 'a'), mapOf('4f', 'b')], { files });
  await expect(exportPdf(pageOf().making, document, 'standard')).rejects.toMatchObject({
    ...{ statusCode: 422, block: '4f' },
  });
});

const svgOf = (id: string) => ({ id, type: 'image/svg+xml' as const, base64: 'PHN2Zy8+' });
test('an accessible PDF is one print, with the drawings of its maps and no other file', async () => {
  vi.mocked(accessible).mockImplementationOnce(async (pdf) => pdf);
  vi.mocked(fixApostrophes).mockImplementationOnce((pdf) => pdf.setSubject('corrected'));
  const { making, prints } = pageOf();
  const map = mapOf('one', 'a', {
    alt: 'Ateliers ouverts',
    content: { kind: 'map', files: { pdf: 'a', svg: 'b' }, background: '#dfe7ec' },
  });
  const files = [fileOf('a', await mapPdf(MAP)), svgOf('b'), svgOf('other')];
  const document = documentOf([map], { files });
  const file = await exportPdf(making, document, 'accessible');
  expect(prints).toEqual([
    expect.objectContaining({ drawn: { ...document, files: [svgOf('b')] }, layer: undefined }),
  ]);
  expect(overlay).not.toHaveBeenCalled();
  expect(accessible).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    // The other files would only fill the memory of its process.
    { ...document, files: [svgOf('b')] },
    making.signal,
  );
  // Before the tags are written: their texts come from the file.
  expect((await PDFDocument.load(file)).getSubject()).toBe('corrected');
});
test('a standard PDF does not go through the accessible profile', async () => {
  await exportPdf(pageOf().making, documentOf(), 'standard');
  expect(accessible).not.toHaveBeenCalled();
});
test('a map without its drawing stops the accessible PDF, and gives its block', async () => {
  const { making, prints } = pageOf();
  const document = documentOf([mapOf('4f', 'a')], { files: [fileOf('a', await mapPdf(MAP))] });
  await expect(exportPdf(making, document, 'accessible')).rejects.toMatchObject({
    ...{ statusCode: 422, block: '4f' },
  });
  expect(prints).toEqual([]);
});
test('drawings that would fill the memory are refused before the page, with the heaviest map', async () => {
  const { making, prints } = pageOf();
  const mapWith = (id: string, svg: string) =>
    mapOf(id, 'a', { content: { kind: 'map', files: { pdf: null, svg }, background: '#dfe7ec' } });
  const heavy = { ...svgOf('d'), base64: 'AAAA'.repeat(MAX_DRAWINGS_BYTES / 3) };
  const document = documentOf([mapWith('1a', 'b'), mapWith('4f', 'd')], { files: [svgOf('b'), heavy] });
  await expect(exportPdf(making, document, 'accessible')).rejects.toMatchObject({
    ...{ statusCode: 422, block: '4f' },
  });
  expect(prints).toEqual([]);
});
test('a picture that a map takes from elsewhere is refused before the page, with the map', async () => {
  const { making, prints } = pageOf();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://map.example/tile.png"/></svg>';
  const map = mapOf('4f', 'a', {
    content: { kind: 'map', files: { pdf: null, svg: 'b' }, background: '#dfe7ec' },
  });
  const files = [{ ...svgOf('b'), base64: Buffer.from(svg).toString('base64') }];
  await expect(exportPdf(making, documentOf([map], { files }), 'accessible')).rejects.toMatchObject({
    ...{ statusCode: 422, block: '4f' },
  });
  expect(prints).toEqual([]);
});
test('a map that the page cannot draw stops the print, and gives its block', async () => {
  const { making, prints } = pageOf({ ready: async () => '4f' });
  await expect(exportPdf(making, documentOf(), 'accessible')).rejects.toMatchObject({
    ...{ statusCode: 422, block: '4f' },
  });
  expect(prints).toEqual([]);
});
