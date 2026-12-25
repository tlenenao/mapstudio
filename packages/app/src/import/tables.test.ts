import { definitionSchema, newDefinition, type TypedTable } from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { insertData } from '../blocks/data-blocks.ts';
import { readPasted } from './csv.ts';
import {
  asKind,
  blockOfTable,
  cellOf,
  emptyGrid,
  type Form,
  formsOf,
  gridOf,
  hasHeader,
  isValue,
  lengthOf,
  pasteAt,
  removeColumn,
  replacementsOf,
} from './tables.ts';

const table = (more: Partial<TypedTable> = {}): TypedTable => ({
  ...{ id: 'visits', name: 'Visites', source: 'Comptage', date: '2026-01-10' },
  columns: [
    { name: 'Atelier', kind: 'text' },
    { name: 'Visites', kind: 'number' },
    { name: 'Avant', kind: 'number' },
    { name: 'Remarque', kind: 'text' },
  ],
  rows: [
    ['Nord', 12, 10, null],
    ['Sud', null, 20, 'fermé'],
  ],
  ...more,
});
const pageWith = (...forms: Form[]) => {
  const draft = newDefinition('page-1');
  draft.tables.push(table());
  for (const form of forms) insertData(draft, blockOfTable(form, form, table()), `s-${form}`);
  return draft;
};
const dataOf = (draft: ReturnType<typeof pageWith>, id: string) => {
  const block = draft.pages[0]?.blocks.find((one) => one.id === id);
  return block && 'data' in block ? block.data : null;
};

describe('cells', () => {
  it.each([
    ['1 234,5', 1234.5],
    ['1\u202f234,5', 1234.5],
    ['1\u00a0234', 1234],
    ['-3,25', -3.25],
    ['', null],
    ['  ', null],
    ['0', 0],
    ['1e-7', 1e-7],
    ['1e400', undefined],
    ['1e-400', undefined],
    ['douze', undefined],
    ['=1+1', undefined],
  ])('"%s" is the number %s', (text, value) => {
    expect(cellOf(text, 'number')).toBe(value);
  });
  it('a text stays as it is, whatever a spreadsheet would do with it', () => {
    for (const text of ['=1+1', '@SUM(A1)', '<img src=x onerror=alert(1)>', '1 234,5'])
      expect(cellOf(text, 'text')).toBe(text);
    expect(cellOf('a'.repeat(501), 'text')).toBeUndefined();
    expect(cellOf('a\u0000', 'text')).toBeUndefined();
  });
});
describe('the table of a sheet', () => {
  it('has its names and its kinds, and an empty cell stays empty', () => {
    const { rows } = readPasted('Atelier\tVisites\nNord\t1 234,5\nSud\t\nEst\t0');
    expect(hasHeader(rows).isHeader).toBe(true);
    expect(gridOf(rows, true)).toEqual({
      columns: [
        { name: 'Atelier', kind: 'text' },
        { name: 'Visites', kind: 'number' },
      ],
      rows: [
        ['Nord', 1234.5],
        ['Sud', null],
        ['Est', 0],
      ],
      shortened: 0,
    });
    expect(gridOf(rows, false).columns).toEqual([
      { name: 'Colonne 1', kind: 'text' },
      { name: 'Colonne 2', kind: 'text' },
    ]);
  });
  it('has 500 rows under its names', () => {
    const lines = Array.from({ length: 500 }, (_, r) => `Zone ${r + 1}\t${r + 1}`);
    const { rows, texts } = readPasted(`Zone\tVisites\n${lines.join('\n')}`);
    const grid = gridOf(rows, true, texts);
    expect([grid.rows.length, grid.rows.at(-1)]).toEqual([500, ['Zone 500', 500]]);
  });
  it('keeps the exact words of a column of texts, and the numbers of the others', () => {
    const { rows, texts } = readPasted('Nom\tVersion\tPart\nA\t1.10\t12 %\nB\tbêta\tn.d.\nC\t1 234,50\t7,50');
    expect(gridOf(rows, true, texts).rows).toEqual([
      ['A', '1.10', '12 %'],
      ['B', 'bêta', 'n.d.'],
      ['C', '1 234,50', '7,50'],
    ]);
    // The names are cells too.
    expect(gridOf(rows, false, texts).rows[1]).toEqual(['A', '1.10', '12 %']);
    const over = pasteAt(table(), { row: 0, column: 2 }, rows.slice(1), texts?.slice(1));
    expect(over.rows.map((row) => row.slice(2))).toEqual([
      [10, '1.10', '12 %'],
      [20, 'bêta', 'n.d.'],
      [null, '1 234,50', '7,50'],
    ]);
  });
  it('is one that the definition takes, whatever is in it', () => {
    const long = Array.from({ length: 30 }, (_, c) => (c === 0 ? '😀'.repeat(300) : c));
    const { columns, rows, shortened } = gridOf(
      Array.from({ length: 600 }, () => long),
      false,
    );
    expect([columns.length, rows.length, shortened]).toEqual([20, 500, 500]);
    const draft = newDefinition('page-1');
    draft.tables.push(table({ columns, rows }), table({ id: 'empty', ...emptyGrid() }));
    expect(definitionSchema.safeParse(draft).error).toBeUndefined();
  });
});
it('changes the kind of a column only when nothing is lost', () => {
  expect(asKind(table(), 0, 'number')).toBeNull();
  expect(asKind(table(), 1, 'text')?.map((row) => row[1])).toEqual(['12', null]);
  const texts = table({
    rows: [
      ['a', 1, 2, '1 234,5'],
      ['b', 1, 2, null],
    ],
  });
  expect(asKind(texts, 3, 'number')?.map((row) => row[3])).toEqual([1234.5, null]);
});
it('pastes a block of cells, and the table grows as far as it can', () => {
  const { columns, rows, ...told } = pasteAt(table(), { row: 1, column: 2 }, [
    [5, 'ouvert', 7],
    ['six', null, null],
  ]);
  expect(told).toEqual({ less: 1, count: 5, isCut: false });
  expect(columns[4]).toEqual({ name: 'Colonne 5', kind: 'number' });
  expect(rows).toEqual([
    ['Nord', 12, 10, null, null],
    ['Sud', null, 5, 'ouvert', 7],
    [null, null, null, null, null],
  ]);
  // What is not a number changes nothing, and an empty cell empties.
  const kept = pasteAt(table(), { row: 0, column: 1 }, [
    ['12 €', null],
    ['n.d.', 'x'],
  ]);
  expect(kept).toMatchObject({ less: 3, count: 1 });
  expect(kept.rows.map((row) => row.slice(1, 3))).toEqual([
    [12, null],
    [null, 20],
  ]);
  const far = pasteAt(table(), { row: 499, column: 3 }, [['a'], ['b']]);
  expect([far.rows.length, far.isCut]).toEqual([500, true]);
});
describe('a block of a table', () => {
  it('is one that the definition takes, in each form', () => {
    const draft = pageWith('table', 'bar', 'line', 'donut', 'kpi');
    expect(definitionSchema.safeParse(draft).error).toBeUndefined();
    expect(dataOf(draft, 'table')).toMatchObject({ columns: [0, 1, 2, 3] });
    expect(formsOf(table())).toEqual(['table', 'bar', 'line', 'donut']);
    expect(
      formsOf(
        table({
          rows: [
            ['Nord', 1, 2, null],
            [null, null, null, null],
          ],
        }),
      ),
    ).toContain('kpi');
    expect(formsOf(table({ columns: [{ name: 'a', kind: 'text' }], rows: [] }))).toEqual([]);
    expect(lengthOf(draft)).toBe('Nord1210Sud20fermé'.length);
    expect(lengthOf(draft, 'visits')).toBe(0);
    expect([isValue(draft, 'visits', 1), isValue(draft, 'visits', 3)]).toEqual([true, false]);
  });
  it('gets another column when its own is removed, and only loses those it can do without', () => {
    const draft = pageWith('table', 'bar');
    expect(replacementsOf(draft, table(), 1)).toEqual({ count: 1, choices: [2] });
    expect(replacementsOf(draft, table(), 3)).toEqual({ count: 0, choices: [0, 1, 2] });
    const before = structuredClone(draft);
    removeColumn(draft, 'visits', 1, null);
    expect(draft).toEqual(before);
    removeColumn(draft, 'visits', 1, 2);
    expect(definitionSchema.safeParse(draft).error).toBeUndefined();
    expect(dataOf(draft, 'bar')).toMatchObject({ label: 0, value: 1, with: [] });
    expect(dataOf(draft, 'table')).toMatchObject({ columns: [0, 1, 2] });
    expect(draft.tables[0]?.columns.map(({ name }) => name)).toEqual(['Atelier', 'Avant', 'Remarque']);
    expect(draft.tables[0]?.rows).toEqual([
      ['Nord', 10, null],
      ['Sud', 20, 'fermé'],
    ]);
    removeColumn(draft, 'visits', 2, null);
    expect(dataOf(draft, 'table')).toMatchObject({ columns: [0, 1] });
  });
});

it('the longest tables, of characters that weigh the most, are one write that the service takes', () => {
  const rows = Array.from({ length: 500 }, () => ['€'.repeat(500)]);
  const long = (id: string, count: number): TypedTable => ({
    ...{ id, name: 'N', source: 'S', date: '2026-01-10' },
    columns: [{ name: 'C', kind: 'text' }],
    rows: rows.slice(0, count),
  });
  const tables = [long('a', 500), long('b', 99)];
  expect(definitionSchema.safeParse({ ...newDefinition('p'), tables }).success).toBe(true);
  expect(new Blob([JSON.stringify(tables)]).size).toBeLessThan(1_500_000);
  const more = [...tables, long('c', 2)];
  expect(definitionSchema.safeParse({ ...newDefinition('p'), tables: more }).success).toBe(false);
});
