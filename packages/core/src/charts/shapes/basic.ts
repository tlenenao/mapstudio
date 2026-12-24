import { readable } from '../../theme/colors.ts';
import type { Pen } from '../draw.ts';
import { classesOf, type Mark, marksOf, type Part, partsOf, valuesOf } from '../points.ts';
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
    const previous = annotations.some(
      ({ kind, ...band }) => kind === 'band' && 'at' in band && band.at === 'previous',
    );
    const look: Look = { ordered: isOrdered(input), accent, previous };
    return (pen: Pen) => draw(accent === null ? pen : greyed(pen), marks, reading, look);
  };
type Look = { ordered: boolean; accent: string | null; previous: boolean };
/** Every series in grey, except the one of rank `strong`: what is not highlighted. */
export function greyed(pen: Pen, strong = -1): Pen {
  const { neutrals, colors, series } = pen.theme;
  const grey = readable(neutrals[3] as string, colors.background, 3);
  return {
    ...pen,
    theme: { ...pen.theme, series: series.map((_, i) => (i === strong ? colors.accent : grey)) },
  };
}
const share =
  (max: number) =>
  ({ result }: ChartInput): ChartProblem[] => {
    const marks = marksOf(result);
    if (result.additivity !== 'sum') return ['not-additive'];
    if (valuesOf(marks).some((value) => value < 0)) return ['negative-values'];
    const parts = partsOf(marks, result.total);
    if (!parts) return ['all-masked'];
    return parts.length > max ? ['too-many-slices'] : [];
  };
const shares =
  (draw: typeof donut) =>
  ({ result, options }: ChartInput) => {
    const marks = marksOf(result);
    // Not null: `problems` has seen to it.
    const parts = partsOf(marks, result.total) as Part[];
    // The parts are the marks that are not masked, in their order.
    const strong = marks.filter(({ masked }) => !masked).findIndex(({ key }) => key === options.highlight);
    return (pen: Pen): Drawn | null => {
      const nodes = draw(strong < 0 ? pen : greyed(pen, strong), parts);
      return nodes && { nodes };
    };
  };
const overTime = (input: ChartInput): ChartProblem[] => (isOrdered(input) ? [] : ['not-ordered']);

/** The forms that are always there. */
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
    ...{ problems: share(8), draw: shares(stacked) },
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
