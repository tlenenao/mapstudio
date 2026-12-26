import { createHash } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { convert, MAX_FILE_BYTES } from '@mapstudio/core';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, type PDFRef, PDFString } from 'pdf-lib';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { blackenPdf, pageDrawing } from './printer/black.ts';
import { DEFAULT_PROFILE, printerOptions } from './printer/intent.ts';
import { prepare, toPrinterPdf } from './printer.ts';
import { nextChild } from './testing/child.ts';
import { blockOf, documentOf, documentOfPages } from './testing/documents.ts';
import { HEADER, printerPdf, sheetPdf } from './testing/printer-pdf.ts';

const name = PDFName.of;
const making = { signal: new AbortController().signal };
// A page of A4 with 3 mm of bleed and 7 mm of marks, on a sheet that Chromium made a little larger.
const document = documentOf([], { bleed: 3 });
const points = (mm: number) => convert(mm, 'mm', 'pt');
const size: [number, number] = [points(230) + 0.4, points(317) + 0.9];

type LiteralObject = { [name: string]: string | number | LiteralObject };

// In place of Ghostscript: keeps what it gets, and answers with a file prepared here.
let folder: string;
async function answer(pdf: PDFDocument) {
  for (const page of pdf.getPages()) {
    page.setMediaBox(0, 0, points(230), points(317));
    page.setBleedBox(points(7), points(7), points(216), points(303));
    page.setTrimBox(points(10), points(10), points(210), points(297));
  }
  await writeFile(join(folder, 'answer.pdf'), await pdf.save());
}
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'printer-test-'));
  await mkdir(join(folder, 'bin'));
  await mkdir(join(folder, 'tmp'));
  const script = `#!/bin/sh
for arg; do echo "$arg" >> ${folder}/args; last=$arg; done
cp "$last" ${folder}/received.pdf
cp ${folder}/answer.pdf "$(dirname "$last")/printer.pdf"`;
  await writeFile(join(folder, 'bin', 'gs'), script);
  await chmod(join(folder, 'bin', 'gs'), 0o755);
  vi.stubEnv('PATH', `${join(folder, 'bin')}:${process.env.PATH}`);
  vi.stubEnv('TMPDIR', join(folder, 'tmp'));
  await answer(await printerPdf());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true });
});
// What Ghostscript gets.
async function prepared(sheet: PDFDocument) {
  const { before, warnings } = await prepare(await sheet.save(), document);
  return { warnings, pdf: await PDFDocument.load(before, { updateMetadata: false }) };
}

test('gives the converted file, and leaves nothing behind', async () => {
  const printed = await (await sheetPdf({ size })).save();
  const copy = Uint8Array.from(printed);
  const { pdf, warnings } = await toPrinterPdf(making, printed, document);
  expect(Buffer.from(printed).equals(copy)).toBe(true);
  expect(
    Buffer.from(await readFile(join(folder, 'received.pdf'))).equals(
      (await prepare(printed, document)).before,
    ),
  ).toBe(true);
  expect(Buffer.from(pdf).equals(await readFile(join(folder, 'answer.pdf')))).toBe(true);
  expect(warnings).toEqual([]);
  expect(await readdir(join(folder, 'tmp'))).toEqual([]);
});
test('Ghostscript gets the boxes counted from the top, the black ink and the metadata', async () => {
  const { pdf } = await prepared(await sheetPdf({ size, form: '0 0 0 rg BT /F1 9 Tf (abc) Tj ET' }));
  const page = pdf.getPage(0);
  const [media, bleed, trim] = [page.getMediaBox(), page.getBleedBox(), page.getTrimBox()];
  expect(media.y).toBeCloseTo(0.9, 6);
  expect(media.height).toBeCloseTo(points(317), 6);
  expect(size[1] - bleed.y - bleed.height).toBeCloseTo(points(7), 6);
  expect(size[1] - trim.y - trim.height).toBeCloseTo(points(10), 6);
  expect([trim.x, trim.width, trim.height].map((value) => (value / 72) * 25.4)).toEqual(
    [10, 210, 297].map((mm) => expect.closeTo(mm, 6)),
  );
  expect(pageDrawing(pdf).source).toMatch(/^0 g 0 0 9 9 re/);
  expect([pdf.getTitle(), pdf.getAuthor()]).toEqual([document.title, document.metadata.author]);
});
test('the layers of a map get a name, and no automatic change', async () => {
  const sheet = await sheetPdf({ size });
  sheet.catalog.set(name('OCProperties'), sheet.context.obj({ OCGs: [], D: { AS: [], OFF: [] } }));
  const settings = (await prepared(sheet)).pdf.catalog
    .lookup(name('OCProperties'), PDFDict)
    .lookup(name('D'), PDFDict);
  expect(settings.keys().map(String).sort()).toEqual(['/Name', '/OFF']);
});
test('a link is left out: with one, Ghostscript gives up PDF/X', async () => {
  const sheet = await sheetPdf({ size });
  const annots = [{ Subtype: 'Link' }, { Subtype: 'Square' }];
  sheet.getPage(0).node.set(name('Annots'), sheet.context.obj(annots));
  const left = (await prepared(sheet)).pdf.getPage(0).node.Annots();
  expect(left?.asArray().map((_, i) => String(left.lookup(i, PDFDict).get(name('Subtype'))))).toEqual([
    '/Square',
  ]);
});
test('warns of a gradient and of transparency, wherever they are', async () => {
  const warningsFor = async (object: LiteralObject) => {
    const sheet = await sheetPdf({ size });
    sheet.context.register(sheet.context.obj(object));
    return (await prepared(sheet)).warnings;
  };
  expect(await warningsFor({ Resources: { Shading: { S: { ShadingType: 2 } } } })).toEqual([
    'gradient-rasterized',
  ]);
  for (const state of [{ ca: 0.5 }, { CA: 0 }, { BM: 'Multiply' }, { SMask: { S: 'Luminosity' } }])
    expect(await warningsFor({ G: state })).toEqual(['transparency-shift']);
  expect(await warningsFor({ G: { ca: 1, CA: 1, BM: 'Normal', SMask: 'None' } })).toEqual([]);
});
test.each([
  ['a text that is not painted', 'BT /F1 9 Tf 3 Tr (A) Tj ET', ['hidden-content']],
  ['a text that only cuts', 'BT /F1 9 Tf 7 Tr (A) Tj ET', ['hidden-content']],
  ['a text painted again', 'BT /F1 9 Tf 3 Tr 0 Tr (A) Tj ET', []],
  ['a text painted after a state', 'q 3 Tr Q BT /F1 9 Tf (A) Tj ET', []],
  // Letters filled with a gradient or a picture: the text is the clip of what comes next.
  ['a text that cuts an area', 'q BT /F1 9 Tf 7 Tr (A) Tj ET 0 0 9 9 re f Q', []],
  ['a text that cuts a picture, in another state', 'q BT /F1 9 Tf 7 Tr (A) Tj ET q /Im0 Do Q Q', []],
  [
    'a text that cuts nothing before it is over',
    'q BT /F1 9 Tf 7 Tr (A) Tj ET Q 0 0 9 9 re f',
    ['hidden-content'],
  ],
  [
    'a text that cuts nothing but what is elsewhere',
    'q BT /F1 9 Tf 7 Tr (A) Tj ET 50 50 9 9 re f Q',
    ['hidden-content'],
  ],
  ['a text cut in its last letter', 'q BT /F1 9 Tf 7 Tr (AAA) Tj [(A) -900 (A)] TJ ET 35 0 5 9 re f Q', []],
  ['a text cut on its second line', 'q BT /F1 9 Tf 7 Tr (A) Tj 0 -40 Td (A) Tj ET 0 -40 9 9 re f Q', []],
  ['a space', 'BT /F1 9 Tf 3 Tr ( ) Tj [(\\040) 9 <20 A0>] TJ ET', []],
  ['a space beside a letter', 'BT /F1 9 Tf 3 Tr [( ) (A)] TJ ET', ['hidden-content']],
  ['a space of two bytes', 'BT /F2 9 Tf 3 Tr <00200003> Tj ET', []],
  ['two bytes', 'BT /F2 9 Tf 3 Tr <0020> Tj <2041> Tj ET', ['hidden-content']],
  ['an empty text', 'BT /F1 9 Tf 3 Tr () Tj ET', []],
])('tells of what the printer would get and nobody sees: %s', async (_label, form, expected) => {
  const sheet = await sheetPdf({ size, form });
  // As Chromium and most programs write their fonts.
  const { context } = sheet;
  for (const [, object] of context.enumerateIndirectObjects())
    if (object instanceof PDFRawStream && object.dict.lookup(name('Subtype')) === name('Form')) {
      const own = object.dict.lookup(name('Resources'), PDFDict);
      own.lookup(name('Font'), PDFDict).set(name('F2'), context.obj({ Type: 'Font', Subtype: 'Type0' }));
      own.set(name('XObject'), sheet.getPage(0).node.Resources()?.lookup(name('XObject')) as PDFDict);
    }
  expect((await prepared(sheet)).warnings).toEqual(expected);
});
// `Off` is not shown, `On` is. `Both` and `None` are shown with one of their layers.
const layered = async (content: string, off = true) => {
  const sheet = await sheetPdf({ size, content });
  const { context } = sheet;
  const [Off, On] = ['Notes', 'Roads'].map((label) =>
    context.register(context.obj({ Type: 'OCG', Name: PDFString.of(label) })),
  ) as [PDFRef, PDFRef];
  const Both = { Type: 'OCMD', OCGs: [Off, On] };
  const None = { Type: 'OCMD', OCGs: Off };
  const own = sheet.getPage(0).node.Resources() as PDFDict;
  own.set(name('Properties'), context.obj({ Off, On, Both, None }));
  const drawings = own.lookup(name('XObject'), PDFDict);
  const stream = context.stream('0 0 9 9 re f', { Type: 'XObject', Subtype: 'Form', OC: Off });
  drawings.set(name('Fm1'), context.register(stream));
  drawings.set(
    name('Im1'),
    context.register(context.stream('', { Type: 'XObject', Subtype: 'Image', OC: Off })),
  );
  sheet.catalog.set(name('OCProperties'), context.obj({ OCGs: [Off, On], D: { OFF: off ? [Off] : [] } }));
  return (await prepared(sheet)).warnings;
};
test.each([
  ['an area', '/OC /Off BDC 0 0 9 9 re f EMC', true],
  ['a line', '/OC /Off BDC 0 0 m 9 9 l S EMC', true],
  ['a picture', '/OC /Off BDC /Im0 Do EMC', true],
  ['a text in a form', '/OC /Off BDC /Fm0 Do EMC', true],
  ['what is inside a layer that is shown', '/OC /Off BDC /OC /On BDC 0 0 9 9 re f EMC EMC', true],
  ['a form that is in the layer', '/Fm1 Do', true],
  ['a picture that is in the layer', '/Im1 Do', true],
  ['a group whose layers are all off', '/OC /None BDC 0 0 9 9 re f EMC', true],
  ['a group with a layer that is shown', '/OC /Both BDC 0 0 9 9 re f EMC', false],
  // As exports write the layers that they leave out.
  ['nothing', '/OC /Off BDC q 0 0 9 9 re W n Q EMC 0 0 9 9 re f', false],
  ['nothing, after a tag', '/P BMC EMC /OC /On BDC 0 0 9 9 re f EMC', false],
])('a layer that is off is told when it holds something: %s', async (_label, content, isTold) => {
  expect(await layered(content)).toEqual(isTold ? ['hidden-content'] : []);
  expect(await layered(content, false)).toEqual([]);
});
test('a text drawn in a form takes the way to paint of what draws it', async () => {
  const sheet = await sheetPdf({ size, content: '3 Tr /Fm0 Do' });
  expect((await prepared(sheet)).warnings).toEqual(['hidden-content']);
});
test('a spot colour becomes the four inks: only a list of inks is converted', async () => {
  const sheet = await sheetPdf({ size });
  const { context } = sheet;
  const tint = { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [0, 0.6, 1, 0], N: 1 };
  const refs = [
    ['Separation', 'Orange', 'DeviceCMYK', tint],
    ['Separation', 'All', 'DeviceCMYK', tint],
    // Already one of the four inks, or nothing.
    ['Separation', 'Black', 'DeviceCMYK', tint],
    ['Separation', 'None', 'DeviceCMYK', tint],
    // Ghostscript 10.08.1 prints this black as cyan.
    ['DeviceN', ['Black', 'Orange', 'None'], 'DeviceCMYK', tint],
    // The same as the ink alone, which stays black.
    ['DeviceN', ['Black'], 'DeviceCMYK', tint],
    ['Separation', 'Text', 'DeviceCMYK', { ...tint, C1: [0, 0, 0, 1] }],
    // Lighter at its most than the black ink.
    ['Separation', 'Text', 'DeviceCMYK', { ...tint, C1: [0, 0, 0, 0.5] }],
    ['Pattern', ['Separation', 'Orange', 'DeviceRGB', tint]],
  ].map((space) => context.register(context.obj(space as never)));
  const { pdf } = await prepared(sheet);
  expect(refs.map((ref) => String(pdf.context.lookup(ref, PDFArray)).split(' <<')[0])).toEqual([
    '[ /DeviceN [ /Ink0 ] /DeviceCMYK',
    '[ /DeviceN [ /Ink0 ] /DeviceCMYK',
    '[ /Separation /Black /DeviceCMYK',
    '[ /Separation /None /DeviceCMYK',
    '[ /DeviceN [ /Ink0 /Ink1 /None ] /DeviceCMYK',
    '[ /Separation /Black /DeviceCMYK',
    '[ /Separation /Black /DeviceCMYK',
    '[ /DeviceN [ /Ink0 ] /DeviceCMYK',
    '[ /Pattern [ /DeviceN [ /Ink0 ] /DeviceRGB',
  ]);
});
test('a file in which something was lost is not given', async () => {
  await answer(await printerPdf({ form: 'BT /F1 9 Tf (A) Tj ET' }));
  const error = await toPrinterPdf(making, await (await sheetPdf({ size })).save(), document).catch(
    (error) => error,
  );
  expect(error.message).toBe('The printer PDF is not as expected');
  expect(error.cause.message).toBe('4 glyphs lost');
});
test('refuses a sheet without its bleed and marks, and several sheets', async () => {
  const trimmed = await sheetPdf({ size: [points(210), points(297)] });
  await expect(toPrinterPdf(making, await trimmed.save(), document)).rejects.toThrow('no room');
  const two = await sheetPdf({ size });
  two.addPage(size);
  await expect(toPrinterPdf(making, await two.save(), document)).rejects.toThrow('2 pages');
  expect(await readdir(folder)).not.toContain('args');
});
test('each page has its boxes, its black ink and no link, and what one lost is told', async () => {
  const three = documentOfPages([], [], []);
  const pages = { ...three, bleed: 3 };
  const sheetOf = async (forms: string[], make = sheetPdf) => {
    const pdf = await make({ size });
    for (const form of forms) {
      const [page] = await pdf.copyPages(await make({ size, form }), [0]);
      if (page) pdf.addPage(page);
    }
    return pdf;
  };
  const text = 'BT /F1 9 Tf 5 5 Td (abc) Tj ET';
  const sheet = await sheetOf([text, text]);
  sheet.getPage(2).node.set(name('Annots'), sheet.context.obj([{ Subtype: 'Link' }]));
  const printed = await sheet.save();
  const { before } = await prepare(printed, pages);
  const read = await PDFDocument.load(before, { updateMetadata: false });
  const [first, ...others] = read.getPages().map((page) => [page.getBleedBox(), page.getTrimBox()]);
  expect(others).toEqual([first, first]);
  for (const i of [0, 1, 2]) expect(pageDrawing(read, i).source).toMatch(/^0 g 0 0 9 9 re/);
  expect(read.getPage(2).node.Annots()?.asArray()).toEqual([]);

  // Page 2 has more than it had, page 3 less.
  const converted = await sheetOf(
    ['BT /F1 9 Tf 5 5 Td (abcdef) Tj ET', 'BT /F1 9 Tf 5 5 Td (ab) Tj ET'],
    printerPdf,
  );
  await answer(converted);
  const error = await toPrinterPdf(making, printed, pages).catch((error) => error);
  expect(error.cause.message).toBe('page 3: 2 glyphs lost');
  await answer(await sheetOf([text, text], printerPdf));
  await expect(toPrinterPdf(making, printed, pages)).resolves.toMatchObject({ warnings: [] });
});
test('a profile that cannot be read, or in other inks, fails the export before Ghostscript', async () => {
  const printed = await (await sheetPdf({ size })).save();
  const profile = join(folder, 'other.icc');
  const failed = async () => {
    const error = await toPrinterPdf(making, printed, document, profile).catch((error) => error);
    // A fault of the deployment: 500, and no map to blame.
    expect(error).not.toHaveProperty('statusCode');
    return error.message;
  };
  expect(await failed()).toBe('PRINTER_ICC_FILE cannot be read');
  await writeFile(profile, HEADER.replace('CMYK', 'RGB '), 'latin1');
  expect(await failed()).toBe('PRINTER_ICC_FILE is not the CMYK profile of a printer');
  await writeFile(profile, '');
  expect(await failed()).toBe('PRINTER_ICC_FILE is not the CMYK profile of a printer');
  expect(await readdir(folder)).not.toContain('args');
  await writeFile(profile, HEADER, 'latin1');
  await expect(toPrinterPdf(making, printed, document, profile)).resolves.toBeDefined();
});
test('an export given up stops', async () => {
  const reason = new Error('given up');
  const printed = await (await sheetPdf({ size })).save();
  await expect(toPrinterPdf({ signal: AbortSignal.abort(reason) }, printed, document)).rejects.toBe(reason);
});
// Small files that take all the memory or the time there is, as a map from outside may be.
const packed = (content: string) => {
  const stream = deflateSync(content);
  const head = `%PDF-1.7\n1 0 obj\n<</Type /ObjStm /N 1 /First 4 /Filter /FlateDecode /Length ${stream.length}>>`;
  return Buffer.concat([
    Buffer.from(`${head}\nstream\n`),
    stream,
    Buffer.from('\nendstream\nendobj\nstartxref\n0\n%%EOF\n'),
  ]);
};
test('a page that takes too much memory is refused, before and after the conversion', async () => {
  const bomb = packed(`5 0 [${'[]'.repeat(10_000_000)}]`);
  const refusal = { message: 'The page needs too much memory to convert', statusCode: 422 };
  await expect(toPrinterPdf(making, bomb, document)).rejects.toMatchObject(refusal);
  await writeFile(join(folder, 'answer.pdf'), bomb);
  await expect(toPrinterPdf(making, await (await sheetPdf({ size })).save(), document)).rejects.toMatchObject(
    refusal,
  );
}, 60_000);
test('a page with more open states than any drawing is refused, from its process too', async () => {
  const sheet = await sheetPdf({ size, content: `${'q '.repeat(4_000_000)}${'Q '.repeat(4_000_000)}` });
  await expect(toPrinterPdf(making, await sheet.save(), document)).rejects.toMatchObject({
    message: expect.stringContaining('too many'),
    statusCode: 422,
  });
}, 60_000);
// Two pages, each with a map of so many characters of drawing.
async function twoMaps(...lengths: number[]) {
  const sheet = await PDFDocument.create({ updateMetadata: false });
  for (const length of lengths) {
    const one = await sheetPdf({ size, content: '0 0 9 9 re f\n'.repeat(length / 13) });
    const [page] = await sheet.copyPages(one, [0]);
    sheet.addPage(page);
  }
  const pages = documentOfPages(...lengths.map(() => [])).pages.map((page, i) => ({
    ...page,
    blocks: [
      blockOf({ kind: 'map', files: { pdf: `f${i}`, svg: null }, background: '#dfe7ec' }, { id: `m${i}` }),
    ],
  }));
  return { sheet: await sheet.save(), document: { ...document, pages } };
}
test('each page has its own limit: together, two maps may be longer than one', async () => {
  const { sheet, document } = await twoMaps(13_000_000, 13_000_000);
  await expect(prepare(sheet, document)).resolves.toMatchObject({ warnings: [] });
}, 60_000);
test('the only map of a page that is too long is named', async () => {
  const { sheet, document } = await twoMaps(13_000, 26_000_000);
  await expect(prepare(sheet, document)).rejects.toMatchObject({
    ...{ statusCode: 422, code: 'TOO_LONG', block: 'm1' },
  });
}, 60_000);
test('a form drawn too often is refused before Ghostscript, with what to reduce', async () => {
  const sheet = await sheetPdf({
    size,
    content: '/Fm0 Do '.repeat(400),
    form: '0 0 9 9 re f\n'.repeat(66_000),
  });
  await expect(toPrinterPdf(making, await sheet.save(), document)).rejects.toMatchObject({
    message:
      'The page and its maps hold more than 20 million characters of drawing in all: show fewer objects or layers',
    statusCode: 422,
  });
  expect(await readdir(folder)).not.toContain('args');
});
test('a result that Ghostscript made too long is refused, packed or by its size', async () => {
  const refusal = {
    message:
      'Once converted for a printer, the page is too long to check: remove the gradients along the lines of the maps, or show fewer objects',
    statusCode: 422,
  };
  const printed = await (await sheetPdf({ size })).save();
  await answer(await printerPdf({ content: ' '.repeat(100_000_000) }));
  await expect(toPrinterPdf(making, printed, document)).rejects.toMatchObject(refusal);
  // The same limit as that of the service.
  await truncate(join(folder, 'answer.pdf'), MAX_FILE_BYTES + 1);
  await expect(toPrinterPdf(making, printed, document)).rejects.toMatchObject({ statusCode: 413 });
  expect(await readdir(join(folder, 'tmp'))).toEqual([]);
}, 60_000);
test('stops its process at the signal', async () => {
  // Each digit starts a number that is read to the end again: more than 10 s.
  const printed = await (await sheetPdf({ size })).save();
  const endless = Buffer.concat([printed, Buffer.alloc(40_000, '1'), Buffer.from('\n%%EOF')]);
  const started = nextChild();
  const stop = new AbortController();
  const late = new Error('too long');
  setTimeout(() => stop.abort(late), 1000);
  const start = performance.now();
  await expect(toPrinterPdf(stop, endless, document)).rejects.toBe(late);
  expect(performance.now() - start).toBeLessThan(5000);
  expect((await started).signalCode).toBe('SIGKILL');
}, 60_000);
test('refuses the file when its process is killed', async () => {
  void nextChild().then((child) => child.kill());
  const printed = await (await sheetPdf({ size })).save();
  await expect(toPrinterPdf(making, printed, document)).rejects.toMatchObject({ statusCode: 422 });
});
test('leaves nothing on a signal that goes on', async () => {
  const { signal } = new AbortController();
  await toPrinterPdf({ signal }, await (await sheetPdf({ size })).save(), document);
  await expect(toPrinterPdf({ signal }, new Uint8Array(9), document)).rejects.toThrow();
  expect(getEventListeners(signal, 'abort')).toHaveLength(0);
});

const { metadata } = document;
test('the date and the revision, which Ghostscript drops, are given again', () => {
  const options = printerOptions(DEFAULT_PROFILE, metadata, 'a', 'b').join(' ');
  expect(options).toContain('/CreationDate (D:20250115102030Z) /ModDate (D:20250115102030Z) /Revision (7)');
});
test('gives Ghostscript these options and no other', () => {
  const options = printerOptions(DEFAULT_PROFILE, metadata, 'a', 'b');
  expect(options.toSpliced(-3, 1)).toEqual([
    `--permit-file-read=${DEFAULT_PROFILE}`,
    '-sDEVICE=pdfwrite',
    '-dPDFX=4',
    '-dCompatibilityLevel=1.6',
    '-sColorConversionStrategy=CMYK',
    '-sProcessColorModel=DeviceCMYK',
    `-sOutputICCProfile=${DEFAULT_PROFILE}`,
    `-sPrinterProfile=${DEFAULT_PROFILE}`,
    '-dAutoRotatePages=/None',
    '-dDownsampleColorImages=false',
    '-dDownsampleGrayImages=false',
    '-dDownsampleMonoImages=false',
    '-dMaxShadingBitmapSize=125000000',
    '-o',
    'b',
    '-c',
    '-f',
    'a',
  ]);
  const program = options.at(-3);
  for (const part of [
    '/S /GTS_PDFX',
    '/GTS_PDFXVersion (PDF/X-4)',
    '/Trapped /False',
    '/DestOutputProfile {icc}',
  ])
    expect(program).toContain(part);
});
// Ghostscript paints nothing, without a word, for a gradient of 512 kB or more when it may not choose the filter.
test('lets Ghostscript choose the filter of the pictures, with our quality', () => {
  const options = printerOptions(DEFAULT_PROFILE, metadata, 'a', 'b').join(' ');
  expect(options).not.toContain('AutoFilter');
  expect(options).toContain('/ColorACSImageDict << /QFactor 0.15');
});
test('the profile is the one of its notice, and the name of its condition goes with it only', async () => {
  const notice = await readFile(DEFAULT_PROFILE.replace('.ICC', '.LICENSE.txt'), 'utf8');
  const sum = createHash('sha256')
    .update(await readFile(DEFAULT_PROFILE))
    .digest('hex');
  expect(notice).toContain(`SHA-256 of the profile: ${sum}`);
  expect(printerOptions(DEFAULT_PROFILE, metadata, 'a', 'b').join(' ')).toContain('(FOGRA39)');
  const other = printerOptions('/x) (y.icc', metadata, 'a', 'b');
  expect(other.join(' ')).not.toContain('FOGRA39');
  // Never inside the program.
  expect(other.filter((option) => String(option).includes('(y.icc'))).toEqual([
    '--permit-file-read=/x) (y.icc',
    '-sOutputICCProfile=/x) (y.icc',
    '-sPrinterProfile=/x) (y.icc',
  ]);
});

test('black is found by what its resources call it, in the page, a form and a pattern', async () => {
  const pdf = await sheetPdf({ color: '/CS0 cs 0 0 0 scn', form: '/CS0 cs 0 0 0 scn f' });
  const { context } = pdf;
  const spaces = (components: number) => ({
    CS0: ['ICCBased', context.register(context.stream('', { N: components }))],
  });
  const resources = pdf.getPage(0).node.Resources() as PDFDict;
  resources.set(name('ColorSpace'), context.obj(spaces(3)));
  const drawing = (kind: object, components?: number) =>
    context.register(
      context.flateStream('/CS0 cs 0 0 0 scn f', {
        ...kind,
        ...(components ? { Resources: { ColorSpace: spaces(components) } } : {}),
      }),
    );
  const refs = [
    drawing({ Subtype: 'Form' }),
    drawing({ Subtype: 'Form' }, 3),
    drawing({ PatternType: 1 }, 3),
    drawing({ Subtype: 'Form' }, 4),
    drawing({ Subtype: 'Image' }, 3),
  ];
  blackenPdf(pdf);
  expect(pageDrawing(pdf).source).toContain('/CS0 cs 0 g');
  const read = (ref: (typeof refs)[number]) => {
    pdf.getPage(0).node.set(name('Contents'), ref);
    return pageDrawing(pdf).source.includes('0 g');
  };
  expect(refs.map(read)).toEqual([true, true, true, false, false]);
});
