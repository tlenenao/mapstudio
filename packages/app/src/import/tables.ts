// What can be done to a table typed on the page. Without the screen, for the dialog and the settings.
import { type Definition, neutralOptions, sizeOfTable, type TypedTable, withinLimits } from '@mapstudio/core';
import type { DataBlock } from '../data/bindings.ts';
import { importTexts as say } from '../texts/import.ts';
import { type Cell, headerOf, isStorable, MAX_COLUMNS, MAX_ROWS, numberOf } from './cells.ts';

const MAX_CELL = 500;
const MAX_NAME = 80;

type Column = TypedTable['columns'][number];
type Kind = Column['kind'];
export type Grid = Pick<TypedTable, 'columns' | 'rows'>;

const isBlank = (row: readonly Cell[]) => row.every((cell) => cell === null);
export const filledIn = ({ rows }: Grid): number => rows.filter((row) => !isBlank(row)).length;
/** Characters of the tables of a page. `except`: without this one. */
export const lengthOf = (definition: Definition, except?: string): number =>
  definition.tables.reduce((sum, table) => sum + (table.id === except ? 0 : sizeOfTable(table)), 0);

/** As a person writes it. « 1234,5 » is read back as the same number. */
export const written = (cell: Cell): string =>
  typeof cell === 'number' ? `${cell}`.replace('.', ',') : (cell ?? '');
/** What was typed, for a column of this kind. Undefined: it is not a number, or cannot be kept. */
export function cellOf(text: string, kind: Kind): Cell | undefined {
  if (text.trim() === '') return null;
  if (kind === 'text') return text.length <= MAX_CELL && withinLimits(text) ? text : undefined;
  const value = numberOf(text);
  if (value !== null) return value;
  // How `written` gives a tiny or huge number.
  const exact = /^-?\d(?:,\d+)?e[-+]?\d+$/.test(text) ? Number(text.replace(',', '.')) : Number.NaN;
  // Zero: too small to be kept, and not what was typed.
  return exact && isStorable(exact) ? exact : undefined;
}
// Without half a character at the end.
const shorten = (text: string, max: number) =>
  text.length <= max ? text : text.slice(0, max).replace(/[\ud800-\udbff]$/, '');
const nameOf = (text: string, rank: number) =>
  shorten(text.trim(), MAX_NAME).trim() || say.newColumn(rank + 1);

/**
 * The table of a sheet. `isHeader`: its first row names the columns. `texts`: the cells as they were written, for the
 * columns of texts. `shortened`: cells that were too long.
 */
export function gridOf(
  rows: readonly Cell[][],
  isHeader: boolean,
  texts = rows,
): Grid & { shortened: number } {
  const [first = []] = texts;
  const body = (isHeader ? rows.slice(1) : rows).slice(0, MAX_ROWS);
  const longest = rows.reduce((most, row) => Math.max(most, row.length), 1);
  let shortened = 0;
  const columns = Array.from({ length: Math.min(MAX_COLUMNS, longest) }, (_, c): Column => {
    const cells = body.flatMap((row) => row[c] ?? []);
    const isNumber = cells.length > 0 && cells.every((cell) => typeof cell === 'number');
    return { name: nameOf(isHeader ? written(first[c] ?? null) : '', c), kind: isNumber ? 'number' : 'text' };
  });
  return {
    columns,
    rows: body.map((row, r) =>
      columns.map(({ kind }, c) => {
        const cell = row[c] ?? null;
        if (cell === null || kind === 'number') return cell;
        const whole = written(texts[r + Number(isHeader)]?.[c] ?? cell);
        const text = shorten(whole, MAX_CELL);
        if (text.length < whole.length) shortened++;
        return text;
      }),
    ),
    shortened,
  };
}
export const hasHeader = (rows: readonly Cell[][]) => {
  const { header, guessed } = headerOf(rows);
  return { isHeader: header.some((name) => name !== ''), guessed };
};
export const emptyGrid = (): Grid => ({
  columns: (['text', 'number', 'number'] as const).map((kind, c) => ({ name: say.newColumn(c + 1), kind })),
  rows: Array.from({ length: 4 }, () => [null, null, null]),
});

/** The rows with this column of another kind. Null: some of its cells are not numbers. */
export function asKind({ rows }: Grid, column: number, kind: Kind): Cell[][] | null {
  const cells = rows.map((row) => cellOf(written(row[column] ?? null), kind));
  return cells.includes(undefined) ? null : rows.map((row, r) => row.with(column, cells[r] ?? null));
}

/**
 * A block of cells, from this one. The table grows as far as it can. `texts`: as they were written, for the columns of
 * texts. `less`: those that are not numbers, where nothing changed.
 */
export function pasteAt(
  grid: Grid,
  at: { row: number; column: number },
  cells: readonly Cell[][],
  texts = cells,
): Grid & { less: number; count: number; isCut: boolean } {
  const width = cells.reduce((most, row) => Math.max(most, row.length), 0);
  const columns = [...grid.columns];
  while (columns.length < Math.min(MAX_COLUMNS, at.column + width)) {
    const own = cells.flatMap((row) => row[columns.length - at.column] ?? []);
    const isNumber = own.length > 0 && own.every((cell) => typeof cell === 'number');
    columns.push({ name: say.newColumn(columns.length + 1), kind: isNumber ? 'number' : 'text' });
  }
  const height = Math.min(MAX_ROWS, Math.max(grid.rows.length, at.row + cells.length));
  let [less, count] = [0, 0];
  const rows = Array.from({ length: height }, (_, r) =>
    columns.map(({ kind }, c) => {
      const from = (kind === 'number' ? cells : texts)[r - at.row];
      const rank = c - at.column;
      const old = grid.rows[r]?.[c] ?? null;
      if (!from || rank < 0 || rank >= width) return old;
      const cell = from[rank] ?? null;
      const isRead = kind === 'number' && typeof cell === 'number';
      const next = isRead ? cell : cellOf(shorten(written(cell), MAX_CELL), kind);
      if (next === undefined) less++;
      else count++;
      return next === undefined ? old : next;
    }),
  );
  return {
    ...{ columns, rows, less, count },
    isCut: at.row + cells.length > MAX_ROWS || at.column + width > MAX_COLUMNS,
  };
}

const boundTo = (definition: Definition, table: string) =>
  definition.pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) =>
      'data' in block && block.data.from === 'table' && block.data.table === table ? [block.data] : [],
    ),
  );
export const isUsed = (definition: Definition, table: string): boolean =>
  boundTo(definition, table).length > 0;
/** Whether a block reads numbers there: the column cannot become texts. A table shows both. */
export const isValue = (definition: Definition, table: string, column: number): boolean =>
  boundTo(definition, table).some(
    (data) => 'value' in data && [data.value, data.previous, ...data.with].includes(column),
  );

/** What can take the place of a column. `count`: the blocks that cannot do without it. */
export function replacementsOf(
  definition: Definition,
  { id, columns }: TypedTable,
  column: number,
): { count: number; choices: number[] } {
  const needing = boundTo(definition, id).filter((data) =>
    'value' in data ? [data.label, data.value].includes(column) : data.columns.every((one) => one === column),
  );
  const choices = [...columns.keys()].filter(
    (rank) =>
      rank !== column &&
      needing.every(
        (data) =>
          !('value' in data) ||
          // One that the block needs would be there twice.
          (data.label === column
            ? rank !== data.value
            : rank !== data.label && columns[rank]?.kind === 'number'),
      ),
  );
  return { count: needing.length, choices };
}
/** With what the blocks read there. `by`: what replaces it where it is needed. Without it, nothing is removed. */
export function removeColumn(draft: Definition, id: string, column: number, by: number | null): void {
  const table = draft.tables.find((one) => one.id === id);
  if (!table || table.columns.length < 2 || (by === null && replacementsOf(draft, table, column).count > 0))
    return;
  const after = (rank: number) => (rank > column ? rank - 1 : rank);
  for (const data of boundTo(draft, id)) {
    if (!('value' in data)) {
      const left = data.columns.filter((rank) => rank !== column);
      data.columns = (left.length > 0 || by === null ? left : [by]).map(after);
      continue;
    }
    const label = data.label === column && by !== null ? by : data.label;
    const value = data.value === column && by !== null ? by : data.value;
    const isFree = (rank: number) => ![column, label, value].includes(rank);
    data.previous = data.previous !== null && isFree(data.previous) ? after(data.previous) : null;
    data.with = data.with.filter(isFree).map(after);
    data.label = after(label);
    data.value = after(value);
  }
  table.columns.splice(column, 1);
  // Whole, and not cell by cell: one change to send.
  table.rows = table.rows.map((row) => row.toSpliced(column, 1));
}

export type Form = keyof typeof say.forms;
const labelOf = (columns: readonly Column[]) =>
  Math.max(
    0,
    columns.findIndex(({ kind }) => kind === 'text'),
  );
/** Those that can show this table. */
export function formsOf(grid: Grid): Form[] {
  if (grid.columns.length < 2) return [];
  const label = labelOf(grid.columns);
  if (!grid.columns.some(({ kind }, c) => kind === 'number' && c !== label)) return ['table'];
  return ['table', 'bar', 'line', 'donut', ...(filledIn(grid) === 1 ? (['kpi'] as const) : [])];
}

/** A block that shows this table. Its rank is given on insertion. */
export function blockOfTable(form: Form, id: string, { id: table, columns }: TypedTable): DataBlock {
  const label = labelOf(columns);
  const others = [...columns.keys()].filter((c) => c !== label);
  const value = others.find((c) => columns[c]?.kind === 'number') ?? others[0] ?? 0;
  const common = { id, mode: 'auto' as const, alt: null, group: null };
  const slot = form === 'kpi' ? ('hero' as const) : ('main' as const);
  const placement = { mode: 'grid' as const, slot, order: 0, span: null };
  if (form === 'table') {
    const data = { from: 'table' as const, table, columns: [label, ...others] };
    const decor = { bars: false, arrows: false, heat: false, sparkline: false };
    return { ...common, placement, type: 'table', title: null, decor, data };
  }
  const data = { from: 'table' as const, table, label, value, previous: null, with: [] };
  if (form === 'kpi')
    return { ...common, placement, type: 'kpi', kind: 'figure', target: null, label: null, data };
  return { ...common, placement, type: 'chart', kind: form, title: null, options: neutralOptions(), data };
}
