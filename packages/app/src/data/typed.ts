import { type Definition, resultOfTable, type TypedTable } from '@mapstudio/core';
import type { DataBlock, Loaded } from './bindings.ts';

// The same object for the same cells: the page is composed again at each new one.
const known = new WeakMap<TypedTable, Map<string, Loaded>>();

/** What a block shows of a table typed on the page. Null: it is not there. */
export function typedOf({ data, ...block }: DataBlock, { tables }: Definition): Loaded | null {
  const table = data.from === 'table' ? tables.find(({ id }) => id === data.table) : undefined;
  if (!table || data.from !== 'table') return null;
  const form = block.type === 'chart' ? block.kind : null;
  const key = JSON.stringify([data, form]);
  const own = known.get(table) ?? new Map<string, Loaded>();
  known.set(table, own);
  const loaded = own.get(key) ?? loadedOf(table, data, form);
  own.set(key, loaded);
  return loaded;
}

function loadedOf(
  table: TypedTable,
  data: Extract<DataBlock['data'], { from: 'table' }>,
  form: Parameters<typeof resultOfTable>[2],
): Loaded {
  if ('value' in data) {
    const others = data.with.map((value) =>
      resultOfTable(table, { ...data, value, previous: null, with: [] }, form),
    );
    return { result: resultOfTable(table, data, form), others, reference: null };
  }
  const [label = 0, ...rest] = data.columns;
  const value = rest.find((rank) => table.columns[rank]?.kind === 'number') ?? label;
  // Its rows are drawn from the cells: the points only say how many there are.
  const binding = { from: 'table' as const, table: table.id, label, value, previous: null, with: [] };
  return {
    // It shows several columns: it is called by its own name, not by that of one of them.
    result: { ...resultOfTable(table, binding), name: table.name, grouping: { kind: 'none' } },
    ...{ others: [], reference: null },
    typed: { columns: table.columns, rows: table.rows, shown: data.columns },
  };
}
