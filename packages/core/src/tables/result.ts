import type { ChartKind, DataBinding, DataPoint, DataResult, TypedTable } from '../schema/index.ts';
import { decimalsOf, isBlank, numberIn, wordOf } from './cells.ts';

type Binding = Extract<DataBinding, { from: 'table' }>;

/** Characters of its cells, as the definition counts them. */
export const sizeOfTable = ({ rows }: Pick<TypedTable, 'rows'>): number =>
  rows.reduce((sum, row) => row.reduce<number>((all, cell) => all + `${cell ?? ''}`.length, sum), 0);

// The forms that show the parts of a whole.
const SHARES: readonly ChartKind[] = ['donut', 'stacked-bar-100', 'waffle', 'pictograms'];

/**
 * One point for each row that holds something, in the order of the author: two rows with the same label are two points.
 * An empty cell has no value, never 0. `form`: for the parts of a whole, the total is their sum.
 * Otherwise nothing is added up; a table of one row is a figure, which is its own total.
 */
export function resultOfTable(
  table: TypedTable,
  binding: Binding,
  form: ChartKind | null = null,
): DataResult {
  const { label, value, previous } = binding;
  const isShare = form !== null && SHARES.includes(form);
  const rows = table.rows.map((row, i) => ({ row, rank: i + 1 })).filter(({ row }) => !isBlank(row));
  const points = rows.map(({ row, rank }): DataPoint => {
    const name = wordOf(row[label] ?? null).trim();
    return {
      key: `rang-${rank}`,
      label: name || `Ligne ${rank}`,
      value: numberIn(row[value]),
      ...(previous !== null && { previous: numberIn(row[previous]) }),
    };
  });
  const [only] = points;
  const known = points.flatMap((point) => point.value ?? []);
  const alone = points.length === 1 && only ? only : null;
  // Read in UTC: another zone could make it the day before.
  const day = `${table.date}T00:00:00Z`;
  return {
    ...{ indicator: 'typed@1', name: table.columns[value]?.name ?? table.name, unit: '' },
    decimals: decimalsOf(rows.flatMap(({ row }) => [row[value] ?? null, row[previous ?? value] ?? null])),
    // Only so that they can be parts, when the author asks for it.
    ...{ additivity: 'sum', direction: 'neutral', period: null },
    grouping: { kind: 'dimension', dimension: 'rang', name: table.columns[label]?.name ?? '' },
    compare: previous === null ? 'none' : 'previous-period',
    points,
    total: alone ? alone.value : isShare && known.length > 0 ? known.reduce((a, b) => a + b, 0) : null,
    ...(previous !== null && { previousTotal: alone?.previous ?? null }),
    typed: true,
    source: { label: table.source, updatedAt: day, queriedAt: day },
  };
}
