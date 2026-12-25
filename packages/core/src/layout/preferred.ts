import { type Block, type BlockType, FORMATS, type FormatId } from '../schema/index.ts';

export type Span = { cols: number; rows: number };
// `stretches: false`: without a chosen size, the block grows in height only as its width does. The rows that it
// leaves go to the other blocks of the slot, or stay empty.
export type Preferred = Span & { stretches?: false };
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

const LOW_CHART: Preferred = { cols: 6, rows: 3, stretches: false };
const SIZES: Record<PageShape, Partial<Record<BlockType, Preferred>>> = {
  tall: { chart: { cols: 6, rows: 4, stretches: false }, kpi: { cols: 4, rows: 2 } },
  square: { chart: { cols: 6, rows: 4, stretches: false } },
  wide: { chart: LOW_CHART },
  strip: { chart: LOW_CHART },
};

// For the templates after `grid@1`.
export const preferredOf = ({ type }: Pick<Block, 'type'>, shape: PageShape): Preferred =>
  SIZES[shape][type] ?? GRID_SIZES[type];
