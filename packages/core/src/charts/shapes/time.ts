import {
  apportion,
  contrastRatio,
  type DataPoint,
  type SvgAttributes,
  type SvgNode,
} from '../../schema/index.ts';
import { readable } from '../../theme/colors.ts';
import {
  ASCENT,
  clean,
  cross,
  crosses,
  element,
  hatch,
  type LegendItem,
  legend,
  MIDDLE,
  max,
  namesOf,
  type Pen,
  round,
  shorten,
  wrap,
} from '../draw.ts';
import { formatNumber, formatPeriodKey } from '../numbers.ts';
import { type Mark, marksOf, NONE, OTHERS, type Part, PROTECTED, partsOf, valuesOf } from '../points.ts';
import { axisOf, domainOf, drawAxis, drawLabels, labelRows } from '../scales.ts';
import type { ChartInput, ChartProblem, Drawn, Family } from '../shape.ts';
import { notesOf, readingOf } from './reading.ts';

const MISSING = 'Non disponible';
const PROVISIONAL = 'Dernière période provisoire';
// Direct names are easy to tell apart by colour up to here.
const COLORS = 4;
// `fit` goes no lower: only then is something left out rather than written smaller.
const isSmallest = ({ size }: Pen) => size <= 7;
const percent = (tenths: number) => formatNumber(tenths / 10, { decimals: 1, unit: '%' });

type Point = { x: number; y: number };
const at = ({ x, y }: Point) => `${round(x)},${round(y)}`;
const polyline = (points: readonly Point[]) =>
  points.map((point, i) => `${i ? 'L' : 'M'}${at(point)}`).join('');
const stroke = (d: string, color: string, width: number, more: SvgAttributes = {}) =>
  element('path', {
    ...{ d, fill: 'none', stroke: color, 'stroke-width': width },
    ...{ 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...more },
  });
const dashed = ({ em }: Pen): SvgAttributes => ({
  'stroke-dasharray': `${round(0.25 * em)},${round(0.3 * em)}`,
  'stroke-linecap': 'butt',
});
// Hollow: the period is not over.
const dot = (pen: Pen, { x, y }: Point, color: string, hollow = false) =>
  element('circle', {
    ...{ cx: round(x), cy: round(y), r: round(0.26 * pen.em) },
    ...(hollow
      ? { fill: pen.theme.colors.background, stroke: color, 'stroke-width': pen.theme.strokes.line }
      : { fill: color }),
  });
const inkOn = ({ theme: { colors } }: Pen, fill: string) =>
  contrastRatio(colors.background, fill) >= contrastRatio(colors.text, fill)
    ? colors.background
    : colors.text;

// Colours of the theme; or, for one that is chosen and beyond a few, one colour and two greys in turn.
function paintsOf({ theme }: Pen, count: number, chosen: number, main: number): string[] {
  if (chosen < 0 && count <= COLORS) return theme.series.slice(0, count);
  const { accent, muted, line, background } = theme.colors;
  const greys = [muted, readable(line, background, 3)];
  const lit = chosen < 0 ? main : chosen;
  return Array.from({ length: count }, (_, i) =>
    i === lit ? accent : (greys[(i < lit ? i : i + 1) % 2] as string),
  );
}
const largest = (values: readonly number[]) => values.indexOf(max(values));

/** The places nearest to those wanted that are `gap` apart, in the same order. Without room, beyond `high`. */
export function spread(wanted: readonly number[], gap: number, low: number, high: number): number[] {
  const order = wanted.map((y, index) => ({ y, index })).sort((a, b) => a.y - b.y || a.index - b.index);
  // Neighbours that would touch move together, around their mean.
  const blocks: { sum: number; count: number }[] = [];
  for (const [rank, { y }] of order.entries()) {
    let block = { sum: y - rank * gap, count: 1 };
    for (
      let last = blocks.at(-1);
      last && last.sum / last.count >= block.sum / block.count;
      last = blocks.at(-1)
    ) {
      block = { sum: last.sum + block.sum, count: last.count + block.count };
      blocks.pop();
    }
    blocks.push(block);
  }
  const limit = Math.max(low, high - (wanted.length - 1) * gap);
  const starts = blocks.flatMap(({ sum, count }) => Array<number>(count).fill(sum / count));
  const places: number[] = [];
  for (const [rank, { index }] of order.entries())
    places[index] = Math.min(Math.max(starts[rank] as number, low), limit) + rank * gap;
  return places;
}

// Far below what a sum can hold. Such a value, which `renderChart` only checks in `points`, is not a figure.
const finite = (value: number | null) => (value !== null && Math.abs(value) < 1e299 ? value : null);
const nameOf = ({ key, label }: { key: string; label: string }) => clean(label) || clean(key) || '—';
const isMasked = (point: DataPoint) => point.masked === true;
const write = ({ result }: ChartInput) => {
  const { decimals, unit } = result;
  return (value: number) => formatNumber(value, { decimals, unit: clean(unit, 60) });
};
// Within the length of a text alternative, whatever the names.
function sentences(parts: readonly (string | false)[]): string {
  let text = '';
  for (const part of parts) {
    if (!part) continue;
    if (text.length + part.length > 1100) return `${text} …`;
    text += text ? ` ${part}` : part;
  }
  return text;
}
const short = (name: string) => clean(name, 60);
const capital = (text: string) => text.replace(/^./u, (c) => c.toUpperCase());

// --- Stacked areas

type Layer = { key: string; label: string; values: (number | null)[] };
const layersOf = ({ result }: ChartInput): Layer[] =>
  (result.series ?? []).map(({ key, label, points }) => ({
    ...{ key, label: result.split?.kind === 'time' ? formatPeriodKey(key) : nameOf({ key, label }) },
    values: points.map(({ value }) => finite(value)),
  }));
// For each period, where each layer starts, then the total. Null: a layer is missing, and the total with it.
const stackOf = (layers: readonly Layer[]): (number[] | null)[] =>
  (layers[0]?.values ?? []).map((_, period) => {
    const sums = [0];
    for (const { values } of layers) {
      const value = values[period];
      if (value == null) return null;
      sums.push((sums.at(-1) as number) + value);
    }
    return sums;
  });

function stackProblems(input: ChartInput): ChartProblem[] {
  const { grouping, additivity, points, series = [] } = input.result;
  if (grouping.kind !== 'time') return ['not-ordered'];
  if (additivity !== 'sum') return ['not-additive'];
  if (series.length < 2) return ['needs-series'];
  if (series.length > 6) return ['too-many-slices'];
  const cells = [points, ...series.map((one) => one.points)].flat();
  // A gap would read as a value, and the others would give it away.
  if (cells.some(isMasked)) return ['masked-values'];
  if (cells.some(({ value }) => value !== null && value < 0)) return ['negative-values'];
  if (points.length < 2) return ['not-enough-points'];
  return stackOf(layersOf(input)).some(Boolean) ? [] : ['no-data'];
}

function drawStack(input: ChartInput) {
  const { result, options } = input;
  const [layers, marks, reading] = [layersOf(input), marksOf(result), readingOf(result)];
  const stack = stackOf(layers);
  const totals = stack.map((sums) => sums?.at(-1) ?? null);
  const last = totals.findLastIndex((total) => total !== null);
  const ends = stack[last] as number[];
  const provisional = result.provisional === true && last === stack.length - 1;
  const chosen = layers.findIndex(({ key }) => key === options.highlight);
  const main = largest(layers.map(({ values }) => values[last] ?? 0));

  return (pen: Pen): Drawn | null => {
    const { em, line, width, height, theme } = pen;
    const { background, muted, text } = theme.colors;
    const paints = paintsOf(pen, layers.length, chosen, main);
    const isLit = (i: number) => paints[i] === theme.colors.accent && (chosen >= 0 || layers.length > COLORS);
    const notes = legend(pen, [
      ...notesOf([], reading, false),
      ...(totals.includes(null) ? [{ mark: 'cross', label: MISSING } as const] : []),
      ...(provisional ? [{ mark: 'none', label: PROVISIONAL } as const] : []),
    ]);
    if (!notes) return null;
    const gap = 0.6 * em;
    const [top, bottom] = [notes.height + gap, height - labelRows(marks) * line - gap];
    const domain = domainOf(
      totals.flatMap((total) => total ?? []),
      reading.unit,
    );
    const axis =
      bottom - top < 2 * line ? null : axisOf(pen, domain, reading.unit, bottom - top, reading.format);
    // Measured in bold, which one of them may be.
    const bold = { ...pen, measure: (name: string) => pen.measure(name, 700) };
    const names = namesOf(
      layers.map(({ label }) => label),
      0.38 * width,
      1,
      bold,
    )?.map(([name = '']) => name);
    if (!axis || !names) return null;
    const left = axis.width + 0.8 * em;
    const start = width - max(names.map(bold.measure));
    const right = start - 1.3 * em;
    if (right - left < 0.3 * width) return null;
    const step = (right - left) / (stack.length - 1);
    const x = (period: number) => left + period * step;
    const y = (value: number) => bottom - (value / axis.high) * (bottom - top);

    // Consecutive whole periods. One alone is given a width.
    const runs: { x: number; sums: number[] }[][] = [];
    stack.forEach((sums, period) => {
      if (!sums) return;
      if (period > 0 && stack[period - 1]) runs.at(-1)?.push({ x: x(period), sums });
      else runs.push([{ x: x(period), sums }]);
    });
    const half = Math.min(0.25 * step, em);
    const wide = runs.map((run) =>
      run.length > 1
        ? run
        : run.flatMap(({ x, sums }) =>
            [Math.max(left, x - half), Math.min(right, x + half)].map((side) => ({ x: side, sums })),
          ),
    );
    const areas = layers.map((_, i) => {
      const edge = (run: (typeof wide)[number], level: number) =>
        run.map(({ x, sums }) => ({ x, y: y(sums[level] as number) }));
      const d = wide.map((run) => `${polyline([...edge(run, i + 1), ...edge(run, i).reverse()])}Z`).join('');
      // A thin line of paper between two areas.
      return element('path', { d, fill: paints[i], stroke: background, 'stroke-width': 0.2 });
    });

    const wanted = layers.map((_, i) => y(((ends[i] as number) + (ends[i + 1] as number)) / 2));
    // From the top one down, for those of the same height.
    const places = spread(wanted.toReversed(), line, top, bottom - line / 2).reverse();
    if (max(places) > bottom - line / 2 + 0.01) return null;
    const leaders = places.flatMap((place, i) => {
      const from = { x: x(last) + 0.2 * em, y: wanted[i] as number };
      const near = last === stack.length - 1 && Math.abs(place - from.y) < 0.3 * line;
      const bend = { x: start - 0.8 * em, y: from.y };
      return near
        ? []
        : [polyline([from, ...(last === stack.length - 1 ? [] : [bend]), { x: start - 0.3 * em, y: place }])];
    });
    const missing = totals.flatMap((total, i) =>
      total === null
        ? [cross(Math.min(Math.max(x(i), left + 0.3 * em), right), bottom - 0.5 * em, Math.min(em, 2 * step))]
        : [],
    );
    const end = { x: x(last), y: y(ends.at(-1) as number) };
    const before = totals[last - 1];
    const segment = provisional && before != null ? polyline([{ x: x(last - 1), y: y(before) }, end]) : '';
    const nodes = [
      ...notes.nodes,
      ...drawAxis(pen, axis, y, axis.width, right),
      ...areas,
      ...(leaders.length ? [stroke(leaders.join(''), muted, theme.strokes.line)] : []),
      ...(missing.length ? [crosses(missing.join(''), muted)] : []),
      // On paper, to be seen over a dark area.
      ...(segment
        ? [
            stroke(segment, background, 2 * theme.strokes.accent),
            stroke(segment, text, theme.strokes.accent, dashed(pen)),
          ]
        : []),
      ...(provisional ? [dot(pen, end, text, true)] : []),
      ...names.map((name, i) =>
        pen.write(start, (places[i] as number) + MIDDLE * em, name, isLit(i) ? { weight: 700 } : {}),
      ),
      ...drawLabels(pen, marks, x, bottom + gap),
    ];
    const anchors = new Map(
      marks.flatMap(({ key }, i) =>
        totals[i] == null ? [] : [[key, { x: x(i), y: y(totals[i]) }] as const],
      ),
    );
    const plot = { x: left, y: top, width: right - left, height: bottom - top };
    return { nodes, plot, anchors, valueAt: y, along: 'y' };
  };
}

function describeStack(input: ChartInput): string {
  const [layers, say] = [layersOf(input), write(input)];
  const stack = stackOf(layers);
  const [first, last] = [stack.findIndex(Boolean), stack.findLastIndex(Boolean)];
  const period = (index: number) => formatPeriodKey(input.result.points[index]?.key ?? '');
  const gaps = stack.filter((sums) => !sums).length;
  const change = (values: readonly (number | null)[]) =>
    `${say(values[first] ?? 0)}, puis ${say(values[last] ?? 0)}`;
  return sentences([
    `De ${period(first)} à ${period(last)}.`.replace(/^De (?=[ao])/, 'D’'),
    `Ensemble : ${change(stack.map((sums) => sums?.at(-1) ?? null))}.`,
    ...layers.map(({ label, values }) => `${short(label)} : ${change(values)}.`),
    gaps > 0 && `${gaps} ${gaps > 1 ? 'périodes non disponibles' : 'période non disponible'}.`,
    input.result.provisional === true && last === stack.length - 1 && `${PROVISIONAL}.`,
  ]);
}

// --- Slopes

type End = { value: number | null; masked: boolean };
type Pair = { key: string; label: string; ends: [End, End] };
const MAX_PAIRS = 12;
const endOf = (point: DataPoint): End => ({
  value: isMasked(point) ? null : finite(point.value),
  masked: isMasked(point),
});
const isHidden = ({ ends }: Pair) => ends.some(({ masked }) => masked);
// Null: there are not two periods.
function pairsOf(input: ChartInput): { heads: [string, string]; pairs: Pair[] } | null {
  const found = pairsIn(input);
  if (!found) return null;
  // The place of a protected group, which its colour or the gap in those of the others would tell, says its size.
  const hidden = found.pairs.filter(isHidden).sort((a, b) => (a.key < b.key ? -1 : 1));
  return { ...found, pairs: [...found.pairs.filter((pair) => !isHidden(pair)), ...hidden] };
}
function pairsIn({ result }: ChartInput): { heads: [string, string]; pairs: Pair[] } | null {
  const { grouping, split, series, points, compare } = result;
  const labelOf = ({ key, label }: { key: string; label: string }) =>
    grouping.kind === 'time' ? formatPeriodKey(key) : nameOf({ key, label });
  if (series && split?.kind === 'time' && series.length === 2) {
    const [from, to] = series.toSorted((a, b) => (a.key < b.key ? -1 : 1)) as [
      (typeof series)[0],
      (typeof series)[0],
    ];
    return {
      heads: [formatPeriodKey(from.key), formatPeriodKey(to.key)],
      pairs: points.map((point, i) => ({
        ...{ key: point.key, label: labelOf(point) },
        ends: [endOf(from.points[i] as DataPoint), endOf(to.points[i] as DataPoint)],
      })),
    };
  }
  if (series && split?.kind === 'dimension' && grouping.kind === 'time' && points.length === 2) {
    return {
      heads: points.map(({ key }) => formatPeriodKey(key)) as [string, string],
      pairs: series.map((one) => ({
        ...{ key: one.key, label: nameOf(one) },
        ends: one.points.map(endOf) as [End, End],
      })),
    };
  }
  if (compare === 'none' || grouping.kind !== 'dimension') return null;
  return {
    heads: [readingOf(result).compared, 'Période affichée'],
    pairs: points.map((point) => {
      const masked = isMasked(point) || point.previousMasked === true;
      return {
        ...{ key: point.key, label: labelOf(point) },
        ends: [{ value: masked ? null : finite(point.previous ?? null), masked }, endOf(point)],
      };
    }),
  };
}
const isWhole = ({ ends }: Pair) => ends.every(({ value }) => value !== null);

function slopeProblems(input: ChartInput): ChartProblem[] {
  const { grouping, split, series, seriesMasked } = input.result;
  // The two periods were asked, but all that they hold is protected, or they hold nothing.
  if (series?.length === 0 && (split?.kind === 'time' || grouping.kind === 'time'))
    return [seriesMasked ? 'all-masked' : 'no-data'];
  const found = pairsOf(input);
  if (!found) return ['not-two-periods'];
  const { pairs } = found;
  if (pairs.length > MAX_PAIRS) return ['too-many-points'];
  if (pairs.some(isWhole)) return [];
  return [pairs.some(isHidden) ? 'masked-values' : 'no-comparison'];
}

function drawSlopes(input: ChartInput) {
  const { result, options } = input;
  // Not null: `slopeProblems` has seen to it.
  const { heads, pairs } = pairsOf(input) as NonNullable<ReturnType<typeof pairsOf>>;
  const reading = readingOf(result);
  const provisional = result.provisional === true;
  const chosen = pairs.findIndex(({ key }) => key === options.highlight);
  const main = largest(
    pairs.map(({ key, ends: [from, to] }) =>
      from.value === null || to.value === null || key === NONE || key === OTHERS
        ? 0
        : Math.abs(to.value - from.value),
    ),
  );
  const values = pairs.flatMap(({ ends }) => ends.flatMap(({ value }) => value ?? []));
  // Every value is written: from the lowest one, the slopes and their names have the whole height.
  const lowest = Math.min(...values);
  const isCropped = lowest > 0 && max(values) - lowest >= 2 * reading.unit;
  const { low, high } = isCropped ? { low: lowest, high: max(values) } : domainOf(values, reading.unit);
  const lacking = (masked: boolean) =>
    pairs
      .filter(({ ends }) => ends.some((end) => end.value === null && end.masked === masked))
      .map(({ label }) => label);

  return (pen: Pen): Drawn | null => {
    const { em, line, width, height, theme } = pen;
    const { muted } = theme.colors;
    const notes = legend(pen, [
      ...notesOf([], reading, false),
      ...(isCropped ? [{ mark: 'none', label: 'Axe ne partant pas de zéro' } as const] : []),
    ]);
    const feet = (
      [
        [MISSING, lacking(false)],
        [PROTECTED, lacking(true)],
      ] as const
    ).flatMap(([title, names]) => {
      const all = `${title} : ${names.join(', ')}`;
      if (names.length === 0 || pen.measure(all) <= width) return names.length === 0 ? [] : [all];
      return [`${title} : ${names.length} ${names.length > 1 ? 'groupes' : 'groupe'}`];
    });
    if (!notes) return null;

    const paints = paintsOf(pen, pairs.length, chosen, main);
    const plain = chosen < 0 && pairs.length <= COLORS;
    const lit = plain ? -1 : chosen < 0 ? main : chosen;
    const weight = (i: number) => (i === lit ? 700 : 400);
    const figure = (value: number | null) => (value === null ? '' : reading.format(value));
    const figures = max(
      pairs.flatMap(({ ends }) => ends.map(({ value }) => pen.measure(figure(value), 700))),
    );
    const room = 0.4 * width - figures;
    if (room < 3 * em) return null;
    const bold = { ...pen, measure: (name: string) => pen.measure(name, 700) };
    const names = namesOf(
      pairs.map(({ label }) => label),
      room,
      1,
      bold,
    )?.map(([name = '']) => name);
    if (!names) return null;
    // The name is on the right, or beside the only point.
    const texts = pairs.map(({ ends: [from, to] }, i): [string, string] => [
      to.value === null && from.value !== null ? `${names[i]} ${figure(from.value)}` : figure(from.value),
      to.value === null ? '' : `${figure(to.value)} ${names[i]}`,
    ]);
    const widthOf = (side: 0 | 1) => max(texts.map((both, i) => pen.measure(both[side], weight(i))));
    const gutter = 1.1 * em;
    const xs = [widthOf(0) + gutter, width - widthOf(1) - gutter] as const;
    const top = notes.height + 1.3 * line;
    if (xs[1] - xs[0] < 0.2 * width) return null;

    // Above each axis, inside the frame.
    const provisoire = provisional ? ' (provisoire)' : '';
    const titles = [heads[0], heads[1] + provisoire].map((head, side) => {
      const half = pen.measure(head) / 2;
      const center = Math.min(Math.max(xs[side] as number, half), width - half);
      return { head, half, center };
    }) as [Title, Title];
    if (titles[0].center + titles[0].half + 0.6 * em > titles[1].center - titles[1].half) return null;

    // With a line for each foot, and one more for the count of the names left out.
    const layout = (lines: number) => {
      const bottom = height - lines * line - (lines ? 0.4 * em : 0);
      if (bottom - top < 3 * line) return null;
      const y = (value: number) => bottom - line / 2 - ((value - low) / (high - low)) * (bottom - top - line);
      const labels: SvgNode[] = [];
      const leaders: string[] = [];
      let unnamed = 0;
      for (const side of [0, 1] as const) {
        let shown = pairs.flatMap(({ ends }, i) => {
          const { value } = ends[side];
          return value === null ? [] : [{ i, wanted: y(value) }];
        });
        let places: number[] = [];
        for (;;) {
          places = spread(
            shown.map(({ wanted }) => wanted),
            line,
            top + line / 2,
            bottom - line / 2,
          );
          const shifts = shown.map(({ i, wanted }, n) =>
            i === lit ? 0 : Math.abs((places[n] as number) - wanted),
          );
          const isOver = max(places) > bottom - line / 2 + 0.01;
          if (max(shifts) <= 1.5 * line + 0.001 && !isOver) break;
          if (!isSmallest(pen) || shown.length < 2) return null;
          const furthest = largest(shifts);
          // At the left, only a point alone has its name.
          const left = pairs[shown[furthest]?.i as number] as Pair;
          if (side === 1 || left.ends[1].value === null) unnamed++;
          shown = shown.filter((_, n) => n !== furthest);
        }
        const away = side === 0 ? -1 : 1;
        for (const [n, { i, wanted }] of shown.entries()) {
          const [place, from] = [places[n] as number, xs[side] + away * 0.4 * em];
          const to = xs[side] + away * gutter;
          labels.push(
            pen.write(to, place + MIDDLE * em, (texts[i] as [string, string])[side], {
              ...(side === 0 ? { anchor: 'end' } : {}),
              ...(i === lit ? { weight: 700 } : {}),
            }),
          );
          if (Math.abs(place - wanted) > 0.2 * line)
            leaders.push(
              polyline([
                { x: from, y: wanted },
                { x: to - away * 0.2 * em, y: place },
              ]),
            );
        }
      }
      return { bottom, y, labels, leaders, unnamed };
    };
    let made = layout(feet.length);
    if (made?.unnamed) made = layout(feet.length + 1);
    if (!made) return null;
    const { bottom, y, labels, leaders, unnamed } = made;
    if (unnamed) feet.push(unnamed > 1 ? `${unnamed} groupes non nommés` : '1 groupe non nommé');
    if (feet.some((foot) => pen.measure(foot) > width)) return null;

    // The chosen one over the others.
    const order = pairs.map((_, i) => i).sort((a, b) => Number(a === lit) - Number(b === lit));
    const lines = order.flatMap((i) => {
      const { ends } = pairs[i] as Pair;
      const color = paints[i] as string;
      const points = ends.map(({ value }, side) =>
        value === null ? null : { x: xs[side as 0 | 1], y: y(value) },
      );
      const [from, to] = points;
      const thick = plain || i === lit ? theme.strokes.accent : theme.strokes.line;
      return [
        ...(from && to ? [stroke(polyline([from, to]), color, thick, provisional ? dashed(pen) : {})] : []),
        ...points.flatMap((point, side) =>
          point ? [dot(pen, point, color, provisional && side === 1)] : [],
        ),
      ];
    });
    const axes = xs.map((x) => `M${round(x)},${round(top)}V${round(bottom)}`).join('');
    const nodes = [
      ...notes.nodes,
      ...titles.map(({ head, center }) =>
        pen.write(center, notes.height + ASCENT * em, head, { anchor: 'middle', fill: muted }),
      ),
      stroke(axes, theme.colors.line, theme.strokes.line),
      ...(leaders.length ? [stroke(leaders.join(''), muted, theme.strokes.hairline)] : []),
      ...lines,
      ...labels,
      ...feet.map((foot, i) =>
        pen.write(0, height - (feet.length - i) * line + ASCENT * em, foot, { fill: muted }),
      ),
    ];
    const anchors = new Map(
      pairs.flatMap(({ key, ends: [, { value }] }) =>
        value === null ? [] : [[key, { x: xs[1], y: y(value) }] as const],
      ),
    );
    const plot = { x: xs[0], y: top, width: xs[1] - xs[0], height: bottom - top };
    return { nodes, plot, anchors, valueAt: y, along: 'y' };
  };
}
type Title = { head: string; half: number; center: number };

function describeSlopes(input: ChartInput): string {
  const { heads, pairs } = pairsOf(input) as NonNullable<ReturnType<typeof pairsOf>>;
  const say = write(input);
  const end = ({ value, masked }: End) =>
    value !== null ? say(value) : (masked ? PROTECTED : MISSING).toLowerCase();
  return sentences([
    `${heads[0]}, puis ${heads[1].replace(/^P/, 'p')}${input.result.provisional ? ' (provisoire)' : ''}.`,
    ...pairs.map(
      ({ label, ends: [from, to] }) =>
        `${short(label)} : ${from.masked && to.masked ? end(from) : `${end(from)}, puis ${end(to)}`}.`,
    ),
  ]);
}

// --- Timeline

type Event = { index: number; key: string; label: string };
// In the order of the periods, then as entered. `index`: -1 outside the period.
const eventsOf = ({ result, options }: ChartInput): Event[] =>
  options.annotations
    .flatMap((annotation) => {
      if (annotation.kind !== 'event') return [];
      const { key } = annotation;
      return [
        {
          key,
          label: clean(annotation.label) || '—',
          index: result.points.findIndex((point) => point.key === key),
        },
      ];
    })
    .sort((a, b) => a.index - b.index);

function drawTimeline(input: ChartInput) {
  const { result } = input;
  const [marks, reading] = [marksOf(result), readingOf(result)];
  const events = eventsOf(input).filter(({ index }) => index >= 0);
  const last = marks.length - 1;
  const provisional = result.provisional === true && marks[last]?.value != null;

  return (pen: Pen): Drawn | null => {
    const { em, line, width, height, theme } = pen;
    const { muted, text, background } = theme.colors;
    const items: LegendItem[] = notesOf(marks, reading, false);
    const notes = legend(pen, provisional ? [...items, { mark: 'none', label: PROVISIONAL }] : items);
    if (!notes) return null;
    const bottom = height - labelRows(marks) * line - 0.6 * em;
    const least = Math.max(3 * line, 0.28 * height);

    // The left of the curve depends on its axis, which depends on the height that is left: the axis of the whole
    // height is never narrower.
    const domain = domainOf(valuesOf(marks), reading.unit);
    const widest = axisOf(pen, domain, reading.unit, bottom - notes.height, reading.format);
    if (!widest) return null;
    const left = widest.width + 0.8 * em;
    const step = (width - left) / marks.length;
    if (left > 0.4 * width) return null;
    const x = (index: number) => left + (index + 0.5) * step;

    // Numbered marks in a lane above the curve, those that touch one over the other.
    const r = 0.68 * em;
    const beads: { x: number; row: number }[] = [];
    for (const { index } of events) {
      const center = Math.min(x(index), width - r);
      const taken = beads.filter((bead) => center - bead.x < 2.2 * r).map(({ row }) => row);
      let row = 0;
      while (taken.includes(row)) row++;
      beads.push({ x: center, row });
    }
    const lane = (max(beads.map(({ row }) => row)) + 1) * 2.2 * r + 0.3 * em;

    const texts = textsOf(pen, events, beads, bottom - notes.height - least - lane);
    if (!texts) return null;
    const top = notes.height + texts.height + lane;
    const axis = axisOf(pen, domain, reading.unit, bottom - top - 0.6 * em, reading.format);
    if (!axis || axis.width > widest.width + 0.01) return null;
    const from = top + 0.6 * em;
    const y = (value: number) => bottom - ((value - axis.low) / (axis.high - axis.low)) * (bottom - from);

    const points = marks.map(({ value }, index) => (value === null ? null : { x: x(index), y: y(value) }));
    const color = theme.series[0] as string;
    let solid = '';
    points.forEach((point, i) => {
      if (!point || (provisional && i === last && points[i - 1])) return;
      const isStart = !points[i - 1];
      solid += `${isStart ? 'M' : 'L'}${at(point)}`;
      // Round ends make a dot of an empty line.
      if (isStart && !points[i + 1]) solid += 'h0';
    });
    const [before, end] = [points[last - 1], points[last]];
    const bands = marks.flatMap(({ masked }, i) =>
      masked ? [{ x: left + i * step, y: from, width: step, height: bottom - from }] : [],
    );
    const missing = marks.flatMap(({ value, masked }, i) =>
      value === null && !masked ? [cross(x(i), bottom - 0.5 * em, Math.min(em, 2 * step))] : [],
    );
    const bead = beads.map(({ x, row }) => ({ x, y: top - 0.3 * em - r - row * 2.2 * r }));
    // Down to the curve, or to the axis where nothing can be read.
    const stems = events.map(({ index }, i) => {
      const from = bead[i] as Point;
      // Bent under a mark that the edge has moved.
      const bend = [
        { x: from.x, y: top - 0.3 * em },
        { x: x(index), y: top + 0.6 * em },
      ];
      return polyline([from, ...bend, { x: x(index), y: points[index]?.y ?? bottom }]);
    });
    const nodes = [
      ...notes.nodes,
      ...drawAxis(pen, axis, y, axis.width, width),
      ...(bands.length ? [hatch(bands, muted)] : []),
      stroke(stems.join(''), muted, theme.strokes.line),
      ...(solid ? [stroke(solid, color, theme.strokes.accent)] : []),
      ...(provisional && before && end
        ? [stroke(polyline([before, end]), color, theme.strokes.accent, dashed(pen))]
        : []),
      ...(provisional && end ? [dot(pen, end, color, true)] : []),
      ...(missing.length ? [crosses(missing.join(''), muted)] : []),
      ...events.flatMap(({ index }) => {
        const point = points[index];
        return !point || (provisional && index === last) ? [] : [dot(pen, point, text)];
      }),
      ...bead.flatMap(({ x, y }, i) => [
        element('circle', { cx: round(x), cy: round(y), r: round(r), fill: text }),
        pen.write(x, y + MIDDLE * em, String(i + 1), { anchor: 'middle', weight: 700, fill: background }),
      ]),
      ...texts.write(notes.height),
      ...drawLabels(pen, marks, x, bottom + 0.6 * em),
    ];
    const anchors = new Map(
      marks.flatMap(({ key }, i) => (points[i] ? [[key, points[i] as Point] as const] : [])),
    );
    const plot = { x: left, y: from, width: width - left, height: bottom - from };
    return { nodes, plot, anchors, valueAt: y, along: 'y' };
  };
}
// Each text over its mark, on as many levels as it takes. Null: they do not fit in this height.
function textsOf(
  pen: Pen,
  events: readonly Event[],
  beads: readonly { x: number }[],
  height: number,
): { height: number; write(top: number): SvgNode[] } | null {
  const { em, line, width } = pen;
  const before = pen.measure('0', 700) + 0.45 * em;
  for (const share of [0.24, 0.34, 0.5, 1]) {
    const room = share * width - before;
    const blocks: { left: number; right: number; level: number; lines: string[] }[] = [];
    for (const [i, { label }] of events.entries()) {
      const lines = wrap(label, room, 4, pen.measure);
      if (lines.join(' ') !== label && (share < 1 || !isSmallest(pen))) break;
      const wide = before + max(lines.map((text) => pen.measure(text)));
      const left = Math.min(Math.max((beads[i]?.x ?? 0) - wide / 2, 0), width - wide);
      const taken = blocks.filter((block) => block.right + em > left && left + wide + em > block.left);
      let level = 0;
      while (taken.some((block) => block.level === level)) level++;
      blocks.push({ left, right: left + wide, level, lines });
    }
    const levels = Array.from({ length: max(blocks.map(({ level }) => level)) + 1 }, (_, level) =>
      max(blocks.map((block) => (block.level === level ? block.lines.length * line + 0.5 * em : 0))),
    );
    const total = levels.reduce((sum, one) => sum + one, 0);
    if (blocks.length < events.length || total > height) continue;
    return {
      height: total,
      write: (top) =>
        blocks.flatMap(({ left, level, lines }, i) => {
          // The lowest level is the first.
          const first = top + levels.slice(level + 1).reduce((sum, one) => sum + one, 0);
          return [
            pen.write(left, first + ASCENT * em, String(i + 1), { weight: 700 }),
            ...lines.map((text, n) => pen.write(left + before, first + n * line + ASCENT * em, text)),
          ];
        }),
    };
  }
  return null;
}

function describeTimeline(input: ChartInput): string {
  const { result } = input;
  const say = write(input);
  const marks = marksOf(result);
  const shown = marks.filter(({ value }) => value !== null);
  const [first, last] = [shown[0], shown.at(-1)] as [Mark, Mark];
  const [masked, missing] = [true, false].map(
    (hidden) => marks.filter((mark) => mark.value === null && mark.masked === hidden).length,
  ) as [number, number];
  const events = eventsOf(input);
  const inside = events.filter(({ index }) => index >= 0);
  const eventText = ({ key, label }: Event) => `${formatPeriodKey(clean(key, 40))}, ${label}`;
  // Of another grain, or in a gap of the periods: it is not outside.
  const grain = (key = '') => key.replace(/\d/g, '0');
  const [start = '', stop = ''] = [marks[0]?.key, marks.at(-1)?.key];
  const isOutside = ({ key }: Event) => grain(key) === grain(start) && (key < start || key > stop);
  return sentences([
    `${capital(first.label)} : ${say(first.value ?? 0)}.`,
    last !== first && `${capital(last.label)} : ${say(last.value ?? 0)}.`,
    masked > 0 && `${masked} ${masked > 1 ? 'valeurs protégées' : 'valeur protégée'}.`,
    missing > 0 && `${missing} ${missing > 1 ? 'valeurs non disponibles' : 'valeur non disponible'}.`,
    result.provisional === true && marks.at(-1) === last && `${PROVISIONAL}.`,
    `Repères : ${inside.map((one, i) => `${i + 1}, ${eventText(one)}`).join(' ; ')}.`,
    ...events
      .filter(({ index }) => index < 0)
      .map(
        (one) =>
          `${isOutside(one) ? 'Hors de la période' : 'Sans période correspondante'}, non affiché : ${eventText(one)}.`,
      ),
  ]);
}

// --- Shares

// With a part that is not available, the others do not make the whole.
const KNOWN = 'Parts des valeurs connues';
const isPartial = (parts: readonly Part[]) => parts.some(({ kind }) => kind === 'empty');
// Rounded to zero, a part that exists would read as none.
const shareOf = ({ kind, tenths, weight }: Part) =>
  kind === 'empty' ? 'n.\u00a0d.' : tenths === 0 && weight > 0 ? `<\u00a0${percent(1)}` : percent(tenths);

function waffleProblems({ result }: ChartInput): ChartProblem[] {
  if (result.grouping.kind !== 'dimension') return ['not-a-share'];
  if (result.additivity !== 'sum') return ['not-additive'];
  const marks = marksOf(result);
  if (valuesOf(marks).some((value) => value < 0)) return ['negative-values'];
  const parts = partsOf(marks, result.total);
  if (!parts) return ['all-masked'];
  return parts.length > 5 ? ['too-many-slices'] : [];
}
// A hundred cells, at least one for each part that exists.
function cellsOf(parts: readonly Part[]): number[] {
  const cells = apportion(
    parts.map(({ weight }) => weight),
    100,
  );
  for (const [i, { weight }] of parts.entries()) {
    if (weight === 0 || cells[i] !== 0) continue;
    const most = largest(cells);
    cells[most] = (cells[most] as number) - 1;
    cells[i] = 1;
  }
  return cells;
}
function drawWaffle({ result, options }: ChartInput) {
  const marks = marksOf(result);
  const parts = partsOf(marks, result.total) as Part[];
  const cells = cellsOf(parts);
  // In the order of the parts, where the masked ones come last.
  const shown = marks.filter(({ masked }) => !masked);
  const chosen = shown.findIndex(({ key }) => key === options.highlight);
  const main = largest(shown.map(({ key, value }) => (key === NONE || key === OTHERS ? 0 : (value ?? 0))));

  return (pen: Pen): Drawn | null => {
    const { em, line, width, height, theme } = pen;
    const paints = paintsOf(pen, parts.length, chosen, main);
    const lit = chosen < 0 && parts.length <= COLORS ? -1 : chosen < 0 ? main : chosen;
    const beside = width >= 1.2 * height;
    const gap = 1.3 * em;
    const size = Math.min(beside ? Math.min(height, 0.44 * width) : Math.min(width, 0.6 * height), 80);
    const [left, room, space] = beside
      ? [size + gap, width - size - gap, height]
      : [0, width, height - size - gap];

    // The number of a part is in its first cell and beside its name: its colour is not alone.
    const swatch = 1.25 * em;
    const figures = max(parts.map((part) => (part.kind === 'masked' ? 0 : pen.measure(shareOf(part), 700))));
    const start = left + swatch + 0.5 * em;
    const bold = { ...pen, measure: (name: string) => pen.measure(name, 700) };
    const named = room - (start - left) - figures - 0.7 * em;
    const list = parts.filter(({ kind }) => kind !== 'masked').map(({ label }) => label);
    if (named < 3 * em || pen.measure(PROTECTED) > room - (start - left)) return null;
    const names = [1, 2]
      .map((lines) => namesOf(list, named, lines, bold))
      .find((names, i) => names && (i === 1 || names.every(([name], n) => name === list[n])));
    if (!names) return null;
    const heights = parts.map((_, i) => ((names[i]?.length ?? 1) - 1) * line + 1.7 * em);
    const note = isPartial(parts) ? wrap(KNOWN, room, 2, pen.measure) : [];
    const total = heights.reduce((sum, one) => sum + one, 0) + note.length * line;
    if (total > space || (note.length && note.join(' ') !== KNOWN)) return null;

    const pitch = size / 10;
    const side = pitch * 0.88;
    const originY = beside ? (height - size) / 2 : 0;
    const boxOf = (cell: number) => ({
      x: Math.floor(cell / 10) * pitch + (pitch - side) / 2,
      y: originY + (9 - (cell % 10)) * pitch + (pitch - side) / 2,
      ...{ width: side, height: side },
    });
    // Two numbers one over the other need a little more.
    const fits = side > 0.85 * em;
    if (!fits && !isSmallest(pen)) return null;
    let [cell, top] = [0, beside ? (height - total) / 2 : size + gap];
    const nodes = parts.flatMap((part, i): SvgNode[] => {
      const boxes = Array.from({ length: cells[i] as number }, (_, n) => boxOf(cell + n));
      cell += boxes.length;
      const middle = top + 0.85 * em;
      top += heights[i] as number;
      const key = { x: left, y: middle - swatch / 2, width: swatch, height: swatch };
      const baseline = middle + MIDDLE * em;
      if (part.kind === 'masked')
        return [hatch([...boxes, key], theme.colors.muted), pen.write(start, baseline, PROTECTED)];
      const paint = paints[i] as string;
      const s = round(side);
      const d = boxes.map((box) => `M${at(box)}h${s}v${s}h${-s}Z`).join('');
      const number = (x: number, y: number) =>
        pen.write(x, y + MIDDLE * em, String(i + 1), {
          anchor: 'middle',
          weight: 700,
          fill: inkOn(pen, paint),
        });
      const [first] = boxes;
      const weight = i === lit ? { weight: 700 as const } : {};
      return [
        ...(first ? [element('path', { d, fill: paint })] : []),
        ...(first && fits && !(cells[i - 1] === 1 && pitch < 1.2 * em)
          ? [number(first.x + side / 2, first.y + side / 2)]
          : []),
        element('rect', {
          ...{ x: round(key.x), y: round(key.y), width: round(swatch), height: round(swatch), fill: paint },
        }),
        number(left + swatch / 2, middle),
        pen.write(start + figures, baseline, shareOf(part), { weight: 700, anchor: 'end' }),
        ...(names[i] ?? []).map((text, n) =>
          pen.write(start + figures + 0.7 * em, baseline + n * line, text, weight),
        ),
      ];
    });
    const written = note.map((text, n) =>
      pen.write(left, top + n * line + ASCENT * em, text, { fill: theme.colors.muted }),
    );
    return { nodes: [...nodes, ...written] };
  };
}
function describeWaffle({ result }: ChartInput): string {
  const parts = partsOf(marksOf(result), result.total) as Part[];
  return sentences([
    ...parts.map((part) =>
      part.kind === 'masked'
        ? `${PROTECTED}.`
        : `${short(part.label)}, ${part.kind === 'empty' ? MISSING.toLowerCase() : shareOf(part)}.`,
    ),
    isPartial(parts) && `${KNOWN}.`,
  ]);
}

// The one share to tell, in percent: the chosen group, or the only value. `name`: of the chosen group.
function shareIn({ result, options }: ChartInput): { value: number; name: string } | ChartProblem {
  const marks = marksOf(result);
  const chosen = marks.find(({ key }) => key === options.highlight);
  const mark = chosen ?? (marks.length === 1 ? marks[0] : undefined);
  if (!mark) return 'not-a-share';
  const name = chosen?.label ?? '';
  if (result.additivity === 'sum') {
    if (marks.length < 2) return 'not-a-share';
    if (valuesOf(marks).some((value) => value < 0)) return 'negative-values';
    const parts = partsOf(marks, result.total);
    if (!parts || mark.value === null) return mark.masked || !parts ? 'all-masked' : 'no-data';
    if (isPartial(parts)) return 'not-a-share';
    // Not `tenths`, which are moved to make a hundred.
    const whole = parts.reduce((sum, { weight }) => sum + weight, 0);
    return { value: whole > 0 ? (mark.value / whole) * 100 : 0, name };
  }
  if (mark.value === null) return mark.masked ? 'all-masked' : 'no-data';
  return clean(result.unit) !== '%' || mark.value < 0 || mark.value > 100
    ? 'not-a-share'
    : { value: mark.value, name };
}
type Fraction = { count: number; of: number; told: string };
/**
 * The nearest of halves, thirds, quarters, fifths and tenths, with the fewest pictograms. A share close to nothing, or
 * to the whole, is neither: `count` then has half a pictogram.
 */
function fractionOf(value: number): Fraction {
  if (value > 0 && value < 5) return { count: 0.5, of: 10, told: 'moins de 1 sur 10' };
  if (value > 95 && value < 100) return { count: 9.5, of: 10, told: 'plus de 9 sur 10' };
  const ends = value === 0 || value === 100 ? 0 : 1;
  let [best, gap] = [{ count: 0, of: 1 }, Number.POSITIVE_INFINITY];
  for (const parts of [2, 3, 4, 5, 10]) {
    const count = Math.min(Math.max(Math.round((value * parts) / 100), ends), parts - ends);
    const away = Math.abs((100 * count) / parts - value);
    if (away < gap - 1e-9) [best, gap] = [{ count, of: parts }, away];
  }
  return { ...best, told: `${gap >= 0.5 - 1e-9 ? 'environ ' : ''}${best.count} sur ${best.of}` };
}
function pictogramProblems(input: ChartInput): ChartProblem[] {
  const share = shareIn(input);
  return typeof share === 'string' ? [share] : [];
}
type Share = Exclude<ReturnType<typeof shareIn>, string>;
const toldOf = (input: ChartInput) => {
  const { value, name } = shareIn(input) as Share;
  const { decimals, additivity } = input.result;
  let used = additivity === 'sum' ? 1 : decimals;
  // 99,96 % is not « 100,0 % ».
  while (used < 4 && value % 100 !== 0 && Number(value.toFixed(used)) % 100 === 0) used++;
  return { ...fractionOf(value), name, exact: formatNumber(value, { decimals: used, unit: '%' }) };
};
function drawPictograms(input: ChartInput) {
  const { icon } = input;
  const { count, of, name, exact, told } = toldOf(input);
  return (pen: Pen): Drawn | null => {
    const { em, line, width, height, theme } = pen;
    const { background, line: light } = theme.colors;
    // As large as the frame allows: it is what is read first.
    const size = Math.min(
      pen.size * 2.4,
      (pen.size * (0.3 * height)) / em,
      (pen.size * width) / pen.measure(told, 700, pen.size),
    );
    const large = (size / pen.size) * em;
    const rest = shorten(name ? `${exact} · ${name}` : exact, width, pen.measure);
    const words = 1.1 * large + 1.3 * line;
    const space = height - words - 0.6 * em;
    if (large < em || !rest.startsWith(exact) || space < 1.5 * em) return null;
    // On the number of rows that makes them the largest.
    const [columns, pitch] = [1, 2]
      .map(
        (rows) => [Math.ceil(of / rows), Math.min(width / Math.ceil(of / rows), space / rows, 24)] as const,
      )
      .reduce((a, b) => (b[1] > a[1] * 1.2 ? b : a));
    const rows = Math.ceil(of / columns);
    const top = (height - rows * pitch - 0.6 * em - words) / 2;
    const [side, color] = [0.84 * pitch, theme.series[0] as string];
    const signs = Array.from({ length: of }, (_, i) => {
      const [x, y] = [(i % columns) * pitch, top + Math.floor(i / columns) * pitch];
      const [isLit, isFull] = [i < count, i + 1 <= count];
      const paint = isLit ? color : readable(light, background, 3);
      if (icon) {
        const scale = `translate(${round(x)} ${round(y)}) scale(${round(side / icon.size)})`;
        // Thicker too: once printed in grey, the colour says little.
        const width = (isLit ? 2.4 : 1.2) * (icon.size / 24);
        return element(
          'g',
          {
            ...{ transform: scale, fill: 'none', stroke: paint, 'stroke-width': round(width) },
            ...{ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
            // In dashes: part of one.
            ...(isLit &&
              !isFull && { 'stroke-dasharray': [0.1, 4].map((n) => (n * icon.size) / 24).join(' ') }),
          },
          [...icon.nodes],
        );
      }
      const outline = 0.35;
      const [cx, cy, r] = [x + side / 2, y + side / 2, side / 2 - (isFull ? 0 : outline / 2)].map(round);
      const disc = element('circle', {
        ...{ cx, cy, r },
        ...(isFull ? { fill: paint } : { fill: background, stroke: paint, 'stroke-width': outline }),
      });
      if (isFull || !isLit) return [disc];
      return [
        disc,
        element('path', { d: `M${cx},${round(y)}A${r},${r},0,0,0,${cx},${round(y + side)}Z`, fill: paint }),
      ];
    }).flat();
    const first = top + rows * pitch + 0.6 * em;
    return {
      nodes: [
        ...signs,
        pen.write(0, first + 0.85 * large, told, { size, weight: 700 }),
        pen.write(0, first + 1.1 * large + ASCENT * em, rest),
      ],
    };
  };
}

/** Forms that tell a change, or the parts of a whole. */
export const TIME: Family = {
  'stacked-area': {
    ...{ name: 'Graphique en aires empilées', question: 'over-time', score: () => 0.6 },
    ...{ problems: stackProblems, draw: drawStack, describe: describeStack },
  },
  slope: {
    ...{ name: 'Graphique en pentes', question: 'over-time', score: () => 0.9 },
    ...{ problems: slopeProblems, draw: drawSlopes, describe: describeSlopes },
  },
  timeline: {
    ...{ name: 'Frise', question: 'over-time', score: () => 0.95 },
    problems: (input) => {
      if (input.result.grouping.kind !== 'time') return ['not-ordered'];
      const isShown = eventsOf(input).some(({ index }) => index >= 0);
      return isShown && input.result.points.length > 1 ? [] : ['not-enough-points'];
    },
    ...{ draw: drawTimeline, describe: describeTimeline },
  },
  waffle: {
    ...{ name: 'Gaufre', question: 'what-share', score: () => 0.75 },
    ...{ problems: waffleProblems, draw: drawWaffle, describe: describeWaffle },
  },
  pictograms: {
    ...{ name: 'Pictogrammes', question: 'what-share', score: () => 0.85, problems: pictogramProblems },
    draw: drawPictograms,
    describe: (input) => {
      const { name, exact, told } = toldOf(input);
      return `${name ? `${short(name)} : ${told}` : capital(told)}, exactement ${exact}.`;
    },
  },
};
