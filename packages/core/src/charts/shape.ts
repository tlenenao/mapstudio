import type { ChartKind, ChartOptions, DataResult, SvgNode } from '../schema/index.ts';
import type { Pen } from './draw.ts';

export type Question =
  'how-much' | 'over-time' | 'who-leads' | 'what-share' | 'how-spread' | 'related' | 'where' | 'against';

export type ChartProblem =
  | 'no-data'
  | 'all-masked'
  | 'too-many-slices'
  | 'no-comparison'
  | 'not-additive'
  | 'negative-values'
  | 'not-ordered'
  | 'needs-series'
  | 'needs-two-measures'
  | 'needs-reference'
  | 'needs-target'
  | 'needs-spread'
  | 'needs-zones'
  | 'too-many-points'
  | 'not-two-periods'
  | 'not-enough-points'
  | 'not-a-share'
  | 'masked-values'
  | 'annotation-hidden'
  // Not loaded, or not delivered yet.
  | 'unavailable';

// Drawn in a square of `size`.
export type Icon = { id: string; size: number; nodes: readonly SvgNode[] };
export type ZoneShapes = {
  zoning: string;
  zones: readonly {
    code: string;
    name: string;
    rings: readonly (readonly [number, number])[][];
  }[];
};
export type ChartInput = {
  result: DataResult;
  // Of the other indicators asked, in their order.
  others: readonly DataResult[];
  reference: DataResult | null;
  shapes: ZoneShapes | null;
  icon: Icon | null;
  options: ChartOptions;
};

export type Box = { x: number; y: number; width: number; height: number };
export type Drawn = {
  nodes: SvgNode[];
  // Where the marks are: for the annotations.
  plot?: Box;
  anchors?: ReadonlyMap<string, { x: number; y: number }>;
  // Place on the axis of the values, and the direction of that axis.
  valueAt?: (value: number) => number;
  along?: 'x' | 'y';
};
export type Shape = {
  // For the text alternative: « Graphique en barres ».
  name: string;
  question: Question;
  // Of this form only: the lack of data and what is protected are checked before.
  problems(input: ChartInput): ChartProblem[];
  // From 0, not advised, to 1, the best.
  score(input: ChartInput): number;
  // Null: the frame is too small at this size.
  draw(input: ChartInput): (pen: Pen) => Drawn | null;
};
export type Family = Partial<Record<ChartKind, Shape>>;
