import { deflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { fontsOf } from './print-fonts.ts';

const file = (...parts: string[]) => new TextEncoder().encode(['%PDF-1.7', ...parts].join('\n'));

test('the fonts that are inside, once each and by their name', async () => {
  const inside = (name: string, key = 'FontFile2') =>
    `<< /Type /FontDescriptor /FontName /${name} /Panose <00 0a> /${key} 9 0 R >>`;
  const outside = '<< /Type /FontDescriptor /FontName /Outside /Flags 4 >>';
  expect(
    await fontsOf(
      file(inside('ABCDEF+Some#20Font'), inside('GHIJKL+Some#20Font'), outside, inside('Other', 'FontFile3')),
    ),
  ).toEqual(['Some Font', 'Other']);
});
test('no font at all', async () => {
  expect(await fontsOf(file('<< /Type /Page >>'))).toEqual([]);
});
// As every print service that was tried writes it.
test('a font among packed objects', async () => {
  const objects = '4 0 << /Type /FontDescriptor /FontName /ABCDEF+ArialMT /FontFile2 9 0 R >>';
  const packed = deflateSync(objects).toString('latin1');
  const pdf = `%PDF-1.7\n1 0 obj << /Type /ObjStm /N 1 >> stream\r\n${packed}\r\nendstream`;
  expect(await fontsOf(Buffer.from(pdf, 'latin1'))).toEqual(['ArialMT']);
});
test('nothing is said of another file', async () => {
  expect(await fontsOf(new TextEncoder().encode('<svg/>'))).toBeNull();
});
