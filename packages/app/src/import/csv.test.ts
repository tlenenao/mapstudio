import { readFileSync } from 'node:fs';
import { withinLimits } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { parseCsv, readCsv } from './csv.ts';

const read = (text: string | Uint8Array) =>
  readCsv(typeof text === 'string' ? new TextEncoder().encode(text) : text, 'essai');
const sheet = (text: string | Uint8Array) => {
  const [first] = read(text).sheets;
  if (!first) throw new Error('no sheet');
  return first;
};
const failure = (code: string) => expect.objectContaining({ name: 'ImportError', code });

test.each([
  [
    'a;b\n"1;2";"dit ""non"""',
    [
      ['a', 'b'],
      ['1;2', 'dit "non"'],
    ],
  ],
  [
    'a,b\r\n1,2\r\n',
    [
      ['a', 'b'],
      ['1', '2'],
    ],
  ],
  [
    'a\tb\r1\t2',
    [
      ['a', 'b'],
      ['1', '2'],
    ],
  ],
  [
    'a|b\n1|2',
    [
      ['a', 'b'],
      ['1', '2'],
    ],
  ],
  [
    'a;b\n"deux\nlignes";"et\r\ndemie"',
    [
      ['a', 'b'],
      ['deux\nlignes', 'et\r\ndemie'],
    ],
  ],
  // The decimal comma is not a separator.
  [
    'Nom;Prix\nA;1,5\nB;2,5',
    [
      ['Nom', 'Prix'],
      ['A', '1,5'],
      ['B', '2,5'],
    ],
  ],
  [
    '1,5;2,5\n3,5;4,5',
    [
      ['1,5', '2,5'],
      ['3,5', '4,5'],
    ],
  ],
  ['Prix\n1,5\n2,5', [['Prix'], ['1,5'], ['2,5']]],
  // A title above the table.
  ['Relevé, 2024\nNom;Prix\nA;1\nB;2', [['Relevé, 2024'], ['Nom', 'Prix'], ['A', '1'], ['B', '2']]],
  [
    'a;;c\n\n;;\n1;2;3',
    [
      ['a', null, 'c'],
      ['1', '2', '3'],
    ],
  ],
  [
    '5" de large;b\n1;2',
    [
      ['5" de large', 'b'],
      ['1', '2'],
    ],
  ],
  [
    '"a" b;c\n1;2',
    [
      ['a b', 'c'],
      ['1', '2'],
    ],
  ],
  [
    '=1+1;@SUM\n<img onerror>;<script>',
    [
      ['=1+1', '@SUM'],
      ['<img onerror>', '<script>'],
    ],
  ],
  ['', []],
])('%j', (text, rows) => expect(parseCsv(text)).toEqual(rows));
test('a quotation mark that never closes is told', () => {
  expect(() => parseCsv('a;b\n"1;2\n3;4')).toThrow(failure('damaged'));
});

test.each(['utf-8', 'utf-8-bom', 'utf-16', 'windows-1252'])('reads %s', (name) => {
  const bytes = readFileSync(new URL(`../../tests/files/${name}.csv`, import.meta.url));
  const found = read(bytes);
  expect(found).toEqual({
    sheets: [
      {
        name: 'essai',
        rows: [
          ['Atelier', 'Réparations', 'Part'],
          ['Été', 1234.5, 12],
          ['Vélo; roue', 12, 8.5],
        ],
        cut: null,
        ambiguous: [],
        unreadable: 0,
      },
    ],
    leftOut: 0,
    guessedEncoding: name === 'windows-1252',
  });
});
test('reads UTF-16 with the other order of bytes', () => {
  expect(sheet(Buffer.from('\uFEFFÉté;1', 'utf16le').swap16()).rows).toEqual([['Été', 1]]);
});

test('501 rows and 21 columns', () => {
  const line = Array.from({ length: 21 }, (_, i) => i + 1).join(';');
  const { rows, cut } = sheet(`${line}\n`.repeat(501));
  expect([rows.length, rows[0]?.length, cut]).toEqual([500, 20, { rows: 1, columns: 1 }]);
  expect(withinLimits(rows)).toBe(true);
});
test('empty rows and columns are not counted as cut', () => {
  expect(sheet(`a;b${';'.repeat(30)}\n1;2${';'.repeat(30)}${'\n;;'.repeat(600)}`)).toMatchObject({
    rows: [
      ['a', 'b'],
      [1, 2],
    ],
    cut: null,
  });
});
test('an ambiguous column is told', () => {
  expect(sheet('Nom;Prix\nA;1.234\nB;5')).toMatchObject({
    rows: [
      ['Nom', 'Prix'],
      ['A', 1234],
      ['B', 5],
    ],
    ambiguous: [1],
  });
  // Two columns of whole numbers, or one of decimal numbers.
  expect(sheet('1,5\n2,5')).toMatchObject({ rows: [[1.5], [2.5]], ambiguous: [0] });
});
test.each([
  ['empty', ''],
  ['empty', '\uFEFF'],
  ['empty', '\r\n;;\n '],
  ['not-a-table', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')],
  ['not-a-table', '%PDF-1.7\n1;2'],
  ['not-a-table', '\n<!DOCTYPE html><table>'],
  ['not-a-table', '<html><table>'],
  ['not-a-table', Buffer.from('a;b\n1;2', 'utf16le')],
  ['too-large', `a;${'x'.repeat(40_000)}`],
])('refuses as %s: %.40j', (code, content) => {
  expect(() => read(content)).toThrow(failure(code));
});
// Each of these is 5 MB, the largest file accepted. The limit is wide, for a busy machine: a quadratic reading takes minutes.
test.each([
  ['separators', ';'],
  ['ends of lines', '\n'],
  ['quotation marks', '"'],
  ['open quotation marks', '"a\n'],
  ['short rows', 'a;1\n'],
  ['spaces', ' '],
])('stays fast with 5 MB of %s', (_, unit) => {
  const bytes = new TextEncoder().encode(unit.repeat(5_000_000 / unit.length));
  const start = performance.now();
  try {
    expect(sheet(bytes).rows.length).toBeLessThanOrEqual(500);
  } catch (error) {
    expect(error).toMatchObject({ name: 'ImportError' });
  }
  expect(performance.now() - start).toBeLessThan(8000);
});
