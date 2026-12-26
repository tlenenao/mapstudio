import { type Density, FORMATS, type FormatId, type Page, type Rect } from '../schema/index.ts';

export const COLUMNS = 12;
export type Grid = {
  rows: number;
  margin: number;
  gutter: number;
  cellWidth: number;
  cellHeight: number;
  // Point size of body text.
  body: number;
};
export type Cells = { col: number; row: number; cols: number; rows: number };

// For an A4 page; other formats follow their shorter side.
const DENSITIES: Record<Density, { margin: number; gutter: number; body: number }> = {
  airy: { margin: 15, gutter: 6, body: 11 },
  standard: { margin: 12, gutter: 5, body: 10 },
  dense: { margin: 10, gutter: 4, body: 9 },
};
// Points: 7 pt in print, 12 px on screen.
export const MIN_BODY = { print: 7, screen: 9 };
const ROWS: Record<FormatId, number> = {
  'a4-portrait': 16,
  'a4-landscape': 9,
  'a3-portrait': 16,
  'a3-landscape': 9,
  square: 12,
  story: 20,
  slide: 8,
  banner: 4,
};

/** `own`: that of the page. Left aside when it would leave no room for a cell, whatever let it in. */
export function gridOf(format: FormatId, density: Density, own: Page['grid'] = null): Grid {
  const { width, height, medium } = FORMATS[format];
  const base = DENSITIES[density];
  const scale = Math.min(width, height) / 210;
  const { margin, gutter } = own ?? { margin: base.margin * scale, gutter: base.gutter * scale };
  const rows = ROWS[format];
  const grid = {
    rows,
    margin,
    gutter,
    cellWidth: (width - 2 * margin - (COLUMNS - 1) * gutter) / COLUMNS,
    cellHeight: (height - 2 * margin - (rows - 1) * gutter) / rows,
    body: Math.max(base.body * scale, MIN_BODY[medium]),
  };
  return own && !(grid.cellWidth > 0 && grid.cellHeight > 0) ? gridOf(format, density) : grid;
}

export function rectOf(grid: Grid, { col, row, cols, rows }: Cells): Rect {
  return {
    x: grid.margin + col * (grid.cellWidth + grid.gutter),
    y: grid.margin + row * (grid.cellHeight + grid.gutter),
    width: cols * grid.cellWidth + (cols - 1) * grid.gutter,
    height: rows * grid.cellHeight + (rows - 1) * grid.gutter,
  };
}
