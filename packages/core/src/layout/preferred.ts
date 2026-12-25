import { type BlockType, FORMATS, type FormatId } from '../schema/index.ts';

export type Span = { cols: number; rows: number };
export type PageShape = 'tall' | 'wide' | 'square' | 'strip';

export function shapeOfFormat(format: FormatId): PageShape {
  const { width, height } = FORMATS[format];
  const ratio = width / height;
  if (ratio > 2) return 'strip';
  if (ratio < 0.85) return 'tall';
  return ratio <= 1.18 ? 'square' : 'wide';
}

// Those of `grid@1`, whatever the shape: never change them, saved pages would move.
export const GRID_SIZES: Record<BlockType, Span> = {
  text: { cols: 6, rows: 2 },
  kpi: { cols: 3, rows: 2 },
  chart: { cols: 6, rows: 4 },
  map: { cols: 8, rows: 6 },
  table: { cols: 6, rows: 4 },
  pictogram: { cols: 2, rows: 2 },
  image: { cols: 4, rows: 3 },
  shape: { cols: 2, rows: 1 },
  qr: { cols: 2, rows: 2 },
};
