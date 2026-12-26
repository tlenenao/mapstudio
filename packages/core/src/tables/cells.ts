import type { TypedTable } from '../schema/index.ts';

export type Cell = TypedTable['rows'][number][number];
// As many as were typed, and no more than a figure can show.
export const decimalsOf = (values: readonly Cell[]) =>
  values.reduce<number>((most, value) => {
    if (typeof value !== 'number') return most;
    // "1e-7": more than are ever written.
    const written = `${value}`;
    const own = /e-/.test(written) ? 6 : (written.split('.')[1]?.length ?? 0);
    return Math.min(6, Math.max(most, own));
  }, 0);
export const isBlank = (row: readonly Cell[]) => row.every((cell) => cell === null || cell === '');
export const numberIn = (cell: Cell | undefined): number | null => (typeof cell === 'number' ? cell : null);
/** In a sentence or as a name: a year has no space in it. */
export const wordOf = (cell: Cell): string =>
  typeof cell === 'number' ? `${cell}`.replace('.', ',') : (cell ?? '');
