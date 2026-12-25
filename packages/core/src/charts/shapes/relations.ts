import { quantile } from 'd3-array';
import { contrastRatio, type DataPoint, type DataResult, type SvgNode } from '../../schema/index.ts';
import { tint } from '../../theme/colors.ts';
import {
  ASCENT,
  bar,
  clean,
  cross,
  crosses,
  element,
  hatch,
  legend,
  MIDDLE,
  max,
  namesOf,
  type Pen,
  round,
} from '../draw.ts';
import { formatNumber } from '../numbers.ts';
import { type Mark, marksOf, NONE, OTHERS, valuesOf } from '../points.ts';
import { axisOf, domainOf, drawLabels, labelRows } from '../scales.ts';
import type { Box, ChartInput, ChartProblem, Drawn, Family } from '../shape.ts';
import { axisUnder, byKey, count, GRID, isCropped, lineOf, note, quiet, safe, short, write } from './axes.ts';
import { notesOf, readingOf } from './reading.ts';

// Names at the left of rows. Null: they do not fit, or two of them would read the same.
function rowNames(pen: Pen, marks: readonly Mark[], share: number, row: number, highlight: string | null) {
  const { em, line } = pen;
  const weight = ({ key }: Mark) => (key === highlight ? 700 : 400);
  const width = Math.min(max(marks.map((mark) => pen.measure(mark.label, weight(mark)))), share * pen.width);
  const names = namesOf(
    marks.map(({ label }) => label),
    width,
    Math.min(2, Math.floor(row / line)),
    pen,
  );
  const draw = (top: number): SvgNode[] =>
    (names ?? []).flatMap((lines, i) => {
      const first = top + (i + 0.5) * row - ((lines.length - 1) * line) / 2 + MIDDLE * em;
      return lines.map((text, n) =>
        pen.write(0, first + n * line, text, { weight: weight(marks[i] as Mark) }),
      );
    });
  return names && { width, draw };
}

// ---- Box plot

type Spread = NonNullable<DataPoint['spread']>;
function spreadsOf({ points }: DataResult): Map<string, Spread> {
  return new Map(
    points.flatMap(({ key, spread, masked }) => {
      if (!spread || masked) return [];
      const { low, q1, median, q3, high } = spread;
      const steps = [low, q1, median, q3, high];
      // As in the schema, which nothing applies here.
      const rises = steps.every((step, i) => safe(step) !== null && step >= (steps[i - 1] ?? step));
      return rises ? [[key, spread] as const] : [];
    }),
  );
}
function boxPlot({ result, options }: ChartInput) {
  const spreads = spreadsOf(result);
  const highlight = options.highlight !== null && spreads.has(options.highlight) ? options.highlight : null;
  const marks = marksOf(result);
  const reading = readingOf(result);
  const values = [...spreads.values()].flatMap(({ low, high }) => [low, high]);
  // A group with too few values has no spread, and an empty one no value.
  const absent = marks.filter(({ key, masked }) => !masked && !spreads.has(key));
  return (pen: Pen): Drawn | null => {
    const { em, line, theme } = pen;
    const { muted, accent, background } = theme.colors;
    const gap = 0.8 * em;
    const names = (row: number) => rowNames(pen, marks, 0.36, row, highlight);
    const left = names(2 * line)?.width;
    if (left === undefined) return null;
    const under = axisUnder(pen, values, reading, { from: left + gap, to: pen.width });
    if (!under) return null;
    const notes = legend(pen, [
      note('Boîte : moitié centrale, trait : médiane'),
      note('Moustaches : 5ᵉ et 95ᵉ centiles'),
      ...notesOf(
        marks.filter(({ masked }) => masked),
        reading,
        false,
      ),
      ...(absent.length > 0 ? [{ mark: 'cross', label: 'Dispersion non disponible' } as const] : []),
      ...(isCropped(under.axis) ? [note('Axe ne partant pas de zéro')] : []),
    ]);
    if (!notes) return null;
    const top = notes.height;
    const row = Math.min((pen.height - 1.4 * line - top) / marks.length, 3.2 * line);
    const labels = row < line ? null : names(row);
    if (!labels) return null;
    const { at } = under;
    const bottom = top + row * marks.length;
    const thickness = Math.min(0.62 * row, 7);
    const [start, end] = [at(under.axis.low), at(under.axis.high)];
    const anchors = new Map<string, { x: number; y: number }>();
    const boxes: SvgNode[] = [];
    const hidden: Box[] = [];
    let missing = '';
    for (const [i, { key, masked }] of marks.entries()) {
      const middle = top + (i + 0.5) * row;
      const y = middle - thickness / 2;
      const spread = spreads.get(key);
      if (masked) hidden.push({ x: start, y, width: end - start, height: thickness });
      else if (!spread) missing += cross(start + 0.6 * em, middle, em);
      else {
        const lit = highlight === null || key === highlight;
        const color = !lit ? quiet(pen) : highlight === null ? (theme.series[0] as string) : accent;
        const [low, q1, median, q3, high] = [spread.low, spread.q1, spread.median, spread.q3, spread.high]
          .map(at)
          .map(round) as [number, number, number, number, number];
        const [cap, height] = [round(middle - thickness / 4), round(thickness / 2)];
        anchors.set(key, { x: median, y: middle });
        boxes.push(
          lineOf(
            `M${low},${round(middle)}H${q1}M${q3},${round(middle)}H${high}M${low},${cap}v${height}M${high},${cap}v${height}`,
            ...([color, theme.strokes.line] as const),
          ),
          element('rect', {
            ...bar({ x: q1, y, width: q3 - q1, height: thickness }, tint(color, background)).attributes,
            ...{ stroke: color, 'stroke-width': theme.strokes.line },
          }),
          lineOf(`M${median},${round(y)}v${round(thickness)}`, color, 0.8),
        );
      }
    }
    return {
      nodes: [
        ...notes.nodes,
        ...under.draw(top, bottom),
        ...(hidden.length > 0 ? [hatch(hidden, muted)] : []),
        ...boxes,
        ...(missing ? [crosses(missing, muted)] : []),
        ...labels.draw(top),
      ],
      ...{ plot: { x: start, y: top, width: end - start, height: bottom - top }, anchors },
      ...{ valueAt: at, along: 'x' },
    };
  };
}
function describeBoxes({ result }: ChartInput): string {
  const spreads = spreadsOf(result);
  const marks = marksOf(result);
  const shown = marks.flatMap(({ key, label }) => {
    const spread = spreads.get(key);
    return spread ? [{ label: clean(label, 40), spread }] : [];
  });
  const extent = ({ spread }: (typeof shown)[number]) => spread.q3 - spread.q1;
  const widest = shown.reduce((a, b) => (extent(b) > extent(a) ? b : a));
  const equal =
    shown.filter((one) => write(extent(one), result) === write(extent(widest), result)).length > 1;
  const { q1, q3 } = widest.spread;
  const masked = marks.filter((mark) => mark.masked).length;
  const absent = marks.length - masked - shown.length;
  const unit = short(result.unit);
  return [
    `Médianes${unit ? ` (${unit})` : ''} : ${shown.map(({ label, spread }) => `${label}, ${readingOf(result).format(spread.median)}`).join(' ; ')}.`,
    `Moitié centrale la plus étendue${equal ? ', à égalité' : ''} : ${widest.label}, de ${write(q1, result)} à ${write(q3, result)}.`,
    ...(masked ? [`${count(masked, 'valeur protégée', 'valeurs protégées')}.`] : []),
    ...(absent ? [`${count(absent, 'dispersion non disponible', 'dispersions non disponibles')}.`] : []),
  ].join(' ');
}

// ---- Two groupings: pyramid and matrix

type Line = Mark & { cells: (Mark | undefined)[] };
const SPLIT = { kind: 'dimension', dimension: 'split', name: '' } as const;
// The points, and for each of them its value in each series. A series without any value goes after the others, as
// its place would tell its size.
function gridOf(result: DataResult): { rows: Line[]; columns: Mark[] } {
  const series = result.series ?? [];
  const cells = new Map(series.map(({ key, points }) => [key, byKey(result, points)]));
  const columns = marksOf({
    ...result,
    grouping: result.split ?? SPLIT,
    points: series.map(({ key, label, points }) =>
      points.every(({ masked }) => masked)
        ? { key, label, value: null, masked: true }
        : { key, label, value: 0 },
    ),
  });
  const rows = marksOf(result).map((mark) => ({
    ...mark,
    cells: columns.map(({ key }) => cells.get(key)?.get(mark.key)),
  }));
  return { rows, columns };
}
const cellsOf = (rows: readonly Line[]): Mark[] => rows.flatMap(({ cells }) => cells.flatMap((c) => c ?? []));
const lacking = (marks: readonly Mark[]): ChartProblem[] => {
  if (valuesOf(marks).length > 0) return [];
  return [marks.some(({ masked }) => masked) ? 'all-masked' : 'not-enough-points'];
};
const countsOf = (marks: readonly Mark[]): string[] => {
  const masked = marks.filter((mark) => mark.masked).length;
  const missing = marks.filter((mark) => mark.value === null && !mark.masked).length;
  return [
    ...(masked ? [`${count(masked, 'valeur protégée', 'valeurs protégées')}.`] : []),
    ...(missing ? [`${count(missing, 'valeur non disponible', 'valeurs non disponibles')}.`] : []),
  ];
};

// "5–9 ans", "De 5 à moins de 10", "Moins de 5 ans", "65 et plus", "12 ans révolus": a range and its units. Null:
// anything else.
const NUMBER = String.raw`([-−]?\d+(?:\s\d{3})*(?:[.,]\d+)?)\s*([\p{L}%€]*?)`;
const RANGE = new RegExp(
  String.raw`^\s*(?:(moins de|avant|<)|(plus de|après|>)|(à partir de|≥)|de|entre)?\s*${NUMBER}(?:\s*(?:[-–—]|à|et)\s*(moins de|<)?\s*${NUMBER})?(?:\s*(?:inclus(?:es?)?|révolue?s?))?\s*(?:(\+|(?:et|ou) (?:plus|\+)|et au-delà)|((?:et|ou) moins))?\s*$`,
  'iu',
);
// "[0;5[ ans", as statistics write it: a bracket that turns its back leaves its end out. "[75;+∞[" has only one.
const END = String.raw`\s*(?:${NUMBER}|[-−+]?\s*∞)?\s*`;
const INTERVAL = new RegExp(String.raw`^\s*([[\](])${END}[;,]${END}([[\])])\s*(\p{L}*)\s*$`, 'iu');
// Numbers that do not measure: a postcode, "3e", "12-2020".
// ponytail: from 1 to 12, then a year, is always a month. "1–2000 €" is still read.
const NAMES = [
  /^\s*\d{5,}(?:\s+\p{L}+)?\s*$/u,
  /\d(?:e|è|ᵉ|er|ère|re|nde?|[eè]me)s?(?!\p{L})/iu,
  /^\s*(?:0?[1-9]|1[0-2])\s*[-–/]\s*(?:19|20)\d\d\s*$/,
];
// Both ends are included, except those of "moins de" and "plus de". `step`: between two numbers written like these.
type Range = { low: number; high: number; without: { low: boolean; high: boolean }; step: number };
function rangeOf(label: string): (Range & { units: string[] }) | null {
  const text = label
    .replace(/\s/g, ' ')
    .replace(/d['’](une? |(?=\d))/i, (_, one) => (one ? 'de 1 ' : 'de '))
    .replace(/^ *une? /i, '1 ')
    .replace(/^ *[-−–] ?de /i, 'moins de ')
    .replace(/^ *\+ ?de /i, 'plus de ')
    // Nobody is under zero years old.
    .replace(/^ *[-−–] ?(?=\d+ ?(?:ans?|mois|semaines?|jours?) *$)/i, 'moins de ');
  if (NAMES.some((name) => name.test(text))) return null;
  const [, open, start, unit1, end, unit2, close, unit3] = INTERVAL.exec(text) ?? [];
  const interval = (start || end) && {
    ...{ first: start || end, second: end || start, units: [unit1, unit2, unit3] },
    ...{ noLow: !start, noHigh: !end, without: { low: open !== '[', high: close !== ']' } },
  };
  const found = interval || wordsOf(text);
  if (!found) return null;
  const { first = '', second = '', noLow, noHigh, without } = found;
  const [from, to] = [first, second].map((one) =>
    Number(one.replaceAll(' ', '').replace('−', '-').replace(',', '.')),
  ) as [number, number];
  const units = found.units.flatMap((one) => one?.toLowerCase().replace(/s$/, '') || []);
  const isEmpty = !noLow && !noHigh && (to < from || (to === from && (without.low || without.high)));
  // "6 mois–2 ans" is read, for its units to be told.
  if (isEmpty && new Set(units).size < 2) return null;
  const decimals = [first, second].map((one) => one.split(/[.,]/)[1]?.length ?? 0);
  return {
    low: noLow ? Number.NEGATIVE_INFINITY : from,
    high: noHigh ? Number.POSITIVE_INFINITY : to,
    ...{ without, step: 10 ** -Math.max(...decimals), units },
  };
}
function wordsOf(text: string) {
  const found = RANGE.exec(text);
  if (!found) return null;
  const [, under, over, since, first, unit, below, second = first, other, more, less] = found;
  return {
    ...{ first, second, units: [unit, other] },
    ...{ noLow: Boolean(under || less), noHigh: Boolean(over || since || more) },
    without: { low: Boolean(over), high: Boolean(under || below) },
  };
}
type Slice = Line & Range;
function slicesOf(rows: readonly Line[]): Slice[] | 'unread-slices' | 'mixed-slices' {
  const named = rows.filter(({ key }) => key !== NONE);
  const units = new Set<string>();
  const slices = named.flatMap((row) => {
    const range = row.key === OTHERS ? null : rangeOf(row.label);
    for (const unit of range?.units ?? []) units.add(unit);
    return range ? [{ ...row, ...range }] : [];
  });
  if (slices.length === 0 || slices.length < named.length) return 'unread-slices';
  if (units.size > 1) return 'mixed-slices';
  // Not a number between two open ends, which their other ends then order.
  return slices.sort((a, b) => a.low - b.low || a.high - b.high);
}
// The length of a bar says nothing of the extent of its slice, nor of those that are not there.
function unevenOf(slices: readonly Slice[]): string[] {
  const finest = Math.min(...slices.map(({ step }) => step));
  const extents = slices
    .map(({ low, high, without }) => high - low - (Number(without.low) + Number(without.high)) * finest)
    .filter(Number.isFinite);
  let [missing, twice] = [false, false];
  // The one that goes the highest so far.
  let top = slices[0] as Slice;
  for (const slice of slices.slice(1)) {
    const step = Math.min(slice.step, top.step);
    const from = slice.low + (slice.without.low ? step : 0);
    const to = top.high - (top.without.high ? step : 0);
    if (from > to + 1.5 * step) missing = true;
    // "0–5" then "5–10" only share a limit.
    const isPoint = slice.low === slice.high || top.low === top.high;
    if (from < to + step / 2 && (slice.low !== top.high || isPoint)) twice = true;
    if (slice.high > top.high || (slice.high === top.high && top.without.high)) top = slice;
  }
  return [
    ...(extents.some((extent) => Math.abs(extent - (extents[0] ?? 0)) > 1e-6)
      ? ['Tranches d’étendues différentes']
      : []),
    ...(twice ? ['Tranches qui se chevauchent'] : []),
    ...(missing ? ['Tranches manquantes'] : []),
  ];
}
const unnamed = (rows: readonly Line[], columns: readonly Mark[], result: DataResult): string | null => {
  const row = rows.find(({ key }) => key === NONE);
  const said = row?.cells.map((cell, i) => {
    const value = cell?.masked ? 'donnée protégée' : cell?.value == null ? 'non disponible' : null;
    return `${short(columns[i]?.label ?? '')}, ${value ?? write(cell?.value ?? 0, result)}`;
  });
  return said ? `Non renseigné : ${said.join(' ; ')}` : null;
};
// Many bars are a single path: a document accepts a limited number of values.
const solid = (boxes: readonly Box[], fill: string): SvgNode[] => {
  if (boxes.length <= 20) return boxes.map((box) => bar(box, fill));
  const d = boxes.map(({ x, y, width, height }) => {
    const [w, h] = [round(width), round(height)];
    return `M${round(x)},${round(y)}h${w}v${h}h${round(-w)}Z`;
  });
  return [element('path', { d: d.join(''), fill })];
};
function pyramid({ result, options: { highlight } }: ChartInput) {
  const { rows, columns } = gridOf(result);
  // Not null: `problems` has seen to it.
  const slices = slicesOf(rows) as Slice[];
  const cells = cellsOf(slices);
  const reading = readingOf(result);
  const values = valuesOf(cells);
  const texts = values.map(reading.format);
  const none = unnamed(rows, columns, result);
  const sides = columns.map(({ label }) => label);
  return (pen: Pen): Drawn | null => {
    const { em, line, width, theme } = pen;
    const { muted, line: grid } = theme.colors;
    const notes = legend(pen, [...notesOf(cells, reading, false), ...unevenOf(slices).map(note)]);
    if (!notes || (none !== null && pen.measure(none) > width)) return null;
    const names = namesOf(
      slices.map(({ label }) => label),
      0.3 * width,
      ...([1, pen] as const),
    )?.map(([name = '']) => name);
    if (!names) return null;
    const center = max(names.map((name) => pen.measure(name, 700))) + 1.6 * em;
    const half = (width - center) / 2;
    const heads = namesOf(sides, half, 1, { ...pen, measure: (text) => pen.measure(text, 700) });
    const top = notes.height + 1.4 * line;
    const end = pen.height - (none === null ? 0 : 1.5 * line);
    const beside = max(texts.map((text) => pen.measure(text))) + 0.5 * em;
    const rowIn = (bottom: number) => Math.min((bottom - top) / slices.length, 2.4 * line);
    const direct = rowIn(end) >= line && half - beside >= 0.12 * width;
    const row = rowIn(direct ? end : end - 1.4 * line);
    if (!heads || row < 0.5) return null;
    // Smaller text rather than some of the names only, when there are few.
    if (row < line && slices.length <= 20 && !pen.cutMiddle) return null;
    // The last figure of the axis is centered on the end of the bars.
    const domain = domainOf(values, reading.unit);
    const axis = direct
      ? null
      : axisOf(pen, domain, reading.unit, half - beside / 2 - em, reading.format, true);
    const length = half - (axis ? axis.width / 2 : beside);
    // Zero is written on both sides of the names.
    if (length < 0.12 * width || (!direct && !axis) || (axis && axis.width > center)) return null;
    const high = axis?.high ?? domain.high;
    const bottom = top + row * slices.length;
    const thickness = 0.8 * row;
    const [inner, direction] = [[half, half + center] as const, [-1, 1] as const];
    const anchors = new Map<string, { x: number; y: number }>();
    const bars: [Box[], Box[]] = [[], []];
    const figures: SvgNode[] = [];
    const hidden: Box[] = [];
    let missing = '';
    for (const [i, { key, cells }] of slices.entries()) {
      const middle = bottom - (i + 0.5) * row;
      anchors.set(key, { x: width / 2, y: middle });
      for (const side of [0, 1] as const) {
        const { value = null, masked = false } = cells[side] ?? {};
        const span = masked ? length : ((value ?? 0) / high) * length;
        const box = {
          ...{ x: side === 0 ? half - span : half + center, y: middle - thickness / 2 },
          ...{ width: span, height: thickness },
        };
        const reach = inner[side] + direction[side] * (span + 0.3 * em);
        if (masked) hidden.push(box);
        else if (value === null)
          missing += cross(reach + direction[side] * 0.3 * em, middle, Math.min(em, 2 * row));
        else {
          bars[side].push(box);
          if (direct)
            figures.push(
              pen.write(
                reach,
                middle + MIDDLE * em,
                reading.format(value),
                side === 0 ? { anchor: 'end' } : {},
              ),
            );
        }
      }
    }
    const ticks = (axis?.ticks ?? []).flatMap(({ value, text }) =>
      ([0, 1] as const).map((side) => ({ text, x: inner[side] + direction[side] * (value / high) * length })),
    );
    // Some of the names are left out when there are more slices than lines.
    const step = [1, 2, 5, 10].find((n) => n * row >= line - 1e-9) ?? 10;
    return {
      nodes: [
        ...notes.nodes,
        ...heads.map(([name = ''], side) =>
          pen.write(inner[side as 0 | 1], notes.height + ASCENT * em, name, {
            weight: 700,
            ...(side === 0 && { anchor: 'end' }),
          }),
        ),
        ...(axis
          ? [
              lineOf(
                ticks.map(({ x }) => `M${round(x)},${round(top)}V${round(bottom)}`).join(''),
                ...([grid, GRID] as const),
              ),
            ]
          : []),
        ...ticks.map(({ x, text }) =>
          pen.write(x, bottom + (0.4 + ASCENT) * em, text, { anchor: 'middle', fill: muted }),
        ),
        ...(hidden.length > 0 ? [hatch(hidden, muted)] : []),
        ...bars.flatMap((boxes, side) => solid(boxes, theme.series[side] as string)),
        lineOf(
          inner.map((x) => `M${round(x)},${round(top)}V${round(bottom)}`).join(''),
          ...([muted, theme.strokes.line] as const),
        ),
        ...(missing ? [crosses(missing, muted)] : []),
        ...figures,
        ...names.flatMap((name, i) =>
          i % step === 0
            ? [
                pen.write(width / 2, bottom - (i + 0.5) * row + MIDDLE * em, name, {
                  anchor: 'middle',
                  ...(slices[i]?.key === highlight && { weight: 700 }),
                }),
              ]
            : [],
        ),
        ...(none === null ? [] : [pen.write(0, pen.height - 0.28 * line, none, { fill: muted })]),
      ],
      ...{ plot: { x: 0, y: top, width, height: bottom - top }, anchors },
    };
  };
}
function describePyramid({ result }: ChartInput): string {
  const { rows, columns } = gridOf(result);
  const slices = slicesOf(rows) as Slice[];
  const none = unnamed(rows, columns, result);
  return [
    `${count(slices.length, 'tranche', 'tranches')}.`,
    ...columns.flatMap(({ label }, side) => {
      const shown = slices.flatMap(({ label, cells }) => {
        const value = cells[side]?.value ?? null;
        return value === null ? [] : [{ label, value }];
      });
      const [first] = shown;
      if (!first) return [];
      const { label: slice, value } = shown.reduce((a, b) => (b.value > a.value ? b : a), first);
      const among = slices.some(({ cells }) => cells[side]?.masked) ? ' affiché' : '';
      const text = write(value, result);
      const equal = shown.filter((one) => write(one.value, result) === text).length > 1;
      return [`${short(label)} : maximum${among} ${text} (${short(slice)}${equal ? ', à égalité' : ''}).`];
    }),
    ...[...unevenOf(slices), ...(none === null ? [] : [none])].map((one) => `${one}.`),
    ...countsOf(cellsOf(slices)),
  ].join(' ');
}

// Time goes from left to right when it has room.
function matrixOf(result: DataResult): { rows: Line[]; columns: Mark[]; turned: boolean } {
  const { rows, columns } = gridOf(result);
  if (result.grouping.kind !== 'time' || result.split?.kind === 'time' || rows.length > 12)
    return { rows, columns, turned: false };
  const turned = columns.map((column, i) => ({ ...column, cells: rows.map(({ cells }) => cells[i]) }));
  return { rows: turned, columns: rows, turned: true };
}
// Limits between up to five classes of about the same number of values, each the lowest value of its class. They
// are rounded to two figures, of their own or of the range when values are close. No class is empty.
function limitsOf(values: readonly number[], unit: number, asRead: (value: number) => number): number[] {
  const limits: number[] = [];
  const range = Math.max(...values) - Math.min(...values);
  for (const share of [0.2, 0.4, 0.6, 0.8]) {
    const exact = quantile(values, share) ?? 0;
    const figures = Math.floor(Math.log10(Math.min(Math.abs(exact) || range, range) || 1)) - 1;
    const step = Math.max(unit, 10 ** figures);
    const limit = asRead(Math.round(exact / step) * step);
    const last = limits.at(-1) ?? Number.NEGATIVE_INFINITY;
    if (values.some((value) => value >= last && value < limit) && values.some((value) => value >= limit))
      limits.push(limit);
  }
  return limits;
}
const VOWEL = 'aeiouyà-æè-öù-ÿœ';
// Between two syllables: "Ir|ré|pa|rable".
const SYLLABLE = new RegExp(
  String.raw`(?<=\p{L}{2})(?<![bcdfgptv](?=[lrhn]))(?=[^\P{L}${VOWEL}][${VOWEL}]\p{L})`,
  'iu',
);
// A name in a narrow column, with words split by a hyphen. Null: more than three lines.
function hyphenated(name: string, width: number, { measure }: Pen): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const word of name.split(' '))
    for (const [i, part] of word.split(SYLLABLE).entries()) {
      const end = i === word.split(SYLLABLE).length - 1 ? '' : '-';
      const longer = line + (i === 0 && line ? ' ' : '') + part;
      if (measure(longer + end) <= width) line = longer;
      else {
        if (line) lines.push(i === 0 ? line : `${line}-`);
        if (measure(part + end) > width || lines.length > 2) return null;
        line = part;
      }
    }
  return [...lines, line];
}
// Names of columns, whole when possible. Null: they would say too little, smaller text may do better.
function columnNames(names: readonly string[], width: number, pen: Pen): string[][] | null {
  const plain = namesOf(names, width, 2, pen);
  const isCut = (lines: readonly string[], i: number) => lines.join(' ') !== names[i];
  if (plain && !plain.some(isCut)) return plain;
  const split = names.map((name, i) => {
    const lines = plain?.[i];
    return lines && !isCut(lines, i) ? lines : hyphenated(name, width, pen);
  });
  if (split.every((lines) => lines !== null)) return split;
  const poor = plain?.some((lines, i) => isCut(lines, i) && lines.join(' ').length < 10);
  return poor && !pen.cutMiddle ? null : plain;
}
function heatmap({ result, options: { highlight } }: ChartInput) {
  const { rows, columns, turned } = matrixOf(result);
  const cells = cellsOf(rows);
  const reading = readingOf(result);
  // Two values that read the same must have the same class.
  const asRead = (value: number) => Number(value.toFixed(result.decimals));
  const values = valuesOf(cells).map(asRead);
  const allLimits = limitsOf(values, reading.unit, asRead);
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const ordered =
    columns.every(({ key }) => /^\d{4}(-|$)/.test(key)) && (turned || result.split?.kind === 'time');
  const widest = (pen: Pen) => max(values.map((value) => pen.measure(reading.format(value))));
  return (pen: Pen): Drawn | null => {
    const { em, line, width, theme } = pen;
    const { muted, background, text } = theme.colors;
    const { sequential } = theme.palettes;
    const colorOf = (rank: number) =>
      sequential[limits.length === 0 ? 1 : Math.round((rank * 4) / limits.length)] as string;
    // Fewer classes, as a last resort: their key is shorter.
    const limits = pen.cutMiddle
      ? allLimits.filter((_, i) => i % 2 === 1 || allLimits.length === 1)
      : allLimits;
    const ends = [low, ...limits, high].map(reading.format);
    // "21 à 30": only whole values have a last one before the next limit. Beyond 1e15, one no longer counts.
    const spans =
      result.decimals > 0 || Math.max(-low, high) >= 1e15
        ? null
        : [low, ...limits].map((from, i) => {
            const to = i < limits.length ? (limits[i] as number) - 1 : high;
            const start = formatNumber(from, { decimals: 0, unit: '' });
            return from === to ? reading.format(from) : `${start} à ${reading.format(to)}`;
          });
    // The key: a single value; or the classes side by side, with their values under them, or their limits.
    const one = low === high;
    const widthOf = (texts: readonly string[]) => max(texts.map((text) => pen.measure(text))) + 0.8 * em;
    const named = spans !== null && spans.length * widthOf(spans) <= width ? spans : null;
    const [side, step] = [0.7 * em, widthOf(named ?? ends)];
    if (!named && (one ? 0.3 * em + step : (limits.length + 2) * step) > width) return null;
    const notes = legend(pen, [
      ...notesOf(cells, reading, false),
      ...(named || limits.length === 0 ? [] : [note('Borne basse incluse')]),
    ]);
    if (!notes) return null;
    const key = notes.height;
    const from = one || named ? 0 : pen.measure(ends[0] as string) / 2;
    const classes = Array.from({ length: limits.length + 1 }, (_, i) =>
      bar({ x: from + i * step, y: key + 0.22 * em, width: one ? side : step, height: side }, colorOf(i)),
    );
    const labels = one
      ? [pen.write(1.1 * em, key + ASCENT * em, ends[0] as string, { fill: muted })]
      : (named ?? ends).flatMap((label, i, all) =>
          // The last class may hold a single value, its limit.
          label === all[i - 1]
            ? []
            : pen.write(from + (named ? i + 0.5 : i) * step, key + side + (0.3 + ASCENT) * em, label, {
                anchor: 'middle',
                fill: muted,
              }),
        );
    const head = key + (one ? 0 : side + 0.3 * em) + 1.5 * line;

    const left = rowNames(pen, rows, 0.34, 2 * line, turned ? null : highlight)?.width;
    if (left === undefined) return null;
    const start = left + 0.8 * em;
    const across = (width - start) / columns.length;
    const middleOf = (column: number) => start + (column + 0.5) * across;
    const titles = ordered
      ? []
      : columnNames(
          columns.map(({ label }) => label),
          across - 0.4 * em,
          pen,
        );
    if (!titles) return null;
    const lines = ordered ? labelRows(columns) : max(titles.map(({ length }) => length));
    const top = head + lines * line + 0.3 * em;
    const row = Math.min((pen.height - top) / rows.length, 4 * line);
    const names = row < line ? null : rowNames(pen, rows, 0.34, row, turned ? null : highlight);
    if (!names || across < 0.8 * em) return null;

    const gap = 0.3;
    const written = widest(pen) + 0.5 * em <= across;
    const colored: SvgNode[] = [];
    const inks: SvgNode[] = [];
    const hidden: Box[] = [];
    let missing = '';
    for (const [i, { cells }] of rows.entries())
      for (const [j, cell] of cells.entries()) {
        const box = {
          ...{ x: start + j * across + gap / 2, y: top + i * row + gap / 2 },
          ...{ width: across - gap, height: row - gap },
        };
        const middle = top + (i + 0.5) * row;
        if (cell?.masked) hidden.push(box);
        else if (cell?.value == null) missing += cross(middleOf(j), middle, em);
        else {
          const value = asRead(cell.value);
          const fill = colorOf(limits.filter((limit) => value >= limit).length);
          colored.push(bar(box, fill));
          const light = contrastRatio(background, fill) >= contrastRatio(text, fill);
          if (written)
            inks.push(
              pen.write(middleOf(j), middle + MIDDLE * em, reading.format(cell.value), {
                anchor: 'middle',
                ...(light && { fill: background }),
              }),
            );
        }
      }
    const bottom = top + row * rows.length;
    const anchors = new Map(
      (turned ? columns : rows).map(({ key }, i) => [
        key,
        turned
          ? { x: middleOf(i), y: (top + bottom) / 2 }
          : { x: (start + width) / 2, y: top + (i + 0.5) * row },
      ]),
    );
    return {
      nodes: [
        ...[...notes.nodes, ...classes, ...labels],
        ...(ordered
          ? drawLabels(pen, columns, middleOf, head)
          : titles.flatMap((title, j) =>
              title.map((name, n) =>
                // Close to its column, whatever the number of its lines.
                pen.write(middleOf(j), head + (lines - title.length + n) * line + ASCENT * em, name, {
                  anchor: 'middle',
                }),
              ),
            )),
        ...colored,
        ...(hidden.length > 0 ? [hatch(hidden, muted)] : []),
        ...(missing ? [crosses(missing, muted)] : []),
        ...[...inks, ...names.draw(top)],
      ],
      ...{ plot: { x: start, y: top, width: width - start, height: bottom - top }, anchors },
    };
  };
}
function describeMatrix({ result }: ChartInput): string {
  const { rows, columns } = matrixOf(result);
  const cells = cellsOf(rows);
  const places = rows.flatMap((row) =>
    row.cells.flatMap((cell, i) =>
      cell?.value == null
        ? []
        : [{ value: cell.value, name: `${short(row.label)}, ${short(columns[i]?.label ?? '')}` }],
    ),
  );
  const among = cells.some(({ masked }) => masked) ? ' affiché' : '';
  const say = (word: string, better: (a: number, b: number) => boolean) => {
    const best = places.reduce((a, b) => (better(b.value, a.value) ? b : a));
    const text = write(best.value, result);
    const equal = places.filter(({ value }) => write(value, result) === text).length > 1;
    return `${word}${among} : ${text} (${best.name}${equal ? ', à égalité' : ''}).`;
  };
  return [
    `${count(rows.length, 'ligne', 'lignes')} et ${count(columns.length, 'colonne', 'colonnes')}.`,
    say('Maximum', (a, b) => a > b),
    say('Minimum', (a, b) => a < b),
    ...countsOf(cells),
  ].join(' ');
}

export const RELATIONS: Family = {
  'box-plot': {
    ...{ name: 'Boîtes à moustaches', question: 'how-spread', score: () => 0.8 },
    problems: ({ result }) => {
      if (marksOf(result).length > 12) return ['too-many-points'];
      return spreadsOf(result).size === 0 ? ['needs-spread'] : [];
    },
    ...{ draw: boxPlot, describe: describeBoxes },
  },
  pyramid: {
    ...{ name: 'Pyramide', question: 'how-spread', score: () => 0.9 },
    problems: ({ result }) => {
      const { grouping, series } = result;
      // Nothing came of the second grouping, or there is no group at all.
      if (series?.length === 0 || grouping.kind === 'none') return ['needs-series'];
      const slices = grouping.kind === 'dimension' ? slicesOf(gridOf(result).rows) : 'unread-slices';
      if (typeof slices === 'string') return [slices];
      if (series?.length !== 2) return ['needs-series'];
      const cells = cellsOf(slices);
      return valuesOf(cells).some((value) => value < 0) ? ['negative-values'] : lacking(cells);
    },
    ...{ draw: pyramid, describe: describePyramid },
  },
  heatmap: {
    ...{ name: 'Carte de chaleur', question: 'related' },
    score: ({ result: { grouping, split } }) =>
      grouping.kind === 'time' || split?.kind === 'time' ? 0.75 : 0.5,
    problems: ({ result }) => {
      if ((result.series?.length ?? 0) < 2) return ['needs-series'];
      const { rows, columns } = matrixOf(result);
      if (rows.length > 20 || columns.length > 12) return ['too-many-points'];
      return rows.length < 2 || columns.length < 2 ? ['not-enough-points'] : lacking(cellsOf(rows));
    },
    ...{ draw: heatmap, describe: describeMatrix },
  },
};
