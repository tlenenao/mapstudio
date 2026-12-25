import { deflateSync } from 'node:zlib';
import { PDFArray, type PDFContext, PDFDict, type PDFDocument, PDFName, type PDFRawStream } from 'pdf-lib';
import { expect, test } from 'vitest';
import { printerPdf, sheetPdf, withBoxes } from '../testing/printer-pdf.ts';
import { countObjects, verifyPrinterPdf } from './verify.ts';

const name = PDFName.of;
type Options = NonNullable<Parameters<typeof printerPdf>[0]>;
const before = async (options?: Options) => withBoxes(await sheetPdf(options)).save();
async function problemsOf(spoil: (pdf: PDFDocument) => void, options?: Options) {
  const after = withBoxes(await printerPdf(options));
  spoil(after);
  return verifyPrinterPdf(await before(), await after.save());
}
const nothing = () => {};
const resources = (pdf: PDFDocument) => pdf.getPage(0).node.Resources() as PDFDict;
const intentOf = (pdf: PDFDocument) => pdf.catalog.lookup(name('OutputIntents'), PDFArray).lookup(0, PDFDict);
const fontOf = (pdf: PDFDocument) =>
  pdf.context
    .enumerateIndirectObjects()
    .find(([, object]) => object.toString().includes('/Imaginary'))?.[1] as PDFDict;

test('finds nothing in a good file', async () => {
  expect(await problemsOf(nothing)).toEqual([]);
});
test('counts what is painted, as often as it is', async () => {
  const pdf = await sheetPdf({
    content: '0 0 9 9 re B q 0 g 0 0 9 9 re f Q f (a) Tj /Fm0 Do /Fm0 Do BI ID \x01\x02 EI Q (é) Tj',
    form: 'BT /F1 9 Tf [(A\\051\\\\) 3 <41 4> (a\\\r\nb)] TJ ET /Fm1 Do',
  });
  expect(countObjects(pdf)).toEqual({ fills: 2, lines: 1, pictures: 3, glyphs: 16 });
});
test('a glyph of a composite font has two bytes', async () => {
  const pdf = await sheetPdf();
  fontOf(pdf).set(name('Subtype'), name('Type0'));
  expect(countObjects(pdf).glyphs).toBe(2);
});
test('refuses forms nested without end, or so many times that nobody could draw them', async () => {
  const pdf = await sheetPdf({ content: '/Fm1 Do' });
  const objects = resources(pdf).lookup(name('XObject')) as PDFDict;
  for (let i = 1; i <= 60; i++) {
    const next = i === 60 ? 'Fm0' : `Fm${i + 1}`;
    const stream = pdf.context.stream(`/${next} Do /${next} Do`, { Subtype: 'Form' });
    objects.set(name(`Fm${i}`), pdf.context.register(stream));
  }
  expect(() => countObjects(pdf)).toThrow('20 million');
  objects.set(name('Fm1'), objects.get(name('Fm50')) as never);
  expect(countObjects(pdf).glyphs).toBe(3 * 2 ** 11);
  objects.set(name('Fm60'), objects.get(name('Fm1')) as never);
  expect(() => countObjects(pdf)).toThrow('without end');
});

// Ghostscript leaves out what is wholly outside the sheet or its clip: real maps hold such lines.
test.each<[string, string, Partial<ReturnType<typeof countObjects>>]>([
  ['beyond the sheet', '700 0 9 9 re f 0 900 m 9 909 l S BT /F1 9 Tf 700 9 Td (abc) Tj ET', {}],
  ['beyond a clip', 'q 0 0 9 9 re W n 20 20 9 9 re B BT /F1 9 Tf 1 0 0 1 20 20 Tm (abc) Tj ET Q', {}],
  ['beyond an empty clip', '9 9 m W n 0 0 99 99 re f', {}],
  ['moved out', 'q 1 0 0 1 600 0 cm 1 0 0 1 200 0 cm 0 0 9 9 re f /Im0 Do /Fm0 Do Q', {}],
  ['once a clip is left', 'q 0 0 9 9 re W n Q 20 20 9 9 re f', { fills: 1 }],
  ['partly inside', 'q 0 0 9 9 re W n 8 8 9 9 re f -5 5 m 50 5 l S Q', { fills: 1, lines: 1 }],
  ['a thick line beside a clip', '0 0 9 9 re W n 6 w 11 0 m 11 9 l S', { lines: 1 }],
  ['a line without a path', 'S f', {}],
  ['a point', '9 9 m S 9 9 m f', {}],
  ['a picture without an area', 'q 9 0 0 0 9 9 cm /Im0 Do Q', {}],
  ['a text without an area', 'BT /F1 9 Tf 0 0 0 0 9 9 Tm (abc) Tj ET', {}],
  ['beyond one of two clips', '0 0 9 9 re W n 5 5 90 90 re W n 20 20 9 9 re f', {}],
  // Turned twice by 90 degrees: from 250 to 300 points.
  [
    'in a turned space',
    '260 260 9 9 re W n 0 1 -1 0 300 300 cm 0 1 -1 0 0 0 cm 0 0 50 50 re f',
    { fills: 1 },
  ],
  ['beyond a turned clip', '0 1 -1 0 300 300 cm 0 0 50 20 re W n 0 30 50 20 re f', {}],
  ['a line whose width is scaled', '0 0 9 9 re W n 10 0 0 10 0 0 cm 0.6 w 1.1 0 m 1.1 1 l S', { lines: 1 }],
  ['on the next line', "BT /F1 9 Tf 9 TL 0 5 Td (ab) Tj T* (cd) Tj 0 99 TD (e) Tj (f) ' ET", { glyphs: 4 }],
])('does not ask for what cannot be seen: %s', async (_label, content, seen) => {
  const pdf = await sheetPdf({ content });
  expect(countObjects(pdf)).toEqual({ fills: 0, lines: 0, pictures: 0, glyphs: 0, ...seen });
});
test('counts every glyph of the result, where Ghostscript may join texts', async () => {
  const pdf = await sheetPdf({ content: 'BT /F1 9 Tf 700 9 Td (abc) Tj ET' });
  expect(countObjects(pdf, true).glyphs).toBe(3);
  const [before, after] = await Promise.all(
    [
      sheetPdf({ content: 'BT /F1 9 Tf 9 9 Td (abc) Tj ET' }),
      printerPdf({ content: 'BT /F1 9 Tf 700 9 Td (abc) Tj ET' }),
    ].map(async (sheet) => withBoxes(await sheet).save()),
  );
  expect(await verifyPrinterPdf(before as Uint8Array, after as Uint8Array)).toEqual([]);
});
// Small once packed: refused before all of it is in memory, even if nothing draws it.
const blanks = (millions: number) => ' '.repeat(millions * 1_000_000);
const twice = (data: string) => deflateSync(deflateSync(data));
test.each<[string, (context: PDFContext) => PDFRawStream[], boolean]>([
  ['less than the limit', (context) => [context.flateStream(blanks(19), { Subtype: 'Form' })], true],
  ['one that is too long', (context) => [context.flateStream(blanks(21), { Subtype: 'Form' })], false],
  [
    'several, too long together',
    (context) => [1, 2, 3].map(() => context.flateStream(blanks(8), { Subtype: 'Form' })),
    false,
  ],
  ['one that is not packed', (context) => [context.stream(blanks(21), { Subtype: 'Form' })], false],
  [
    'its filter in a list',
    (context) => [context.stream(deflateSync('n'), { Subtype: 'Form', Filter: ['FlateDecode'] })],
    true,
  ],
  [
    'one packed twice',
    (context) => [context.stream(twice('n'), { Subtype: 'Form', Filter: ['FlateDecode', 'FlateDecode'] })],
    false,
  ],
  [
    'another filter',
    (context) => [context.stream('6E>', { Subtype: 'Form', Filter: 'ASCIIHexDecode' })],
    false,
  ],
  [
    'a predictor',
    (context) => [context.flateStream('n', { Subtype: 'Form', DecodeParms: { Predictor: 12 } })],
    false,
  ],
])('the drawings of a result: %s', async (_label, make, accepted) => {
  const problems = problemsOf((pdf) => {
    for (const stream of make(pdf.context)) pdf.context.register(stream);
  });
  if (accepted) await expect(problems).resolves.toEqual([]);
  else
    await expect(problems).rejects.toMatchObject({
      message: expect.stringMatching(/^Once converted/),
      statusCode: 422,
    });
});
test('a profile or metadata too long to read is refused too', async () => {
  const long = (pdf: PDFDocument) => pdf.context.register(pdf.context.flateStream(blanks(21)));
  const refusal = { message: expect.stringMatching(/^Once converted/), statusCode: 422 };
  await expect(
    problemsOf((pdf) => intentOf(pdf).set(name('DestOutputProfile'), long(pdf))),
  ).rejects.toMatchObject(refusal);
  await expect(problemsOf((pdf) => pdf.catalog.set(name('Metadata'), long(pdf)))).rejects.toMatchObject(
    refusal,
  );
});
test('nothing invisible stands for what was lost', async () => {
  const sheet = withBoxes(await sheetPdf({ content: '100 100 9 9 re f q 9 0 0 9 100 100 cm /Im0 Do Q' }));
  const problemsWith = async (content: string) =>
    verifyPrinterPdf(await sheet.save(), await withBoxes(await printerPdf({ content })).save());
  // Another picture beside the sheet, and a sheet cut to one point.
  expect(await problemsWith('100 100 9 9 re f q 9 0 0 9 900 100 cm /Im0 Do Q')).toEqual(['1 pictures lost']);
  expect(await problemsWith('0 0 1 1 re W n 100 100 9 9 re f q 9 0 0 9 100 100 cm /Im0 Do Q')).toEqual([
    '1 fills lost',
    '1 pictures lost',
  ]);
});
test('a form is placed by its matrix and cut by its box', async () => {
  const pdf = await sheetPdf({ content: '/Fm0 Do', form: '0 0 9 9 re f 50 50 9 9 re f' });
  const form = (resources(pdf).lookup(name('XObject')) as PDFDict).lookup(name('Fm0')) as PDFRawStream;
  expect(countObjects(pdf).fills).toBe(2);
  form.dict.set(name('BBox'), pdf.context.obj([0, 0, 20, 20]));
  expect(countObjects(pdf).fills).toBe(1);
  form.dict.set(name('Matrix'), pdf.context.obj([1, 0, 0, 1, 900, 0]));
  expect(countObjects(pdf).fills).toBe(0);
});
test('a gradient must become a picture, a hatching stay an area', async () => {
  const gradient = '/Pattern cs /P0 scn 0 0 9 9 re f /Sh0 sh 700 0 9 9 re f';
  const sheet = withBoxes(await sheetPdf({ content: `${gradient} /P1 scn 0 0 9 9 re f` }));
  const patterns = {
    P0: { PatternType: 2 },
    P1: sheet.context.register(sheet.context.stream('', { PatternType: 1 })),
  };
  resources(sheet).set(name('Pattern'), sheet.context.obj(patterns));
  expect(countObjects(sheet)).toEqual({ fills: 1, lines: 0, pictures: 2, glyphs: 0 });
  // What Ghostscript 10.08.1 gave for a gradient it could not pack: a frame without a picture.
  const after = withBoxes(await printerPdf({ content: 'q 0 0 9 9 re W n Q 0 0 9 9 re f' }));
  expect(await verifyPrinterPdf(await sheet.save(), await after.save())).toEqual(['2 pictures lost']);
});
test('a text or a line painted with a gradient is drawn in another way', async () => {
  const pdf = await sheetPdf({
    content:
      '/Pattern cs /P0 scn /Pattern CS /P0 SCN BT /F1 9 Tf (abc) Tj ET 0 0 m 9 9 l S 0 G 0 0 m 9 9 l S',
  });
  resources(pdf).set(name('Pattern'), pdf.context.obj({ P0: { PatternType: 2 } }));
  expect(countObjects(pdf)).toEqual({ fills: 0, lines: 1, pictures: 0, glyphs: 0 });
});

test.each<[string, Options, string]>([
  ['a lost text', { form: 'BT /F1 9 Tf (A) Tj ET' }, '4 glyphs lost'],
  ['a lost area', { content: '0 0 m 9 9 l S /Fm0 Do /Fm0 Do /Im0 Do' }, '1 fills lost'],
  ['a lost line', { content: '0 0 9 9 re f /Fm0 Do /Fm0 Do /Im0 Do' }, '1 lines lost'],
  ['a lost picture', { content: '0 0 9 9 re f 0 0 m 9 9 l S /Fm0 Do /Fm0 Do' }, '1 pictures lost'],
  ['a colour in RGB', { color: '1 0 0 rg' }, 'A colour is still RGB'],
  ['a line in RGB', { color: '1 0 0 RG' }, 'A colour is still RGB'],
  ['a colour in RGB inside a form', { form: '1 0 0 rg BT /F1 9 Tf (abc) Tj ET' }, 'A colour is still RGB'],
  ['a space in RGB', { color: '/DeviceRGB cs' }, 'A colour is still RGB'],
  ['a space for lines in RGB', { color: '/DeviceRGB CS' }, 'A colour is still RGB'],
  ['an inline picture in RGB', { color: 'BI /W 1 /H 1 /BPC 8 /CS /RGB ID abc EI' }, 'A colour is still RGB'],
])('reports %s', async (_label, options, problem) => {
  expect(await problemsOf(nothing, options)).toEqual([problem]);
});

const setSpace = (space: (pdf: PDFDocument) => unknown) => (pdf: PDFDocument) =>
  resources(pdf).set(name('ColorSpace'), pdf.context.obj({ CS0: space(pdf) } as never));
test.each<[string, (pdf: PDFDocument) => void, string | string[]]>([
  [
    'a file without the version',
    (pdf) => pdf.catalog.delete(name('Metadata')),
    'The version of PDF/X is missing',
  ],
  [
    'another version',
    (pdf) =>
      pdf.catalog.set(
        name('Metadata'),
        pdf.context.register(pdf.context.stream('<a pdfxid:GTS_PDFXVersion="PDF/X-3"/>')),
      ),
    'The version of PDF/X is missing',
  ],
  ['no output intent', (pdf) => pdf.catalog.delete(name('OutputIntents')), '0 output intents instead of one'],
  [
    'an intent without a name',
    (pdf) => intentOf(pdf).delete(name('OutputConditionIdentifier')),
    'The output intent has no name',
  ],
  [
    'an intent without a profile',
    (pdf) => intentOf(pdf).delete(name('DestOutputProfile')),
    'The output intent has no CMYK profile',
  ],
  [
    'a profile for screens',
    (pdf) =>
      intentOf(pdf).set(
        name('DestOutputProfile'),
        pdf.context.register(pdf.context.stream(`${'\0'.repeat(12)}mntrRGB XYZ `)),
      ),
    'The output intent has no CMYK profile',
  ],
  [
    'a font left out',
    (pdf) => fontOf(pdf).delete(name('FontDescriptor')),
    'The font /Imaginary is not embedded',
  ],
  ['a DeviceRGB space', setSpace(() => ['Indexed', 'DeviceRGB', 1, 'abc']), 'A colour space is still RGB'],
  [
    'a space with an RGB profile',
    setSpace((pdf) => ['ICCBased', pdf.context.register(pdf.context.stream('', { N: 3 }))]),
    'A colour space is still RGB',
  ],
  [
    'a spot colour',
    setSpace(() => ['Separation', 'Orange', 'DeviceCMYK', {}]),
    'A colour has an ink of its own',
  ],
  [
    'a spot colour under a palette',
    setSpace(() => ['Indexed', ['DeviceN', ['Ink0'], 'DeviceCMYK', {}], 1, 'abc']),
    'A colour has an ink of its own',
  ],
  ['the black ink alone', setSpace(() => ['Separation', 'Black', 'DeviceCMYK', {}]), []],
  [
    'an RGB group',
    (pdf) => pdf.getPage(0).node.set(name('Group'), pdf.context.obj({ S: 'Transparency', CS: 'DeviceRGB' })),
    'A colour space is still RGB',
  ],
  [
    'two output intents',
    (pdf) => (pdf.catalog.lookup(name('OutputIntents')) as PDFArray).push(intentOf(pdf)),
    '2 output intents instead of one',
  ],
  [
    'an intent for something else',
    (pdf) => intentOf(pdf).set(name('S'), name('GTS_PDFA1')),
    '0 output intents instead of one',
  ],
  ['a turned page', (pdf) => pdf.getPage(0).node.set(name('Rotate'), pdf.context.obj(90)), 'Rotate is set'],
  [
    'a page turned by its parent',
    (pdf) => pdf.getPage(0).node.Parent()?.set(name('Rotate'), pdf.context.obj(90)),
    'Rotate is set',
  ],
  ['another unit', (pdf) => pdf.getPage(0).node.set(name('UserUnit'), pdf.context.obj(2)), 'UserUnit is set'],
  ['a cut page', (pdf) => pdf.getPage(0).setCropBox(0, 0, 300, 300), 'CropBox is set'],
  ['a script by its text', (pdf) => pdf.catalog.set(name('AA'), pdf.context.obj({ JS: 'x' })), 'A script'],
  [
    'a script',
    (pdf) => pdf.catalog.set(name('OpenAction'), pdf.context.obj({ S: 'JavaScript' })),
    'A script',
  ],
  ['no TrimBox', (pdf) => pdf.getPage(0).node.delete(name('TrimBox')), 'TrimBox is missing'],
  ['no BleedBox', (pdf) => pdf.getPage(0).node.delete(name('BleedBox')), 'BleedBox is missing'],
  [
    'a TrimBox beyond the bleed on the left',
    (pdf) => pdf.getPage(0).setTrimBox(10, 30, 560, 787),
    ['TrimBox is outside the box around it', 'TrimBox moved'],
  ],
  [
    'a TrimBox beyond the bleed at the bottom',
    (pdf) => pdf.getPage(0).setTrimBox(30, 10, 540, 807),
    ['TrimBox is outside the box around it', 'TrimBox moved'],
  ],
  [
    'a TrimBox beyond the bleed on the right',
    (pdf) => pdf.getPage(0).setTrimBox(30, 30, 560, 787),
    ['TrimBox is outside the box around it', 'TrimBox moved'],
  ],
  [
    'a TrimBox beyond the bleed at the top',
    (pdf) => pdf.getPage(0).setTrimBox(30, 30, 540, 807),
    ['TrimBox is outside the box around it', 'TrimBox moved'],
  ],
  [
    'a TrimBox without a width',
    (pdf) => pdf.getPage(0).setTrimBox(30, 30, 0, 787),
    ['TrimBox is outside the box around it', 'TrimBox moved'],
  ],
  // As Ghostscript does with a page that has none.
  ['a BleedBox as large as the sheet', (pdf) => pdf.getPage(0).setBleedBox(0, 0, 600, 847), 'BleedBox moved'],
  ['a second page', (pdf) => void pdf.addPage(), '2 pages instead of one'],
  [
    'encryption',
    (pdf) => {
      pdf.context.trailerInfo.Encrypt = pdf.context.obj({});
    },
    'The file is encrypted',
  ],
])('reports %s', async (_label, spoil, problems) => {
  expect(await problemsOf(spoil)).toEqual([problems].flat());
});
test('a sheet moved with its boxes is the same sheet', async () => {
  const after = withBoxes(await printerPdf({ color: '1 0 0 1 0 10 cm 0 g' }));
  const page = after.getPage(0);
  page.setMediaBox(0, 10, 600, 847);
  page.setBleedBox(20, 30, 560, 807);
  page.setTrimBox(30, 40, 540, 787);
  expect(await verifyPrinterPdf(await before(), await after.save())).toEqual([]);
});
test.each(['FontFile', 'FontFile3'])('a font may be embedded as %s', async (key) => {
  const problems = await problemsOf((pdf) => {
    const descriptor = fontOf(pdf).lookup(name('FontDescriptor'), PDFDict);
    descriptor.set(name(key), descriptor.get(name('FontFile2')) as never);
    descriptor.delete(name('FontFile2'));
  });
  expect(problems).toEqual([]);
});
test('reports a colour in RGB inside a character', async () => {
  const problems = await problemsOf((pdf) => {
    const font = fontOf(pdf);
    font.set(name('Subtype'), name('Type3'));
    const glyph = pdf.context.register(pdf.context.stream('9 0 d0 1 0 0 rg 0 0 9 9 re f'));
    font.set(name('CharProcs'), pdf.context.obj({ a: glyph }));
  });
  expect(problems).toEqual(['A colour is still RGB']);
});
