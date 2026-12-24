import { expect, test } from 'vitest';
import { blackToK } from './black.ts';

const isRgb = (name: string) => name === 'DeviceRGB' || name === 'CS0';
test.each([
  ['0 0 0 rg 0 0 10 10 re f', '0 g 0 0 10 10 re f'],
  ['0 0 0 RG 1 w', '0 G 1 w'],
  ['0.0 0 .0 rg', '0 g'],
  ['.4 .4 .4 rg', '.4 .4 .4 rg'],
  ['(0 0 0 rg) Tj 0 0 0 rg', '(0 0 0 rg) Tj 0 g'],
  ['(a\\) (0 0 0 rg) b) Tj', '(a\\) (0 0 0 rg) b) Tj'],
  ['% 0 0 0 rg\n0 0 0 rg', '% 0 0 0 rg\n0 g'],
  ['/P <</MCID 3>> BDC\n0 0 0 rg\n', '/P <</MCID 3>> BDC\n0 g\n'],
  ['[0 0 0] 0 d 0 0 0 RG', '[0 0 0] 0 d 0 G'],
  // Our `g` leaves the colour space: it is selected again before the next colour.
  ['/CS0 cs 0 0 0 scn f 1 0 0 scn f', '/CS0 cs 0 g f /CS0 cs 1 0 0 scn f'],
  ['/CS0 cs q 0 0 0 scn f Q 1 0 0 scn f', '/CS0 cs q 0 g f Q 1 0 0 scn f'],
  [
    '/CS0 cs 0 0 0 scn q 1 0 0 scn f Q f 0 1 0 scn',
    '/CS0 cs 0 g q /CS0 cs 1 0 0 scn f Q f /CS0 cs 0 1 0 scn',
  ],
  // rg selects DeviceRGB: a later scn, here or in a form, counts on it.
  ['0 0 0 rg f 1 0 0 scn', '0 g f /DeviceRGB cs 1 0 0 scn'],
  ['/CS0 cs 0 0 0 scn /Fm0 Do f', '/CS0 cs 0 g q /CS0 cs 0 0 0 scn /Fm0 Do Q f'],
  ['1 0 0 rg /Fm0 Do', '1 0 0 rg /Fm0 Do'],
  ['((a (b (0 0 0 rg)))) Tj 0 0 0 rg', '((a (b (0 0 0 rg)))) Tj 0 g'],
  ['/Sep cs 0 0 0 scn', '/Sep cs 0 0 0 scn'],
  ['0 0 0 1 k', '0 0 0 1 k'],
])('%s', (source, expected) => {
  expect(blackToK(source, isRgb)).toBe(expected);
});
test('copies an inline image unchanged, whatever its bytes', () => {
  const bytes = String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i));
  const image = `BI /W 16 /H 16 /BPC 8 /CS /G ID ${bytes}(EI \xff 0 0 0 rg EI`;
  expect(blackToK(`0 0 0 rg q ${image} Q 0 0 0 RG 1 w`, isRgb)).toBe(`0 g q ${image} Q 0 G 1 w`);
  expect(blackToK(image, isRgb)).toBe(image);
  const text = `${image} (é) Tj`;
  expect(blackToK(`${text} 0 0 0 rg`, isRgb)).toBe(`${text} 0 g`);
  expect(() => blackToK('BI /W 1 ID x', isRgb)).toThrow('Inline image');
});

// Faults of the first version, one by one.
test.each([
  ['a byte 0 is a white space', '0\x000\x000 rg 1 w', '0 g 1 w'],
  ['a no-break space is not', '/CS0\xa0 cs 0 0 0 scn', '/CS0\xa0 cs 0 0 0 scn'],
  ['a stencil keeps the black ink', '0 0 0 rg /Im0 Do', '0 g /Im0 Do'],
])('%s', (_label, source, expected) => {
  expect(blackToK(source, isRgb, (name) => name === 'Im0')).toBe(expected);
});
test('an inline image in ASCII ends where its data does', () => {
  const image = 'BI /IM true /F [/A85 /Fl] ID abEI\n(0000000000000~> EI';
  expect(blackToK(`${image} Q 0 0 0 rg`, isRgb)).toBe(`${image} Q 0 g`);
});
// The most of any real file: 5 open states, 103 operands.
test('refuses more open states or operands than any drawing has', () => {
  const many = 10_000;
  expect(blackToK(`${'q '.repeat(many)}${'Q q '.repeat(many)}Q`, isRgb)).toContain('q');
  expect(() => blackToK('q '.repeat(many + 1), isRgb)).toThrow('too many');
  expect(blackToK(`[${'1 '.repeat(many - 2)}] TJ`, isRgb)).toContain('TJ');
  expect(() => blackToK('1 '.repeat(many + 1), isRgb)).toThrow('too many');
});
test('refuses a drawing that our own changes would make too long', () => {
  // The space is written again for each form.
  const source = `/${'S'.repeat(9000)} cs 0 0 0 scn ${'/F Do '.repeat(100_000)}`;
  expect(() => blackToK(source, () => true)).toThrow('20 million');
});
test('takes a time in proportion to a hostile content', () => {
  for (const part of [
    '(',
    '<',
    '<0 ',
    'EI ',
    'EI\x01',
    // Packed in ASCII, without the end of the data.
    'BI /A85 ID EI (x) ',
    'BI ID EI (é)',
    'q ',
    '[',
    '0 ',
    '/',
    '%',
    '/CS0 cs ',
  ])
    try {
      blackToK(`BI ID EI (é) ${part.repeat(600_000)}`, isRgb);
    } catch (error) {
      expect(error).toMatchObject({ statusCode: 422 });
    }
}, 10_000);
