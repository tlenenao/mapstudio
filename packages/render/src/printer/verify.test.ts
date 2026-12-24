import { PDFArray, PDFDict, type PDFDocument, PDFName } from 'pdf-lib';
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
    content:
      '0 0 9 9 re B /Pattern cs /P0 scn f q 0 g f Q f (a) Tj /Fm0 Do /Fm0 Do BI ID \x01\x02 EI Q (é) Tj',
    form: 'BT /F1 9 Tf [(A\\051\\\\) 3 <41 4> (a\\\r\nb)] TJ ET /Fm1 Do',
  });
  expect(countObjects(pdf)).toEqual({ fills: 2, lines: 1, pictures: 3, glyphs: 16 });
});
test('a glyph of a composite font has two bytes', async () => {
  const pdf = await sheetPdf();
  fontOf(pdf).set(name('Subtype'), name('Type0'));
  expect(countObjects(pdf).glyphs).toBe(2);
});
test('counts forms nested many times over in no time, and refuses those without end', async () => {
  const pdf = await sheetPdf({ content: '/Fm1 Do' });
  const objects = resources(pdf).lookup(name('XObject')) as PDFDict;
  for (let i = 1; i <= 60; i++) {
    const next = i === 60 ? 'Fm0' : `Fm${i + 1}`;
    const stream = pdf.context.stream(`/${next} Do /${next} Do`, { Subtype: 'Form' });
    objects.set(name(`Fm${i}`), pdf.context.register(stream));
  }
  expect(countObjects(pdf).glyphs).toBe(3 * 2 ** 60);
  objects.set(name('Fm60'), objects.get(name('Fm1')) as never);
  expect(() => countObjects(pdf)).toThrow('without end');
});

test.each<[string, Options, string]>([
  ['a lost text', { form: 'BT /F1 9 Tf (A) Tj ET' }, '4 glyphs lost'],
  ['a lost area', { content: '0 0 m 9 9 l S /Fm0 Do /Fm0 Do /Im0 Do' }, '1 fills lost'],
  ['a lost line', { content: 'f /Fm0 Do /Fm0 Do /Im0 Do' }, '1 lines lost'],
  ['a lost picture', { content: 'f S /Fm0 Do /Fm0 Do' }, '1 pictures lost'],
  ['a colour in RGB', { color: '1 0 0 rg' }, 'A colour is still RGB'],
  ['a line in RGB', { color: '1 0 0 RG' }, 'A colour is still RGB'],
  ['a colour in RGB inside a form', { form: '1 0 0 rg BT /F1 9 Tf (abc) Tj ET' }, 'A colour is still RGB'],
  ['a space in RGB', { color: '/DeviceRGB cs' }, 'A colour is still RGB'],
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
    'an RGB group',
    (pdf) => pdf.getPage(0).node.set(name('Group'), pdf.context.obj({ S: 'Transparency', CS: 'DeviceRGB' })),
    'A colour space is still RGB',
  ],
  [
    'a script',
    (pdf) => pdf.catalog.set(name('OpenAction'), pdf.context.obj({ S: 'JavaScript' })),
    'A script',
  ],
  ['no TrimBox', (pdf) => pdf.getPage(0).node.delete(name('TrimBox')), 'TrimBox is missing'],
  ['no BleedBox', (pdf) => pdf.getPage(0).node.delete(name('BleedBox')), 'BleedBox is missing'],
  [
    'a TrimBox beyond the bleed',
    (pdf) => pdf.getPage(0).setTrimBox(10, 30, 560, 787),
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
  const after = withBoxes(await printerPdf());
  const page = after.getPage(0);
  page.setMediaBox(0, 10, 600, 847);
  page.setBleedBox(20, 30, 560, 807);
  page.setTrimBox(30, 40, 540, 787);
  expect(await verifyPrinterPdf(await before(), await after.save())).toEqual([]);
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
