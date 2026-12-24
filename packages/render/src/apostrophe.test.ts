import { decodePDFRawStream, PDFDocument, type PDFRawStream } from 'pdf-lib';
import { expect, test } from 'vitest';
import { fixApostrophes } from './apostrophe.ts';

const cmap = (...lines: string[]) => ['/CMapName /Adobe-Identity-UCS def', ...lines, 'endcmap'].join('\n');
async function pdfWith(...tables: string[]) {
  const pdf = await PDFDocument.create();
  const refs = tables.map((table) => {
    const ToUnicode = pdf.context.register(pdf.context.flateStream(table));
    pdf.context.register(pdf.context.obj({ Type: 'Font', Subtype: 'Type0', ToUnicode }));
    return ToUnicode;
  });
  const read = () =>
    refs.map((ref) =>
      Buffer.from(decodePDFRawStream(pdf.context.lookup(ref) as PDFRawStream).decode()).toString('latin1'),
    );
  return { pdf, refs, read };
}

test('the apostrophe is read as it was written', async () => {
  const table = cmap('3 beginbfchar', '<0003> <0020>', '<012A> <02BC>', '<012B> <2019>', 'endbfchar');
  const { pdf, read } = await pdfWith(table);
  fixApostrophes(pdf);
  expect(read()).toEqual([table.replace('<02BC>', '<2019>')]);
});
test('only that character changes, in the tables that hold it', async () => {
  const other = cmap('1 beginbfchar', '<02BC> <0041>', '<0004> <02BC0301>', 'endbfchar');
  const { pdf, refs, read } = await pdfWith(other, cmap('<012A> <02bc>'));
  const untouched = pdf.context.lookup(refs[0] as (typeof refs)[0]);
  fixApostrophes(pdf);
  expect(read()).toEqual([other, cmap('<012A> <2019>')]);
  expect(pdf.context.lookup(refs[0] as (typeof refs)[0])).toBe(untouched);
});
test('a font without a table is left alone', async () => {
  const { pdf } = await pdfWith();
  pdf.context.register(pdf.context.obj({ Type: 'Font', Subtype: 'Type3' }));
  expect(() => fixApostrophes(pdf)).not.toThrow();
});
