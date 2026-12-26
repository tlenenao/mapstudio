import { readFileSync } from 'node:fs';
import { withinLimits } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { parseCsv, readCsv, readPasted } from './csv.ts';

const read = (text: string | Uint8Array) =>
  readCsv(typeof text === 'string' ? new TextEncoder().encode(text) : text, 'essai');
const sheet = (text: string | Uint8Array) => {
  const [first] = read(text).sheets;
  if (!first) throw new Error('no sheet');
  return first;
};
const failure = (code: string, detail: string | null = null) =>
  expect.objectContaining({ name: 'ImportError', code, detail });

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
  // The separator that Excel reads on the first line.
  [
    'sep=,\na;b,1\nc;d,2',
    [
      ['a;b', '1'],
      ['c;d', '2'],
    ],
  ],
  ['"sep=|"\r\na;b|1', [['a;b', '1']]],
  // Semicolons inside quoted texts cut nothing.
  [
    'Nom,Notes\nA,"x;y"\nB,"z;w"\nC,"t;u"',
    [
      ['Nom', 'Notes'],
      ['A', 'x;y'],
      ['B', 'z;w'],
      ['C', 't;u'],
    ],
  ],
  // Another separator inside the texts of a table cut by commas.
  [
    'Nom,Tailles,Prix\nA,38|40,12\nB,36|42,30\nC,40|44,25',
    [
      ['Nom', 'Tailles', 'Prix'],
      ['A', '38|40', '12'],
      ['B', '36|42', '30'],
      ['C', '40|44', '25'],
    ],
  ],
  [
    'Nom,Note,Prix\nA,bon; cher,12\nB,vu; ok,3\nC,neuf; ok,4',
    [
      ['Nom', 'Note', 'Prix'],
      ['A', 'bon; cher', '12'],
      ['B', 'vu; ok', '3'],
      ['C', 'neuf; ok', '4'],
    ],
  ],
  // Commas in every row, and still a table cut by semicolons.
  [
    'Site, bât.;Prix\nNord, A;12,5\nSud, B;8,5',
    [
      ['Site, bât.', 'Prix'],
      ['Nord, A', '12,5'],
      ['Sud, B', '8,5'],
    ],
  ],
  // A quotation mark inside a quoted text: an inch.
  [
    'Ref;Nom;Prix\nA;"12"" tube";1,5\nB;"14"" tube";2,5\nC;"16"" tube";3,5',
    [
      ['Ref', 'Nom', 'Prix'],
      ['A', '12" tube', '1,5'],
      ['B', '14" tube', '2,5'],
      ['C', '16" tube', '3,5'],
    ],
  ],
  [
    'A,"12"" tube",3\nB,"14"" tube",4',
    [
      ['A', '12" tube', '3'],
      ['B', '14" tube', '4'],
    ],
  ],
])('%j', (text, rows) => expect(parseCsv(text)).toEqual(rows));
test('a quotation mark that never closes is told', () => {
  expect(() => parseCsv('a;b\n"1;2\n3;4')).toThrow(failure('damaged', 'quote'));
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
        texts: expect.any(Array),
        cut: null,
        ambiguous: [],
        unreadable: 0,
        hidden: { sheet: false, rows: 0, columns: 0 },
        lost: [],
        refused: null,
      },
    ],
    leftOut: 0,
    guessedEncoding: name === 'windows-1252',
  });
});
test('reads UTF-16 with the other order of bytes', () => {
  expect(sheet(Buffer.from('\uFEFFÉté;1', 'utf16le').swap16()).rows).toEqual([['Été', 1]]);
});

test('502 rows and 21 columns: the names of the columns may be above 500 rows', () => {
  const line = Array.from({ length: 21 }, (_, i) => i + 1).join(';');
  const { rows, cut } = sheet(`${line}\n`.repeat(502));
  expect([rows.length, rows[0]?.length, cut]).toEqual([501, 20, { rows: 1, columns: 1 }]);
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
  [
    'a title and a date above',
    'Relevé des ateliers, année 2024\nÉdité le 3 mars, 10:00\nAtelier;Part\nNord;12,5\nSud;8,5\nEst;3,5',
    ['Nord', 12.5],
  ],
  [
    'a last column left out',
    'Atelier;Part;Note\nNord;12,5\nSud;8,5;ok\nEst;3,5\nOuest;4,5;ok',
    ['Nord', 12.5, null],
  ],
  [
    'two notes below',
    'Atelier;Part\nNord;12,5\nSud;8,5\nSource : relevé, 2024\nMis à jour en mars, provisoire',
    ['Nord', 12.5],
  ],
  ['tabulations', 'Titre, un\nTitre, deux\nNord\t12,5\nSud\t8,5', ['Nord', 12.5]],
])('a decimal comma never cuts a number in two: %s', (_, text, row) => {
  expect(sheet(text).rows).toContainEqual(row);
});
test('commas that may be decimal under a title are told', () => {
  expect(sheet('Prix, en euros\n1,5\n2,5').ambiguous).toEqual([0, 1]);
  expect(sheet('Nom,Prix\nA,1\nB,2').ambiguous).toEqual([]);
});

test('pasted cells: tabulations only, blank rows kept', () => {
  expect(readPasted('Nom, prénom\tPart\r\n\r\nA;1\t12,5 %\r\n')).toMatchObject({
    rows: [
      ['Nom, prénom', 'Part'],
      [null, null],
      ['A;1', 12.5],
    ],
    cut: null,
    ambiguous: [],
  });
  expect(readPasted('1,5\n2,5').rows).toEqual([[1.5], [2.5]]);
  expect(readPasted('"deux\nlignes"\t1').rows).toEqual([['deux\nlignes', 1]]);
});
test('pasted cells: the blank rows at the end are not counted', () => {
  expect(readPasted(`a\t1\n${'\n'.repeat(700)}`)).toMatchObject({ rows: [['a', 1]], cut: null });
  expect(readPasted(`${'1\n'.repeat(502)}${'\n'.repeat(700)}`).cut).toEqual({ rows: 1, columns: 0 });
  expect(readPasted(`a\n${'\n'.repeat(700)}b\n\n`).cut).toEqual({ rows: 201, columns: 0 });
});
test('pasted cells: the same limits', () => {
  const { rows, cut } = readPasted(`${'1\t'.repeat(20)}1\n`.repeat(502));
  expect([rows.length, rows[0]?.length, cut]).toEqual([501, 20, { rows: 1, columns: 1 }]);
  expect(() => readPasted('\t\n\n')).toThrow(failure('empty'));
  const start = performance.now();
  expect(() => readPasted('a\t'.repeat(5_000_000))).toThrow(failure('too-large', 'sheet'));
  expect(performance.now() - start).toBeLessThan(1000);
});

test.each([
  ['empty', ''],
  ['empty', '\uFEFF'],
  ['empty', '\r\n;;\n '],
  ['not-a-table', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')],
  ['not-a-table', '%PDF-1.7\n1;2'],
  ['not-a-table', '\n<!DOCTYPE html><table>'],
  ['not-a-table', '<html><table>'],
  ['not-a-table', '<table><tr><td>1;2'],
  ['not-a-table', '\r\n<meta charset="utf-8">\n<table>'],
  ['not-a-table', '<!-- a --><table>'],
  ['not-a-table', Buffer.from('a;b\n1;2', 'utf16le')],
  ['too-large', `a;${'x'.repeat(40_000)}`, 'cell'],
  ['damaged', Buffer.from([0xff, 0xfe, 0, 0xd8, 0x61, 0]), 'encoding'],
] as const)('refuses as %s: %.40j', (code, content, detail: string | null = null) => {
  expect(() => read(content)).toThrow(failure(code, detail));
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
    expect(sheet(bytes).rows.length).toBeLessThanOrEqual(501);
  } catch (error) {
    expect(error).toMatchObject({ name: 'ImportError' });
  }
  expect(performance.now() - start).toBeLessThan(8000);
});
