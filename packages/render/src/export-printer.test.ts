import type { ComputedBlock } from '@mapstudio/core';
import { PDFDocument } from 'pdf-lib';
import type { Page } from 'playwright';
import { afterEach, expect, test, vi } from 'vitest';
import type { Making } from './browsers.ts';
import { exportPrinterPdf } from './export-printer.ts';
import { failure } from './failure.ts';
import { overlay } from './overlay.ts';
import { toPrinterPdf } from './printer.ts';
import { blockOf, documentOf } from './testing/documents.ts';

vi.mock('./overlay.ts', { spy: true });
vi.mock('./printer.ts', { spy: true });
afterEach(() => void vi.resetAllMocks());

// Stands for Chromium: the size of each sheet is that of the printer PDF.
const prints: Parameters<Page['pdf']>[0][] = [];
const page = {
  waitForFunction: async () => {},
  evaluate: async () => undefined,
  pdf: async (options: Parameters<Page['pdf']>[0]) => {
    prints.push(options);
    const pdf = await PDFDocument.create();
    pdf.addPage([653, 899]);
    return Buffer.from(await pdf.save());
  },
} as unknown as Page;
function makingOf(signal = new AbortController().signal) {
  prints.length = 0;
  const making: Making = { signal, open: (use) => use(page) };
  return making;
}
const mapOf = (id: string): ComputedBlock =>
  blockOf({ kind: 'map', files: { pdf: id, svg: null }, background: '#dfe7ec' }, { id });
const documentWith = (...ids: string[]) =>
  documentOf(ids.map(mapOf), {
    bleed: 3,
    files: ids.map((id) => ({ id, type: 'application/pdf', base64: 'AAAA' })),
  });
const made = { pdf: Buffer.from('printer'), warnings: ['transparency-shift' as const] };
const unexpected = Object.assign(new Error('The printer PDF is not as expected'), {
  cause: new Error('4 glyphs lost'),
});

/** The maps are the content of the sheet; `fails` says with which ones the conversion does. */
function convertWhen(fails: (maps: string[]) => Error | null) {
  const sheets: string[][] = [];
  vi.mocked(overlay).mockImplementation(async ({ maps }) => Buffer.from(maps.map(({ id }) => id).join()));
  vi.mocked(toPrinterPdf).mockImplementation(async (_making, sheet) => {
    const text = Buffer.from(sheet).toString('latin1');
    const maps = text.startsWith('%PDF') || text === '' ? [] : text.split(',');
    sheets.push(maps);
    const error = fails(maps);
    if (error) throw error;
    return made;
  });
  return sheets;
}

test('prints both layers with the bleed and the marks, lays the maps, then converts', async () => {
  const sheets = convertWhen(() => null);
  const making = makingOf();
  const open = vi.spyOn(making, 'open');
  const document = documentWith('one', 'two');
  expect(await exportPrinterPdf(making, document, '/printer.icc')).toBe(made);
  expect(open).toHaveBeenCalledTimes(1);
  expect(prints).toMatchObject([
    { width: '230mm', height: '317mm' },
    { width: '230mm', height: '317mm' },
  ]);
  const [input, signal] = vi.mocked(overlay).mock.lastCall ?? [];
  expect(input).toMatchObject({ offset: 10, band: 7, maps: [{ id: 'one' }, { id: 'two' }] });
  expect(input?.above).not.toBeNull();
  expect(signal).toBe(making.signal);
  expect(sheets).toEqual([['one', 'two']]);
  expect(vi.mocked(toPrinterPdf).mock.lastCall?.slice(2)).toEqual([document, '/printer.icc']);
});
test('a page without a map is printed once, and nothing is laid', async () => {
  convertWhen(() => null);
  await exportPrinterPdf(makingOf(), documentOf([], { bleed: 3 }));
  expect(prints).toHaveLength(1);
  expect(overlay).not.toHaveBeenCalled();
});

test.each([
  ['an unexpected result', unexpected],
  ['a limit', failure(422, 'too long')],
])('names the map that fails alone: %s', async (_label, error) => {
  convertWhen((maps) => (maps.includes('4f') ? error : null));
  for (const ids of [['4f'], ['one', '4f', 'two']]) {
    const refused = await exportPrinterPdf(makingOf(), documentWith(...ids)).catch((error) => error);
    expect(refused).toMatchObject({ statusCode: 422, block: '4f', message: error.message });
    // For the log.
    expect(refused.cause).toBe(error);
  }
});
test('names no map when only all of them together fail', async () => {
  convertWhen((maps) => (maps.length > 1 ? failure(422, 'too long') : null));
  const refused = await exportPrinterPdf(makingOf(), documentWith('one', 'two')).catch((error) => error);
  expect(refused).toMatchObject({ statusCode: 422, message: 'too long' });
  expect(refused.block).toBeUndefined();
});
test('blames no map when the page fails without them, as with a wrong profile', async () => {
  const sheets = convertWhen(() => unexpected);
  await expect(exportPrinterPdf(makingOf(), documentWith('one', 'two'))).rejects.toBe(unexpected);
  expect(sheets).toEqual([['one', 'two'], []]);
  await expect(exportPrinterPdf(makingOf(), documentOf([], { bleed: 3 }))).rejects.toBe(unexpected);
});
test('a map that is already named is not looked for', async () => {
  const sheets = convertWhen(() => null);
  const refused = Object.assign(failure(422, 'Map 4f: damaged'), { block: '4f' });
  vi.mocked(overlay).mockRejectedValue(refused);
  await expect(exportPrinterPdf(makingOf(), documentWith('one', '4f'))).rejects.toBe(refused);
  expect(sheets).toEqual([]);
});
test('a page too long to convert is refused at once: with fewer maps, it would only take longer', async () => {
  const long = Object.assign(failure(422, 'too long'), { code: 'TOO_LONG' });
  const sheets = convertWhen(() => long);
  await expect(exportPrinterPdf(makingOf(), documentWith('one', 'two'))).rejects.toBe(long);
  expect(sheets).toHaveLength(1);
});
test('a file that is too large blames no map: the service says what to do', async () => {
  const large = failure(413, 'too large');
  const sheets = convertWhen(() => large);
  await expect(exportPrinterPdf(makingOf(), documentWith('one', 'two'))).rejects.toBe(large);
  expect(sheets).toHaveLength(1);
});
test('out of time, stops at once; while it looks for the map, still says that the maps are refused', async () => {
  const late = failure(504, 'The export took too long');
  for (const [stopAt, expected, count] of [
    [1, { statusCode: 504 }, 1],
    [3, { statusCode: 422, message: 'too long', block: undefined }, 3],
  ] as const) {
    const stop = new AbortController();
    const sheets = convertWhen((maps) => {
      if (sheets.length === stopAt) stop.abort(late);
      if (stop.signal.aborted) return late;
      return maps.length > 1 ? failure(422, 'too long') : null;
    });
    const refused = await exportPrinterPdf(makingOf(stop.signal), documentWith('one', 'two')).catch(
      (error) => error,
    );
    expect({ block: undefined, ...refused, message: refused.message }).toMatchObject(expected);
    expect(sheets).toHaveLength(count);
  }
});
