import { expect, test } from 'vitest';
import { fontsOf } from './print-fonts.ts';

const file = (...parts: string[]) => new TextEncoder().encode(['%PDF-1.7', ...parts].join('\n'));

test('the fonts that are inside, once each and by their name', () => {
  const inside = (name: string, key = 'FontFile2') =>
    `<< /Type /FontDescriptor /FontName /${name} /Panose <00 0a> /${key} 9 0 R >>`;
  const outside = '<< /Type /FontDescriptor /FontName /Outside /Flags 4 >>';
  expect(
    fontsOf(
      file(inside('ABCDEF+Some#20Font'), inside('GHIJKL+Some#20Font'), outside, inside('Other', 'FontFile3')),
    ),
  ).toEqual(['Some Font', 'Other']);
});
test('no font at all', () => {
  expect(fontsOf(file('<< /Type /Page >>'))).toEqual([]);
});
test('nothing is said when the objects are packed, or of another file', () => {
  expect(fontsOf(file('<< /Type /ObjStm /N 3 >>'))).toBeNull();
  expect(fontsOf(new TextEncoder().encode('<svg/>'))).toBeNull();
});
