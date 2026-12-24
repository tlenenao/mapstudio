import { withinLimits } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { cleanText, dateOfSerial, headerOf, isDateFormat, numberOf, sheetOf, typeColumns } from './cells.ts';

test.each([
  ...([
    ['1 234,5', 1234.5],
    ['1\u202f234', 1234],
    ['-3,2', -3.2],
    ['12 %', 12],
    ['1.5', 1.5],
  ] as const),
  ...([
    ['01234', null],
    ['', null],
    ['12 rue', null],
    ['1e999', null],
    ['--3', null],
  ] as const),
  ...([
    ['1\u00a0234\u00a0567', 1234567],
    ["1'234.5", 1234.5],
    ['1’234', 1234],
    ['\u22123,2', -3.2],
  ] as const),
  // The French reading, when nothing else decides.
  ...([
    ['1,234', 1.234],
    ['1.234', 1234],
    ['1.234.567', 1234567],
    ['1,234.5', 1234.5],
  ] as const),
  ...([
    ['0,456', 0.456],
    ['0.456', 0.456],
    ['0', 0],
    ['-0', 0],
    [' 7 ', 7],
    ['8,5\u00a0%', 8.5],
  ] as const),
  ...([
    ['1 23', null],
    ['1 234 56', null],
    ['1 234.567,8', null],
    ['1,2,3', null],
    [',5', null],
  ] as const),
  // An identifier: a number would change its last digits.
  ...([
    ['12345678901234567', null],
    ['1 234 567 890 123 456 789', null],
    ['0x10', null],
    ['Infinity', null],
  ] as const),
  ...([
    ['12 % %', null],
    ['+33612345678', null],
    ['=1+1', null],
    [`0,${'0'.repeat(40)}1`, null],
  ] as const),
])('%j reads as %j', (text, value) => expect(numberOf(text)).toBe(value));

test('a hostile text is refused at once', () => {
  const start = performance.now();
  for (const text of ['1 234'.repeat(200_000), '1'.repeat(1_000_000), `1${' 234'.repeat(250_000)}x`])
    expect(numberOf(text)).toBe(null);
  expect(performance.now() - start).toBeLessThan(1000);
});

const typed = (...column: (string | null)[]) => {
  const { rows, ambiguous } = typeColumns(column.map((cell) => [cell]));
  return { cells: rows.map(([cell]) => cell), ambiguous };
};
test.each([
  ['a comma elsewhere', ['Prix', '1.234', '2,5'], ['Prix', 1234, 2.5], []],
  ['a point elsewhere', ['Prix', '1.234', '2.5'], ['Prix', 1.234, 2.5], []],
  ['a point elsewhere, and a comma', ['1,234', '2.5'], [1234, 2.5], []],
  ['nothing', ['Prix', '1.234', '5'], ['Prix', 1234, 5], [0]],
  ['nothing, with commas', ['1,234', null], [1.234, null], [0]],
  ['two contrary signs', ['1.5', '2,5', '1.234'], [1.5, 2.5, 1234], [0]],
  ['numbers without a mark', ['1 234', '12'], [1234, 12], []],
  ['percentages among plain numbers', ['12 %', '0,5'], [12, 0.5], [0]],
  ['percentages alone', ['12 %', '0,5 %'], [12, 0.5], []],
  ['a code that starts with zero', ['Code', '01234', '75001'], ['Code', '01234', '75001'], []],
  ['a long identifier', ['1234567890123456', '12'], ['1234567890123456', '12'], []],
  ['a text among numbers', ['12', 'n. c.', '1,5'], [12, 'n. c.', 1.5], []],
] as const)('a column is read as a whole: %s', (_, column, cells, ambiguous) => {
  expect(typed(...column)).toEqual({ cells, ambiguous });
});

test.each([
  [59, false, '1900-02-28'],
  [61, false, '1900-03-01'],
  [1, false, '1900-01-01'],
  [45292, false, '2024-01-01'],
  [45292.99, false, '2024-01-01'],
  [2958465, false, '9999-12-31'],
  [0, true, '1904-01-01'],
  [43830, true, '2024-01-01'],
  // The 29th of February 1900 does not exist, and the day 0 is not a date.
  [60, false, null],
  [0.5, false, null],
  [-1, false, null],
  [2958466, false, null],
  [2957004, true, null],
  [Number.NaN, false, null],
])('the day %d, from 1904: %s, is %s', (serial, from1904, date) => {
  expect(dateOfSerial(serial, from1904)).toBe(date);
});

test.each([
  [14, undefined, true],
  [22, undefined, true],
  [0, undefined, false],
  [10, undefined, false],
  // Hours alone are not a date.
  [20, undefined, false],
  [164, 'dd\\/mm\\/yyyy', true],
  [165, '[$-40C]d mmmm yyyy;@', true],
  [166, 'mmmm', true],
  [167, '[h]:mm', false],
  [168, 'hh:mm:ss', false],
  [169, '#,##0.00\\ "jours d\'essai"', false],
  [170, '[Red]0.0;[Blue]-0.0', false],
  [171, '_-* #,##0_d', false],
  [172, 'General', false],
  [173, 'Standard', false],
  [174, '"'.repeat(100_000), false],
  [175, '['.repeat(100_000), false],
])('the format %d %.30j is a date: %s', (id, code, expected) => {
  expect(isDateFormat(id, code)).toBe(expected);
});

test('texts can be stored, and what cannot be read stays visible', () => {
  expect(cleanText('a\u0000b\ud800\uffffc\td\n')).toBe('a\ufffdb\ufffd\ufffdc\td\n');
  expect(cleanText('Été 🚲')).toBe('Été 🚲');
});

test('a sheet keeps 500 rows and 20 columns, and tells the rest', () => {
  const rows = Array.from({ length: 501 }, (_, row) =>
    Array.from({ length: 21 }, (_, column) => row + column),
  );
  const sheet = sheetOf('Feuille', rows, { rows: 501, columns: 21 });
  expect([sheet.rows.length, sheet.rows[0]?.length, sheet.cut]).toEqual([500, 20, { rows: 1, columns: 1 }]);
  expect(withinLimits(sheet)).toBe(true);
});
test('a sheet is a rectangle of cells that can be stored', () => {
  const sheet = sheetOf('a\u0000', [['x\u0001', 1e31], [], [null, 1e-31, -0, null], ['', ' ', 'y', null]]);
  expect(sheet).toEqual({
    name: 'a\ufffd',
    rows: [
      ['x\ufffd', null, null],
      [null, null, 0],
      [null, null, 'y'],
    ],
    cut: null,
    ambiguous: [],
    unreadable: 3,
  });
  expect(withinLimits(sheet)).toBe(true);
});
test('a cell longer than those of a spreadsheet is refused', () => {
  expect(sheetOf('a', [['x'.repeat(32_767)]]).rows).toHaveLength(1);
  expect(() => sheetOf('a', [['x'.repeat(32_768)]])).toThrow(expect.objectContaining({ code: 'too-large' }));
});

test.each([
  [
    'texts over numbers',
    [
      ['Atelier', 'Total'],
      ['A', 1],
    ],
    ['Atelier', 'Total'],
    1,
    false,
  ],
  [
    'years',
    [
      ['Atelier', 2022, 2023],
      ['A', 1, 2],
    ],
    ['Atelier', '2022', '2023'],
    1,
    true,
  ],
  [
    'only texts',
    [
      ['Atelier', 'Ville'],
      ['A', 'B'],
    ],
    ['Atelier', 'Ville'],
    1,
    true,
  ],
  [
    'a name missing',
    [
      [null, 'Total'],
      ['A', 1],
    ],
    ['', 'Total'],
    1,
    true,
  ],
  ['a short first row', [['Atelier'], ['A', 1]], ['Atelier', ''], 1, true],
  [
    'no header',
    [
      ['A', 12],
      ['B', 13],
    ],
    ['', ''],
    2,
    true,
  ],
  ['nothing', [], [], 0, true],
] as const)('header: %s', (_, rows, header, count, guessed) => {
  const found = headerOf(rows.map((row) => [...row]));
  expect([found.header, found.body.length, found.guessed]).toEqual([header, count, guessed]);
});
