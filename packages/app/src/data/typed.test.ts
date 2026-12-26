import { newDefinition, type TypedTable } from '@mapstudio/core';
import { expect, it } from 'vitest';
import { blockOfTable } from '../import/tables.ts';
import { typedOf } from './typed.ts';

const table: TypedTable = {
  ...{ id: 'visits', name: 'Visites des ateliers', source: 'Comptage', date: '2026-01-10' },
  columns: [
    { name: 'Atelier', kind: 'text' },
    { name: 'Visites', kind: 'number' },
  ],
  rows: [
    ['Nord', 12],
    ['Sud', null],
  ],
};
const definition = { ...newDefinition('page-1'), tables: [table] };

it('gives the same object until the cells or the settings change', () => {
  const bar = blockOfTable('bar', 'a', table);
  const loaded = typedOf(bar, definition);
  expect(loaded?.result).toMatchObject({
    typed: true,
    total: null,
    points: [{ value: 12 }, { value: null }],
  });
  expect(typedOf({ ...bar, id: 'b' }, { ...definition })).toBe(loaded);
  expect(typedOf(blockOfTable('donut', 'a', table), definition)?.result.total).toBe(12);
  const changed = { ...definition, tables: [{ ...table, rows: [['Nord', 13]] as TypedTable['rows'] }] };
  expect(typedOf(bar, changed)?.result.points).toHaveLength(1);
});
it('gives the cells to a table, and nothing without its table', () => {
  const block = blockOfTable('table', 'a', table);
  expect(typedOf(block, definition)?.typed).toEqual({
    columns: table.columns,
    rows: table.rows,
    shown: [0, 1],
  });
  expect(typedOf(block, definition)?.result).toMatchObject({
    name: 'Visites des ateliers',
    grouping: { kind: 'none' },
  });
  expect(typedOf(block, newDefinition('page-1'))).toBeNull();
});
