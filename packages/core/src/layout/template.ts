import { FORMATS, type FormatId, type SlotId } from '../schema/index.ts';
import { type Cells, COLUMNS, gridOf } from './grid.ts';

export type Slots = Readonly<Record<SlotId, Cells>>;
export type Template = { ref: string; slots: (format: FormatId) => Slots };

// The only template of phase 1. The slots cover the whole grid and never overlap.
export const GRID_TEMPLATE: Template = {
  ref: 'grid@1',
  slots: (format) => {
    const { rows } = gridOf(format, 'standard');
    const { width, height } = FORMATS[format];
    if (width > height * 2) {
      // Banner: title, figure, main content and note side by side.
      return {
        banner: { col: 0, row: 0, cols: COLUMNS, rows: 1 },
        hero: { col: 0, row: 1, cols: 3, rows: rows - 2 },
        main: { col: 3, row: 1, cols: 6, rows: rows - 2 },
        side: { col: 9, row: 1, cols: 3, rows: rows - 2 },
        footer: { col: 0, row: rows - 1, cols: COLUMNS, rows: 1 },
      };
    }
    const banner = Math.max(1, Math.round(rows / 8));
    const hero = Math.max(2, Math.round(rows / 5));
    const body = rows - banner - hero - 1;
    return {
      banner: { col: 0, row: 0, cols: COLUMNS, rows: banner },
      hero: { col: 0, row: banner, cols: COLUMNS, rows: hero },
      main: { col: 0, row: banner + hero, cols: 8, rows: body },
      side: { col: 8, row: banner + hero, cols: 4, rows: body },
      footer: { col: 0, row: rows - 1, cols: COLUMNS, rows: 1 },
    };
  },
};
