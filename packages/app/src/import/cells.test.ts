import { withinLimits } from '@mapstudio/core';
import { expect, test } from 'vitest';
import {
  cleanText,
  dateOfSerial,
  formatOf,
  headerOf,
  numberOf,
  percentOf,
  sheetOf,
  typeColumns,
} from './cells.ts';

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
  ['percentages among plain numbers', ['Part', '12 %', '0,5'], ['Part', 12, 0.5], [0]],
  ['percentages alone', ['12 %', '0,5 %'], [12, 0.5], []],
  ['a code that starts with zero', ['Code', '01234', '75001'], ['Code', '01234', '75001'], []],
  ['a long identifier', ['Code', '1234567890123456', '12'], ['Code', '1234567890123456', '12'], []],
  ['a header that looks like a code', ['01', '5', '6'], ['01', 5, 6], []],
  ['a header that is a percentage', ['50 %', '5', '6'], [50, 5, 6], [0]],
  ['a percentage in the first row, without a header', ['12 %', '0,5', '0,7'], [12, 0.5, 0.7], [0]],
  ['a year above percentages', ['2024', '12 %', '5 %'], [2024, 12, 5], []],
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
  [14, undefined, 'date'],
  [22, undefined, 'date'],
  [0, undefined, null],
  [4, undefined, null],
  [9, undefined, 'percent'],
  [10, undefined, 'percent'],
  // Hours alone are not a date.
  [20, undefined, 'duration'],
  [46, undefined, 'duration'],
  [164, 'dd\\/mm\\/yyyy', 'date'],
  [165, '[$-40C]d mmmm yyyy;@', 'date'],
  [166, 'mmmm', 'date'],
  [167, '[h]:mm', 'duration'],
  [168, 'hh:mm:ss', 'duration'],
  [169, '#,##0.00\\ "jours d\'essai"', null],
  [170, '[Red]0.0;[Blue]-0.0', null],
  [171, '_-* #,##0_d', null],
  [172, 'General', null],
  [173, 'Standard', null],
  [174, '"'.repeat(100_000), null],
  [175, '['.repeat(100_000), null],
  // Escaped characters are texts.
  [176, '0\\d', null],
  [177, '0.0\\ \\h', null],
  [178, '0\\%', null],
  [179, '0.0 %', 'percent'],
  [180, '0"%"', null],
  // As many digits as zeros.
  [181, '00000', 5],
  [182, '0', null],
  // Zeros first, with more around them.
  [183, '00000;-00000', 5],
  [184, '[$-40C]00000', 5],
  [185, '00\\-000', 5],
  // Zeros first or a unit that changes with the value: not applied, and told.
  [186, '0#" "##" "##" "##" "##', 'unsure'],
  [187, '00 00', 'unsure'],
  [188, '0000.0', 'unsure'],
  [189, '[<1]0%;0', 'unsure'],
  [190, '[>=1]0;0.0%', 'unsure'],
  [191, '[<=99999]00000;00000\\-0000', 'unsure'],
  [192, '[<1]0"%";0', null],
  [193, '[Red]0%', 'percent'],
  [194, '0.00E+00', null],
])('the format %d %.30j is %s', (id, code, expected) => {
  expect(formatOf(id, code)).toBe(expected);
});
test.each([
  [0.12, 12],
  [0.07, 7],
  [0.285, 28.5],
  [1.1, 110],
])('%d is %d %%', (value, percent) => expect(percentOf(value)).toBe(percent));

test('texts can be stored, and what cannot be read stays visible', () => {
  expect(cleanText('a\u0000b\ud800\uffffc\td\n')).toBe('a\ufffdb\ufffd\ufffdc\td\n');
  expect(cleanText('Été 🚲')).toBe('Été 🚲');
});

test('a sheet keeps 500 rows under their names and 20 columns, and tells the rest', () => {
  const rows = Array.from({ length: 502 }, (_, row) =>
    Array.from({ length: 21 }, (_, column) => row + column),
  );
  const sheet = sheetOf('Feuille', rows, { rows: 502, columns: 21 });
  expect([sheet.rows.length, sheet.rows[0]?.length, sheet.cut]).toEqual([501, 20, { rows: 1, columns: 1 }]);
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
    hidden: { sheet: false, rows: 0, columns: 0 },
    lost: [],
    refused: null,
  });
  expect(withinLimits(sheet)).toBe(true);
});
test('more rows than a call can have arguments', () => {
  const rows = Array.from({ length: 300_000 }, () => ['a']);
  expect(headerOf(rows).header).toEqual(['a']);
  expect(typeColumns(rows).ambiguous).toEqual([]);
});
test('a sheet with too much text is refused', () => {
  const rows = Array.from({ length: 101 }, () => ['x'.repeat(20_000)]);
  expect(() => sheetOf('a', rows)).toThrow(expect.objectContaining({ code: 'too-large', detail: 'sheet' }));
});
test('a cell longer than those of a spreadsheet is refused', () => {
  expect(sheetOf('a', [['x'.repeat(32_767)]]).rows).toHaveLength(1);
  expect(() => sheetOf('a', [['x'.repeat(32_768)]])).toThrow(
    expect.objectContaining({ code: 'too-large', detail: 'cell' }),
  );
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
