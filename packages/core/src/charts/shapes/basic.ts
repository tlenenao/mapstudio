import type { Pen } from '../draw.ts';
import { classesOf, MAX_PARTS, type Mark, marksOf, type Part, partsOf, share } from '../points.ts';
import type { ChartInput, ChartProblem, Drawn, Family } from '../shape.ts';
import { bars } from './bars.ts';
import { donut, stacked } from './donut.ts';
import { line } from './line.ts';
import { type Reading, readingOf } from './reading.ts';

const isOrdered = ({ result }: ChartInput) => result.grouping.kind === 'time';
// The marks and the reading are made once, not at each size tried.
const drawing =
  (draw: (pen: Pen, marks: Mark[], reading: Reading, look: Look) => Drawn | null) => (input: ChartInput) => {
    const marks = marksOf(input.result);
    const reading = readingOf(input.result);
    const { highlight, annotations } = input.options;
    const accent = marks.some(({ key, value }) => key === highlight && value !== null) ? highlight : null;
    const previous =
      !input.result.previousTotalMasked &&
      annotations.some(({ kind, ...band }) => kind === 'band' && 'at' in band && band.at === 'previous');
    const look: Look = { ordered: isOrdered(input), accent, previous };
    return (pen: Pen) => draw(pen, marks, reading, look);
  };
type Look = { ordered: boolean; accent: string | null; previous: boolean };
const shares =
  (draw: typeof donut) =>
  ({ result }: ChartInput) => {
    const marks = marksOf(result);
    // Not null: `problems` has seen to it.
    const parts = partsOf(marks, result.total) as Part[];
    // In the order of the parts. What is protected comes last, without a key.
    const keys = marks.filter(({ masked }) => !masked).map(({ key }) => key);
    return (pen: Pen): Drawn | null => {
      const drawn = draw(pen, parts);
      return drawn && { nodes: drawn.nodes, keyAt: (point) => keys[drawn.partAt(point)] ?? null };
    };
  };
// The rows of a table typed on the page are in the order of its author.
const overTime = (input: ChartInput): ChartProblem[] =>
  isOrdered(input) || input.result.typed ? [] : ['not-ordered'];

/** The forms of most pages. */
export const BASIC = {
  bar: {
    ...{ name: 'Graphique en barres', question: 'who-leads', problems: () => [], score: () => 1 },
    draw: drawing((pen, marks, reading, look) =>
      bars(pen, marks, reading, { ...look, pair: false, joined: false }),
    ),
  },
  'grouped-bar': {
    ...{ name: 'Graphique en barres groupées', question: 'against', score: () => 1 },
    problems: ({ result }) =>
      result.compare === 'none' || marksOf(result).every(({ previous }) => previous === null)
        ? ['no-comparison']
        : [],
    draw: drawing((pen, marks, reading, look) =>
      bars(pen, marks, reading, { ...look, pair: true, joined: false }),
    ),
  },
  'stacked-bar-100': {
    ...{ name: 'Barre empilée à 100\u202f%', question: 'what-share', score: () => 0.8 },
    ...{ problems: share(MAX_PARTS), draw: shares(stacked) },
  },
  line: {
    ...{ name: 'Courbe', question: 'over-time', problems: overTime, score: () => 1 },
    draw: drawing((pen, marks, reading, look) => line(pen, marks, reading, { ...look, filled: false })),
  },
  area: {
    ...{ name: 'Graphique en aires', question: 'over-time', problems: overTime, score: () => 0.7 },
    draw: drawing((pen, marks, reading, look) => line(pen, marks, reading, { ...look, filled: true })),
  },
  donut: {
    ...{ name: 'Graphique en anneau', question: 'what-share', score: () => 0.9 },
    ...{ problems: share(5), draw: shares(donut) },
  },
  histogram: {
    ...{ name: 'Histogramme', question: 'how-spread', score: () => 1 },
    problems: (input) => (isOrdered(input) || classesOf(marksOf(input.result)) ? [] : ['not-ordered']),
    draw: drawing((pen, marks, reading, look) =>
      bars(pen, look.ordered ? marks : (classesOf(marks) ?? marks), reading, {
        ...{ ...look, pair: false, joined: true, ordered: true },
      }),
    ),
  },
} satisfies Family;
