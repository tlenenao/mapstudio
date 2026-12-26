import { expect, it } from 'vitest';
import { chartRefusal, inputOf, prepareCharts } from '../charts/index.ts';
import { type ChartKind, dataResultSchema, type TypedTable, typedTableSchema } from '../schema/index.ts';
import { resultOfTable, sizeOfTable } from './result.ts';
import { viewOfTable } from './view.ts';

const table: TypedTable = typedTableSchema.parse({
  ...{ id: 'visits', name: 'Visites', source: 'Comptage de l’atelier', date: '2026-01-10' },
  columns: [
    { name: 'Atelier', kind: 'text' },
    { name: 'Visites', kind: 'number' },
    { name: 'Avant', kind: 'number' },
    { name: 'Remarque', kind: 'text' },
  ],
  rows: [
    ['Nord', 1234.5, 1000, '=1+1'],
    ['Sud', null, 20, null],
    ['Nord', 10, null, '<img onerror=1>'],
    [null, null, null, null],
    [null, 0, 5, '@SUM(A1)'],
  ],
});
const binding = { from: 'table', table: 'visits', label: 0, value: 1, previous: null, with: [] } as const;
const of = (more: object = {}, form: ChartKind = 'bar') =>
  resultOfTable(table, { ...binding, with: [], ...more }, form);

it('gives a point to each row: two with the same label, and no value for an empty cell', () => {
  const result = of();
  expect(dataResultSchema.parse(result)).toEqual(result);
  expect(result.points).toEqual([
    { key: 'rang-1', label: 'Nord', value: 1234.5 },
    { key: 'rang-2', label: 'Sud', value: null },
    { key: 'rang-3', label: 'Nord', value: 10 },
    { key: 'rang-5', label: 'Ligne 5', value: 0 },
  ]);
  expect(result).toMatchObject({
    typed: true,
    indicator: 'typed@1',
    name: 'Visites',
    decimals: 1,
    period: null,
  });
  expect(result.source.label).toBe('Comptage de l’atelier');
  // Never hidden: no threshold holds for what the person typed.
  expect(result).not.toHaveProperty('totalMasked');
  expect(JSON.stringify(result)).not.toContain('asked');
});
it('adds up only what is a share, and one row is a figure', () => {
  expect(of().total).toBeNull();
  expect(of({}, 'donut').total).toBe(1244.5);
  const one = { ...table, rows: table.rows.slice(0, 1) };
  const figure = resultOfTable(one, { ...binding, with: [], previous: 2 });
  expect(figure).toMatchObject({ total: 1234.5, previousTotal: 1000, compare: 'previous-period' });
  const empty = resultOfTable({ ...table, rows: [] }, { ...binding, with: [] }, 'donut');
  expect(empty).toMatchObject({ total: null, points: [] });
});
it('a column of texts holds no value', () => {
  expect(of({ value: 3 }).points.map(({ value }) => value)).toEqual([null, null, null, null]);
});
it('can be drawn as bars, as a ring and as a curve, in the order of the rows', async () => {
  await prepareCharts(['bar', 'donut', 'line']);
  for (const kind of ['bar', 'donut', 'line'] as const)
    expect(chartRefusal(kind, inputOf(of({}, kind)))).toBeNull();
});
it('writes the cells as they are, and says which ones are missing', () => {
  const view = viewOfTable(
    { ...table, shown: [0, 1, 3] },
    { bars: true, arrows: false, heat: true, sparkline: false },
  );
  expect(view.columns.map(({ kind }) => kind)).toEqual(['text', 'bar', 'text']);
  expect(view.rows.map(({ cells }) => cells)).toEqual([
    ['Nord', '1\u202f234,5', '=1+1'],
    ['Sud', 'Non disponible', 'Non disponible'],
    ['Nord', '10,0', '<img onerror=1>'],
    ['Non disponible', '0,0', '@SUM(A1)'],
  ]);
  expect(view.rows.map(({ bar }) => bar)).toEqual([1, undefined, 10 / 1234.5, 0]);
  expect(view.rows.map(({ heat }) => heat)).toEqual([4, undefined, 0, 0]);
  expect(
    viewOfTable({ ...table, shown: [0, 42] }, { bars: true, arrows: false, heat: false, sparkline: false })
      .columns,
  ).toHaveLength(1);
});
it('counts its characters as the definition does', () => {
  expect(
    sizeOfTable({
      rows: [
        ['ab', 12.5, null],
        ['€', -1, ''],
      ],
    }),
  ).toBe(2 + 4 + 1 + 2);
});
it('names the rows by a year as it is written', () => {
  const years = typedTableSchema.parse({
    ...{ ...table, columns: table.columns.slice(1, 3) },
    rows: [
      [2024, 12000],
      [2025, 13000],
    ],
  });
  const view = viewOfTable(
    { ...years, shown: [0, 1] },
    { bars: false, arrows: false, heat: false, sparkline: false },
  );
  expect(view.rows[0]?.cells).toEqual(['2024', '12\u202f000']);
  expect(resultOfTable(years, { ...binding, with: [] }).points[0]?.label).toBe('2024');
});
