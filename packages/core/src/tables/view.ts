import { formatNumber } from '../charts/numbers.ts';
import type { TypedCells } from '../charts/shape.ts';
import type { TableDecor, TableView } from '../charts/table.ts';
import { decimalsOf, isBlank, numberIn, wordOf } from './cells.ts';

/** The first column names the rows. The bars and the shades are those of the first other one that holds numbers. */
export function viewOfTable({ columns, rows: every, shown }: TypedCells, decor: TableDecor): TableView {
  const rows = every.filter((row) => !isBlank(row));
  const own = shown.flatMap((rank) => {
    const column = columns[rank];
    return column ? [{ ...column, rank, decimals: decimalsOf(rows.map((row) => row[rank] ?? null)) }] : [];
  });
  const main = own.find(({ kind }, i) => i > 0 && kind === 'number')?.rank;
  const values = main === undefined ? [] : rows.flatMap((row) => numberIn(row[main]) ?? []);
  const longest = values.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  return {
    columns: own.map(({ name, kind, rank }, i) =>
      kind === 'text' || i === 0
        ? { name, align: 'left', kind: 'text' }
        : { name, align: 'right', kind: rank === main && decor.bars ? 'bar' : 'number' },
    ),
    rows: rows.map((row) => {
      const value = main === undefined ? null : numberIn(row[main]);
      return {
        cells: own.map(({ rank, decimals }, i) => {
          const cell = row[rank] ?? null;
          if (typeof cell === 'number' && i > 0) return formatNumber(cell, { decimals, unit: '' });
          return wordOf(cell).trim() || 'Non disponible';
        }),
        ...(decor.bars && value !== null && { bar: longest === 0 ? 0 : value / longest }),
        ...(decor.heat && value !== null && { heat: stepOf(value, low, high) }),
      };
    }),
    cut: 0,
  };
}
// Five equal steps, as in the tables of the indicators.
const stepOf = (value: number, low: number, high: number) =>
  (high > low ? Math.min(4, Math.floor(((value - low) / (high - low)) * 5)) : 2) as 0 | 1 | 2 | 3 | 4;
