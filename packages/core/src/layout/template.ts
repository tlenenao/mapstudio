import type { Question } from '../charts/shape.ts';
import type { Angle } from '../facts/score.ts';
import { type Block, type Density, type FormatId, type SlotId, slotIdSchema } from '../schema/index.ts';
import { type Cells, COLUMNS, gridOf } from './grid.ts';
import { GRID_SIZES, type PageShape, type Span, shapeOfFormat } from './preferred.ts';

export type Slots = Readonly<Record<SlotId, Cells>>;
// What a template expects in a slot. Whoever fills it leaves out the wants of a slot that the format does not have.
export type Want = {
  slot: SlotId;
  block:
    | 'title'
    | 'subtitle'
    | 'figure'
    | 'chart'
    | 'map'
    | 'takeaways'
    | 'pictogram'
    | 'image'
    | 'table'
    | 'note'
    | 'sources'
    // Of a document of several pages, as the roles of a text.
    | 'standfirst'
    | 'summary'
    | 'method';
  // For a block of data.
  question: Question | null;
  // At most. Without `optional`, at least one.
  count: number;
  optional: boolean;
};
export type Template = {
  ref: string;
  // Shown to people.
  name: string;
  angle: Angle;
  // They cover the whole grid and never overlap. A slot that the format does not have is 0 × 0, as an empty one that
  // gave its place to its neighbours. `isEmpty` is only read by the templates that do so.
  slots(format: FormatId, isEmpty?: (slot: SlotId) => boolean): Slots;
  // As they are read on the page: each one before those under it and on its right. All of them, even the empty ones.
  order(format: FormatId, isEmpty?: (slot: SlotId) => boolean): readonly SlotId[];
  preferred(block: Block, shape: PageShape): Span;
  // Under it, a block of an automatic size is not readable. With it, a slot never holds more blocks than when every
  // other one is used: a block that is added takes the place of no other.
  least?(block: Block, shape: PageShape): Span;
  // Here each text takes a row of its own, if there are enough rows.
  stacked: readonly SlotId[];
  // Blocks of one kind share the width and the rows of their slot in equal parts, which may be parts of a cell, and
  // a text has at least the rows that it needs.
  even: boolean;
  // Blocks of content. Beyond it, `PageLayout.crowded`.
  maxBlocks: Readonly<Record<Density, number>>;
  wants: readonly Want[];
  // For a document of several pages: `wants`, page by page.
  pages?: readonly (readonly Want[])[];
  // The only ones that it is offered for. Without it, all of them.
  formats?: readonly FormatId[];
};

// The one of the first pages, which must never move. The new ones have `EVEN_GRID`.
export const GRID_TEMPLATE: Template = {
  ref: 'grid@1',
  name: 'Grille',
  angle: 'overview',
  preferred: ({ type }) => GRID_SIZES[type],
  stacked: [],
  even: false,
  maxBlocks: { airy: Infinity, standard: Infinity, dense: Infinity },
  wants: [],
  order: () => slotIdSchema.options,
  slots: (format) => {
    const { rows } = gridOf(format, 'standard');
    if (shapeOfFormat(format) === 'strip') {
      // Banner: title, figure, main content and note side by side.
      return {
        banner: { col: 0, row: 0, cols: COLUMNS, rows: 1 },
        hero: { col: 0, row: 1, cols: 4, rows: rows - 2 },
        main: { col: 4, row: 1, cols: 5, rows: rows - 2 },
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
