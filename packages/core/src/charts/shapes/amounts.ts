import type { DataResult, SvgNode } from '../../schema/index.ts';
import { readable } from '../../theme/colors.ts';
import {
  ASCENT,
  bar,
  clean,
  cross,
  crosses,
  element,
  HOLLOW,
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
import { formatTarget, HALO, isTooLarge, onPage } from '../figures.ts';
import { formatNumber, formatRange } from '../numbers.ts';
import { type Mark, marksOf, NONE, OTHERS, PROTECTED, valuesOf } from '../points.ts';
import { domainOf } from '../scales.ts';
import type { Box, ChartInput, ChartProblem, Drawn, Family } from '../shape.ts';
import { notesOf, type Reading, readingOf } from './reading.ts';

const isOwn = ({ key }: Mark) => key !== NONE && key !== OTHERS;

type Look = { colorOf(key: string): string; weightOf(key: string): 400 | 700; plain: string };
// One group in the accent colour and in bold, or all of them alike.
function lookOf({ theme }: Pen, { options }: ChartInput, marks: readonly Mark[]): Look {
  const chosen = marks.some(({ key }) => key === options.highlight) ? options.highlight : null;
  const color = chosen === null ? (theme.series[0] as string) : (theme.neutrals[3] as string);
  const [plain, accent] = [onPage(theme, color), onPage(theme, theme.colors.accent)];
  return {
    plain,
    colorOf: (key) => (key === chosen ? accent : plain),
    weightOf: (key) => (key === chosen ? 700 : 400),
  };
}

type Side = 'left' | 'right';
type Rows = {
  x(value: number): number;
  y(index: number): number;
  row: number;
  plot: Box;
  weightOf: Look['weightOf'];
  // Under the marks: names, and what has no value.
  nodes: SvgNode[];
};
type RowOptions = {
  top: number;
  // All that must be inside the scale.
  values: readonly number[];
  unit: number;
  // Taken on the left of the names, and on each side of the scale.
  before?: number;
  left: number;
  right: number;
  thickness(row: number): number;
  // Not given: the marks that are masked, or without a value.
  masked?: (index: number) => boolean;
  missing?: (index: number) => boolean;
};
// One group in each row: its name, then a scale that holds zero. Null: a name does not fit, or too small.
function rowsOf(pen: Pen, marks: readonly Mark[], look: Look, options: RowOptions): Rows | null {
  const { em, line, width, height, theme } = pen;
  const { top, before = 0 } = options;
  const row = Math.min((height - top) / marks.length, 2.4 * line);
  if (row < line) return null;
  const weight = max(marks.map(({ key }) => look.weightOf(key))) as 400 | 700;
  const measure = (text: string) => pen.measure(text, weight);
  const labels = marks.map(({ label }) => label);
  const nameWidth = Math.min(max(labels.map(measure)), 0.42 * width, 0.55 * width - before);
  if (nameWidth < 2 * em && nameWidth < max(labels.map(measure))) return null;
  const names = namesOf(labels, nameWidth, Math.min(2, Math.floor(row / line)), { ...pen, measure });
  if (!names) return null;
  const left = before + nameWidth + 0.8 * em + options.left;
  const length = width - left - options.right;
  if (length < 0.2 * width) return null;
  const { low, high } = domainOf(options.values, options.unit);
  const x = (value: number) => left + ((value - low) / (high - low)) * length;
  const y = (index: number) => top + (index + 0.5) * row;
  const { muted } = theme.colors;
  const { masked = (i) => !!marks[i]?.masked, missing = (i) => marks[i]?.value === null } = options;
  const thickness = options.thickness(row);
  const hidden = marks.flatMap((_, i) =>
    masked(i) ? [{ x: left, y: y(i) - thickness / 2, width: length, height: thickness }] : [],
  );
  const lost = marks.flatMap((_, i) => (missing(i) && !masked(i) ? [cross(x(0) + 0.6 * em, y(i), em)] : []));
  const bottom = top + row * marks.length;
  return {
    ...{ x, y, row, weightOf: look.weightOf },
    plot: { x: left, y: top, width: length, height: bottom - top },
    nodes: [
      ...names.flatMap((lines, i) =>
        lines.map((text, at) =>
          pen.write(before, y(i) + (at - (lines.length - 1) / 2) * line + MIDDLE * em, text, {
            ...boldOf(look, marks[i]),
          }),
        ),
      ),
      ...(hidden.length > 0 ? [hatch(hidden, muted)] : []),
      ...(lost.length > 0 ? [crosses(lost.join(''), muted)] : []),
      vertical(x(0), top, bottom, muted, theme.strokes.line),
    ],
  };
}
const boldOf = (look: Pick<Look, 'weightOf'>, mark: Mark | undefined) =>
  mark && look.weightOf(mark.key) === 700 ? { weight: 700 as const } : {};
const stroke = (d: string, color: string, width: number) =>
  element('path', { d, fill: 'none', stroke: color, 'stroke-width': width });
const vertical = (x: number, from: number, to: number, color: string, width: number) =>
  stroke(`M${round(x)},${round(from)}V${round(to)}`, color, width);
// A line that crosses marks of any colour stays apart from them.
const marker = ({ theme }: Pen, x: number, from: number, to: number) => {
  const { strokes, colors } = theme;
  return [
    vertical(x, from, to, colors.background, round(strokes.accent + 2 * HALO)),
    vertical(x, from, to, colors.text, strokes.accent),
  ];
};
const valueBeside = (
  pen: Pen,
  { y, weightOf }: Rows,
  index: number,
  mark: Mark,
  text: string,
  at: { x: number; side: Side; fill?: string },
) =>
  pen.write(at.x + (at.side === 'left' ? -0.4 : 0.4) * pen.em, y(index) + MIDDLE * pen.em, text, {
    ...boldOf({ weightOf }, mark),
    ...(at.side === 'left' ? { anchor: 'end' as const } : {}),
    ...(at.fill ? { fill: at.fill } : {}),
  });
const drawnOf = (rows: Rows, marks: readonly Mark[], nodes: SvgNode[]): Drawn => ({
  nodes,
  plot: rows.plot,
  anchors: new Map(
    marks.flatMap(({ key, value }, i) => (value === null ? [] : [[key, { x: rows.x(value), y: rows.y(i) }]])),
  ),
  valueAt: rows.x,
  along: 'x',
});
// The figures may be in bold.
const widest = (pen: Pen, texts: readonly string[]) => max(texts.map((text) => pen.measure(text, 700)));
const radiusIn = (row: number, em: number) => Math.min(0.32 * row, 0.42 * em, 2);
const thicknessIn = (row: number) => Math.min(0.62 * row, 9);

function lollipop(pen: Pen, input: ChartInput, marks: readonly Mark[], reading: Reading): Drawn | null {
  const { em, line } = pen;
  const notes = legend(pen, notesOf(marks, reading, false));
  if (!notes) return null;
  const look = lookOf(pen, input, marks);
  const values = valuesOf(marks);
  const radius = radiusIn(Math.min((pen.height - notes.height) / marks.length, 2.4 * line), em);
  const room = widest(pen, values.map(reading.format)) + radius + 0.4 * em;
  const rows = rowsOf(pen, marks, look, {
    ...{ top: notes.height, values, unit: reading.unit, thickness: () => 2 * radius },
    ...{ left: values.some((value) => value < 0) ? room : radius, right: room },
  });
  if (!rows) return null;
  const nodes = marks.flatMap((mark, i) => {
    if (mark.value === null) return [];
    const [x, y, color] = [rows.x(mark.value), rows.y(i), look.colorOf(mark.key)];
    const side = mark.value < 0 ? 'left' : 'right';
    return [
      stroke(`M${round(rows.x(0))},${round(y)}H${round(x)}`, color, pen.theme.strokes.accent),
      element('circle', { cx: round(x), cy: round(y), r: round(radius), fill: color }),
      valueBeside(pen, rows, i, mark, reading.format(mark.value), {
        ...{ x: x + (side === 'left' ? -radius : radius), side },
      }),
    ];
  });
  return drawnOf(rows, marks, [...notes.nodes, ...rows.nodes, ...nodes]);
}

// `previous`: the second value of each group, wherever it comes from.
type Pair = {
  // `folded`: its second value is somewhere inside « Autres ».
  marks: (Mark & { previousMasked: boolean; folded: boolean })[];
  names: [string, string];
  // « Autres » is left out: in two indicators, it is not made of the same groups.
  without: boolean;
  format(value: number): string;
};
const sameUnit = (a: DataResult, b: DataResult | null | undefined): b is DataResult => b?.unit === a.unit;
const groupedBy = ({ grouping }: DataResult) =>
  grouping.kind === 'dimension' ? grouping.dimension : grouping.kind === 'time' ? grouping.unit : '';
// By their periods, or else by a number. Cut before what tells them apart.
function namesOfPair(first: DataResult, second: DataResult): Pair['names'] {
  const [a, b] = [clean(first.name, 80) || 'Premier', clean(second.name, 80) || 'Second'];
  if (a !== b) return [a, b];
  const [from, to] = [first, second].map(({ period }) => period && formatRange(period));
  return from && to && from !== to ? [`${a}, ${from}`, `${b}, ${to}`] : [`${a} (1)`, `${b} (2)`];
}
function pairOf({ result, others }: ChartInput): Pair | ChartProblem {
  const [marks, reading] = [marksOf(result), readingOf(result)];
  const hidden = new Set(result.points.flatMap(({ key, previousMasked }) => (previousMasked ? key : [])));
  const compared = marks.map((mark) => ({
    ...mark,
    previousMasked: hidden.has(mark.key),
    folded: false,
  }));
  if (result.compare !== 'none' && compared.some(({ previous }) => previous !== null))
    return {
      ...{ marks: compared, names: ['Période affichée', reading.compared] },
      ...{ format: reading.format, without: false },
    };
  const [second] = others;
  if (!sameUnit(result, second)) return hidden.size > 0 ? 'masked-values' : 'needs-two-measures';
  if (second.grouping.kind !== result.grouping.kind || groupedBy(second) !== groupedBy(result))
    return 'needs-two-measures';
  if (second.totalMasked) return 'masked-values';
  const found = new Map(marksOf(second).map((mark) => [mark.key, mark]));
  const isFolding = found.has(OTHERS);
  const paired = marks
    .filter(({ key }) => key !== OTHERS)
    .map((mark) => {
      const other = found.get(mark.key);
      return {
        ...{ ...mark, previous: other?.value ?? null, previousMasked: other?.masked ?? false },
        folded: isFolding && !other,
      };
    });
  if (paired.every(({ previous }) => previous === null))
    return paired.some(({ previousMasked }) => previousMasked) ? 'masked-values' : 'needs-two-measures';
  if (paired.some(({ previous }) => isTooLarge(previous))) return 'too-large';
  return {
    ...{ marks: paired, names: namesOfPair(result, second), format: readingOf(second).format },
    without: isFolding || paired.length < marks.length,
  };
}
function dumbbell(pen: Pen, input: ChartInput, pair: Pair, reading: Reading): Drawn | null {
  const { em, line, theme } = pen;
  const { marks } = pair;
  const { muted, background } = theme.colors;
  const look = lookOf(pen, input, marks);
  const names = namesOf(pair.names, pen.width - 1.1 * em, 1, pen);
  if (!names) return null;
  // For the notes, a group lacks a value as soon as one of the two is not there.
  const noted = marks.map((mark) => ({
    ...mark,
    masked: mark.masked || mark.previousMasked,
    value: mark.previous === null && !mark.folded ? null : mark.value,
  }));
  const notes = notesOf(noted, reading, false);
  const two = names.map(([label = ''], i): LegendItem => ({ mark: i === 0 ? 'solid' : 'hollow', label }));
  notes.splice(reading.unitName ? 1 : 0, 0, ...two);
  if (pair.without) {
    const isFolded = marks.some(({ folded, value }) => folded && value !== null);
    const label = isFolded ? 'Sans cercle : dans « Autres »' : '« Autres » : non comparé';
    notes.push({ mark: 'none', label });
  }
  const key = legend({ ...pen, theme: { ...theme, series: [look.plain] } }, notes);
  if (!key) return null;
  const texts = marks.map(({ value, previous }) => [
    value === null ? '' : reading.format(value),
    previous === null ? '' : pair.format(previous),
  ]);
  const radius = 1.2 * radiusIn(Math.min((pen.height - key.height) / marks.length, 2.4 * line), em);
  const room = widest(pen, texts.flat()) + radius + 0.4 * em;
  const lone = ({ value, previous }: Mark) => value === null && previous === null;
  // What stands for a value that is not there: at the end of the row, as on the scale it would have a value.
  const isMissing = ({ value, previous, masked, previousMasked, folded }: Pair['marks'][number]) =>
    (value === null && !masked) || (previous === null && !masked && !previousMasked && !folded);
  const isHidden = (mark: Pair['marks'][number]) => !lone(mark) && (mark.masked || mark.previousMasked);
  const aside = marks.some((mark) => isMissing(mark) || isHidden(mark)) ? 1.4 * em : 0;
  const rows = rowsOf(pen, marks, look, {
    ...{ top: key.height, unit: reading.unit, thickness: () => 2 * radius, left: room, right: room + aside },
    values: marks.flatMap(({ value, previous }) => [value ?? [], previous ?? []].flat()),
    masked: (i) => {
      const mark = marks[i] as Pair['marks'][number];
      return lone(mark) && (mark.masked || mark.previousMasked);
    },
    missing: () => false,
  });
  if (!rows) return null;
  const nodes = marks.flatMap((mark, i): SvgNode[] => {
    const { value, previous } = mark;
    const [y, color] = [rows.y(i), look.colorOf(mark.key)];
    const side = 0.8 * em;
    const box = { x: pen.width - side, y: y - side / 2, width: side, height: side };
    const instead = isHidden(mark)
      ? [hatch([box], muted)]
      : isMissing(mark)
        ? [crosses(cross(pen.width - side / 2, y, em), muted)]
        : [];
    if (lone(mark)) return instead;
    const [now, before] = [value, previous].map((one) => (one === null ? null : rows.x(one)));
    const [text = '', old = ''] = texts[i] ?? [];
    const drawn: SvgNode[] = instead;
    const known = [now, before].filter((x) => x != null);
    if (known.length === 2) {
      const d = `M${round(Math.min(...known))},${round(y)}H${round(Math.max(...known))}`;
      drawn.push(stroke(d, color, theme.strokes.accent));
    }
    // The old one is under the other, and wider: equal, they still both show.
    if (before != null) {
      const r = round(radius - HOLLOW / 2);
      const place = { cx: round(before), cy: round(y), r, fill: background };
      drawn.push(element('circle', { ...place, stroke: color, 'stroke-width': HOLLOW }));
    }
    if (now != null)
      drawn.push(
        element('circle', {
          cx: round(now),
          cy: round(y),
          r: round(Math.max(radius - 0.5, 0.6 * radius)),
          fill: color,
        }),
      );
    const write = (x: number, side: Side, isNow: boolean) =>
      valueBeside(pen, rows, i, mark, isNow ? text : old, {
        ...{ x: x + (side === 'left' ? -radius : radius), side },
        ...(isNow ? {} : { fill: muted }),
      });
    if (now != null && before != null) {
      const first = now < before;
      return [
        ...drawn,
        write(now, first ? 'left' : 'right', true),
        write(before, first ? 'right' : 'left', false),
      ];
    }
    const x = known[0] as number;
    return [...drawn, write(x, 'right', now != null)];
  });
  return drawnOf(rows, marks, [...key.nodes, ...rows.nodes, ...nodes]);
}

type Ranked = { mark: Mark; rank: number | null; tied: boolean };
// Those that read the same have the same rank. No rank for what is not a group, or has no value to show.
function ranksOf(marks: readonly Mark[], { format }: Reading): Ranked[] {
  const isRanked = (mark: Mark) => isOwn(mark) && mark.value !== null;
  const sorted = marks.filter(isRanked).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const texts = sorted.map(({ value }) => format(value ?? 0));
  return [
    ...sorted.map((mark, i) => ({
      mark,
      rank: texts.indexOf(texts[i] as string) + 1,
      tied: texts.filter((text) => text === texts[i]).length > 1,
    })),
    ...marks.filter((mark) => !isRanked(mark)).map((mark) => ({ mark, rank: null, tied: false })),
  ];
}
// The place of a protected value is not known, so that of the others is not among all.
const AMONG = 'Rangs parmi les valeurs affichées';
const isPartial = (marks: readonly Mark[]) => marks.some(({ masked }) => masked);
function ranking(pen: Pen, input: ChartInput, ranked: readonly Ranked[], reading: Reading): Drawn | null {
  const { em, theme } = pen;
  const marks = ranked.map(({ mark }) => mark);
  const items = notesOf(marks, reading, false);
  if (isPartial(marks)) items.push({ mark: 'none', label: AMONG });
  const notes = legend(pen, items);
  if (!notes) return null;
  const look = lookOf(pen, input, marks);
  const values = valuesOf(marks);
  const numbers = widest(
    pen,
    ranked.map(({ rank }) => `${rank ?? ''}`),
  );
  const side = 1.3 * em;
  const { icon } = input;
  const before = numbers + 0.7 * em + (icon ? side + 0.5 * em : 0);
  const room = widest(pen, values.map(reading.format)) + 0.4 * em;
  const rows = rowsOf(pen, marks, look, {
    ...{ top: notes.height, values, unit: reading.unit, thickness: thicknessIn, before },
    ...{ left: values.some((value) => value < 0) ? room : 0, right: room },
  });
  if (!rows) return null;
  const height = thicknessIn(rows.row);
  const nodes = ranked.flatMap(({ mark, rank }, i): SvgNode[] => {
    const y = rows.y(i);
    const drawn: SvgNode[] = [];
    if (rank !== null) {
      drawn.push(pen.write(numbers, y + MIDDLE * em, `${rank}`, { weight: 700, anchor: 'end' }));
      if (icon) {
        const scale = side / icon.size;
        const place = `translate(${round(numbers + 0.7 * em)} ${round(y - side / 2)})`;
        drawn.push(
          element(
            'g',
            {
              transform: `${place} scale(${round(scale)})`,
              ...{ fill: 'none', stroke: onPage(theme, theme.colors.primary) },
              'stroke-width': round(icon.size * theme.iconStroke),
              ...{ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
            },
            [...icon.nodes],
          ),
        );
      }
    }
    if (mark.value === null) return drawn;
    const [zero, x] = [rows.x(0), rows.x(mark.value)];
    const box = { x: Math.min(zero, x), y: y - height / 2, width: Math.abs(x - zero), height };
    return [
      ...drawn,
      bar(box, look.colorOf(mark.key)),
      valueBeside(pen, rows, i, mark, reading.format(mark.value), {
        x,
        side: mark.value < 0 ? 'left' : 'right',
      }),
    ];
  });
  return drawnOf(rows, marks, [...notes.nodes, ...rows.nodes, ...nodes]);
}

// What the values are compared with.
type Level = { name: string; value: number; text: string };
// The name of the reference is that of its result, unless it only repeats the indicator.
function referenceOf({ result, reference }: ChartInput): Level | ChartProblem {
  if (!sameUnit(result, reference)) return 'needs-reference';
  if (reference.totalMasked) return 'masked-values';
  if (reference.total === null) return 'needs-reference';
  if (isTooLarge(reference.total)) return 'too-large';
  const own = clean(reference.name, 80);
  return {
    name: own && own !== clean(result.name, 80) ? own : 'Référence',
    value: reference.total,
    text: readingOf(reference).format(reference.total),
  };
}
// A sum beside its parts: the only one that is protected is what is left, and several are nothing when nothing is.
function isGivenAway({ result, reference }: ChartInput): boolean {
  if (result.additivity !== 'sum' || reference?.total == null) return false;
  const marks = marksOf(result);
  const hidden = marks.filter(({ masked }) => masked).length;
  const sum = valuesOf(marks).reduce((a, b) => a + b, 0);
  // Any reference may be the whole: nothing here says which one is.
  return hidden === 1 || (hidden > 1 && Math.abs(reference.total - sum) <= 1e-9 * Math.abs(sum));
}
function levelOf(input: ChartInput): Level | ChartProblem {
  const { target } = input.options;
  if (isTooLarge(input.result.total) || isTooLarge(target?.value)) return 'too-large';
  if (!target) return referenceOf(input);
  const text = formatTarget(target.value, input.result);
  return { name: clean(target.label) || 'Objectif', value: target.value, text };
}
const nameLevel = (pen: Pen, { name, text }: Level, width: number) => {
  const end = ` : ${text}`;
  return `${shorten(name, width - pen.measure(end), pen.measure)}${end}`;
};
// Centred on `x`, as far as the frame lets it.
const centred = (pen: Pen, x: number, baseline: number, text: string) => {
  const half = pen.measure(text) / 2;
  return pen.write(Math.min(Math.max(x, half), pen.width - half), baseline, text, { anchor: 'middle' });
};

function referenceBar(
  pen: Pen,
  input: ChartInput,
  marks: readonly Mark[],
  reading: Reading,
  level: Level,
): Drawn | null {
  const { em, line, width } = pen;
  const notes = legend(pen, notesOf(marks, reading, false));
  const name = nameLevel(pen, level, width);
  if (!notes || pen.measure(name) > width) return null;
  const look = lookOf(pen, input, marks);
  const values = valuesOf(marks);
  // In a column: beside the bars, the line would cross them.
  const room = widest(pen, values.map(reading.format)) + em;
  const top = notes.height + line + 0.5 * em;
  const rows = rowsOf(pen, marks, look, {
    ...{ top, unit: reading.unit, thickness: thicknessIn, left: 0, right: room },
    values: [...values, level.value],
  });
  if (!rows) return null;
  const height = thicknessIn(rows.row);
  const nodes = marks.flatMap((mark, i): SvgNode[] => {
    if (mark.value === null) return [];
    const [zero, x] = [rows.x(0), rows.x(mark.value)];
    const box = { x: Math.min(zero, x), y: rows.y(i) - height / 2, width: Math.abs(x - zero), height };
    return [
      bar(box, look.colorOf(mark.key)),
      pen.write(width, rows.y(i) + MIDDLE * em, reading.format(mark.value), {
        ...{ anchor: 'end', ...boldOf(look, mark) },
      }),
    ];
  });
  const x = rows.x(level.value);
  return drawnOf(rows, marks, [
    ...[...notes.nodes, ...rows.nodes, ...nodes],
    ...marker(pen, x, top - 0.3 * em, rows.plot.y + rows.plot.height),
    centred(pen, x, notes.height + ASCENT * em, name),
  ]);
}

function bullet(pen: Pen, input: ChartInput, level: Level): Drawn | null {
  const { em, line, width, height, size, theme } = pen;
  const { result, options } = input;
  const { decimals } = result;
  // Not null: `problems` has seen to it.
  const total = result.total as number;
  const unit = clean(result.unit, 60);
  const written = formatNumber(total, { decimals, unit });
  const isWhole = pen.measure(written, 700) <= width;
  const value = isWhole ? written : formatNumber(total, { decimals, unit: '' });
  const name = nameLevel(pen, level, width);
  if (pen.measure(value, 700) > width || pen.measure(name) > width) return null;
  const scale = [2, 1.6, 1.3, 1].find((by) => pen.measure(value, 700, by * size) <= width) ?? 1;

  const thickness = Math.min(Math.max(0.16 * height, 1.4 * em), 10);
  const least = scale * line + 0.3 * em + thickness + 0.4 * em + line;
  const what = options.target ? 'de l’objectif' : 'de la référence';
  const about = [
    ...(isWhole ? [] : [`Unité : ${unit}.`]),
    // They are where a half and the whole of it are, whatever its sense.
    ...(level.value > 0 ? [`Bandes : la moitié, puis la totalité ${what}.`] : []),
  ].join(' ');
  const notes = about === '' ? [] : wrap(about, width, 2, pen.measure);
  const whole = least + 0.3 * em + notes.length * line;
  // Without its unit, a value says nothing: that note may not go.
  const kept = whole <= height && !notes.some((text) => text.endsWith('…'));
  if (least > height || (!kept && !isWhole)) return null;

  const domain = domainOf([total, level.value], 10 ** -decimals);
  const { low } = domain;
  const high = Math.max(domain.high, 1.25 * level.value);
  const x = (at: number) => ((at - low) / (high - low)) * width;
  const top = (height - (kept ? whole : least)) / 2 + scale * line + 0.3 * em;
  const ends = level.value > 0 ? [level.value / 2, level.value, high] : [high];
  // The darkest is the farthest from the goal.
  const tones = theme.neutrals.slice(0, ends.length).reverse();
  const bands = ends.map((end, i) => {
    const from = i === 0 ? 0 : x(ends[i - 1] as number);
    return bar({ x: from, y: top, width: x(end) - from, height: thickness }, tones[i] as string);
  });
  const color = onPage(
    theme,
    tones.reduce((ink, tone) => readable(ink, tone, 3), theme.series[0] as string),
  );
  const [zero, end] = [x(0), x(total)];
  const inside = { x: Math.min(zero, end), y: top + 0.3 * thickness, width: Math.abs(end - zero) };
  const { line: edge } = theme.strokes;
  const [near, far, up, down] = [edge / 2, width - edge / 2, top + edge / 2, top + thickness - edge / 2].map(
    round,
  );
  const { muted } = theme.colors;
  const below = top + thickness + 0.4 * em;
  return {
    nodes: [
      pen.write(0, top - 0.3 * em - scale * line + ASCENT * scale * em, value, {
        ...{ size: scale * size, weight: 700 },
      }),
      ...bands,
      stroke(`M${near},${up}H${far}V${down}H${near}Z`, muted, edge),
      bar({ ...inside, height: 0.4 * thickness }, color),
      ...(low < 0 ? [vertical(zero, top, top + thickness, muted, theme.strokes.line)] : []),
      ...marker(pen, Math.min(Math.max(x(level.value), HALO), width - HALO), top, top + thickness),
      centred(pen, x(level.value), below + ASCENT * em, name),
      ...(kept ? notes : []).map((text, i) =>
        pen.write(0, below + line + 0.3 * em + i * line + ASCENT * em, text, { fill: muted }),
      ),
    ],
    plot: { x: 0, y: top, width, height: thickness },
    valueAt: x,
    along: 'x',
  };
}

// In a sentence: beyond, a list would be longer than what a text alternative holds.
const MANY = 10;
const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
function listed(items: readonly string[], most = MANY): string {
  const rest = items.length - most;
  const more = rest > 0 ? ` ; et ${count(rest, 'autre', 'autres')}` : '';
  return `${items.slice(0, most).join(' ; ')}${more}`;
}
const nameOf = ({ label }: Mark) => clean(label, 60);
// What is not a group with a value: always said apart.
function restOf(marks: readonly Mark[], { format }: Reading): string[] {
  const masked = marks.filter((mark) => mark.masked).length;
  const missing = marks.filter((mark) => mark.value === null && !mark.masked).length;
  return [
    ...marks.flatMap((mark) =>
      isOwn(mark) || mark.value === null ? [] : [`${nameOf(mark)} : ${format(mark.value)}.`],
    ),
    ...(masked > 0 ? [`${count(masked, 'valeur protégée', 'valeurs protégées')}.`] : []),
    ...(missing > 0 ? [`${count(missing, 'valeur non disponible', 'valeurs non disponibles')}.`] : []),
  ];
}
const unitOf = ({ unitName }: Reading) => (unitName ? [`Unité : ${unitName}.`] : []);

function describePair(input: ChartInput): string {
  const { marks, names, format, without } = pairOf(input) as Pair;
  const reading = readingOf(input.result);
  const say = (value: number | null, masked: boolean, write: Reading['format']) =>
    value !== null ? write(value) : masked ? PROTECTED.toLowerCase() : 'valeur non disponible';
  const items = marks.map((mark) => {
    const { value, previous, masked, previousMasked } = mark;
    const second = mark.folded ? 'compris dans « Autres »' : say(previous, previousMasked, format);
    const both = `${say(value, masked, reading.format)} et ${second}`;
    // Nothing is known of the second value of a group that is protected.
    return `${nameOf(mark)}, ${masked && previous === null ? PROTECTED.toLowerCase() : both}`;
  });
  const masked = marks.filter((mark) => mark.masked || mark.previousMasked).length;
  return [
    `${names.join(', puis ')} : ${listed(items)}.`,
    ...(without ? ['« Autres » n’est pas comparé.'] : []),
    ...(masked > 0 ? [`${count(masked, 'valeur protégée', 'valeurs protégées')}.`] : []),
    ...unitOf(reading),
  ].join(' ');
}
function describeRanking({ result }: ChartInput): string {
  const [marks, reading] = [marksOf(result), readingOf(result)];
  const items = ranksOf(marks, reading).flatMap(({ mark, rank, tied }) =>
    rank === null || mark.value === null
      ? []
      : [
          `${rank === 1 ? '1er' : `${rank}e`}${tied ? ' à égalité' : ''} : ${nameOf(mark)}, ${reading.format(mark.value)}`,
        ],
  );
  const ranks = items.length > 0 ? [...(isPartial(marks) ? [`${AMONG}.`] : []), `${listed(items)}.`] : [];
  return [...ranks, ...restOf(marks, reading), ...unitOf(reading)].join(' ');
}
function describeReference(input: ChartInput): string {
  const [marks, reading] = [marksOf(input.result), readingOf(input.result)];
  const level = referenceOf(input) as Level;
  // As they are written: 40,4 and 39,6 both read 40.
  const written = (value: number, { decimals }: DataResult) =>
    Number(value.toLocaleString('en', { maximumFractionDigits: decimals, useGrouping: false }));
  const limit = written(level.value, input.reference as DataResult);
  const lists = [
    { word: 'Au-dessus', sign: 1 },
    { word: 'Au même niveau', sign: 0 },
    { word: 'En dessous', sign: -1 },
  ].map(({ word, sign }) => ({
    word,
    items: marks.flatMap((mark) =>
      isOwn(mark) && mark.value !== null && Math.sign(written(mark.value, input.result) - limit) === sign
        ? [`${nameOf(mark)}, ${reading.format(mark.value)}`]
        : [],
    ),
    most: 0,
  }));
  // One name to each list in turn, as long as there are some.
  for (let left = MANY; left > 0; ) {
    const open = lists.filter(({ items, most }) => most < items.length).slice(0, left);
    if (open.length === 0) break;
    for (const list of open) list.most++;
    left -= open.length;
  }
  return [
    `${level.name} : ${level.text}.`,
    ...lists.flatMap(({ word, items, most }) =>
      items.length > 0 ? [`${word} : ${listed(items, most)}.`] : [],
    ),
    ...[...restOf(marks, reading), ...unitOf(reading)],
  ].join(' ');
}

const problemOf = (found: object | ChartProblem): ChartProblem[] =>
  typeof found === 'string' ? [found] : [];
// `best` between the two numbers of groups, included.
const between =
  (best: number, least: number, most: number) =>
  ({ result }: ChartInput): number => {
    if (result.grouping.kind !== 'dimension') return 0;
    const marks = marksOf(result);
    const groups = marks.filter(isOwn).length;
    const many = groups > 8 && marks.every(({ key }) => key !== OTHERS);
    return Math.max(0, (groups >= least && groups <= most ? best : 0.4) - (many ? 0.3 : 0));
  };

export const AMOUNTS: Family = {
  lollipop: {
    ...{ name: 'Graphique en sucettes', question: 'who-leads', problems: () => [] },
    score: between(0.7, 5, 15),
    draw: (input) => {
      const [marks, reading] = [marksOf(input.result), readingOf(input.result)];
      return (pen) => lollipop(pen, input, marks, reading);
    },
  },
  dumbbell: {
    ...{ name: 'Graphique en haltères', question: 'against', describe: describePair },
    problems: (input) => problemOf(pairOf(input)),
    score: between(0.75, 1, Number.POSITIVE_INFINITY),
    draw: (input) => {
      const [pair, reading] = [pairOf(input) as Pair, readingOf(input.result)];
      return (pen) => dumbbell(pen, input, pair, reading);
    },
  },
  ranking: {
    ...{ name: 'Classement', question: 'who-leads', describe: describeRanking },
    // More rows than a page can hold at a size that is read.
    problems: ({ result }) => (result.points.length > 30 ? ['too-many-groups'] : []),
    score: between(0.8, 3, 10),
    draw: (input) => {
      const reading = readingOf(input.result);
      const ranked = ranksOf(marksOf(input.result), reading);
      return (pen) => ranking(pen, input, ranked, reading);
    },
  },
  'reference-bar': {
    ...{ name: 'Barres avec référence', question: 'against', describe: describeReference },
    problems: (input) => {
      const level = referenceOf(input);
      return typeof level !== 'string' && isGivenAway(input) ? ['masked-values'] : problemOf(level);
    },
    // Beside the sum of a whole, that of its parts is always small.
    score: (input) =>
      between(input.result.additivity === 'sum' ? 0.4 : 0.95, 1, Number.POSITIVE_INFINITY)(input),
    draw: (input) => {
      const [marks, reading] = [marksOf(input.result), readingOf(input.result)];
      const level = referenceOf(input) as Level;
      return (pen) => referenceBar(pen, input, marks, reading, level);
    },
  },
  bullet: {
    ...{ name: 'Barre avec objectif', question: 'how-much', score: () => 0.8 },
    problems: (input) => (input.result.total === null ? ['no-data'] : problemOf(levelOf(input))),
    draw: (input) => {
      const level = levelOf(input) as Level;
      return (pen) => bullet(pen, input, level);
    },
    describe: (input) => {
      const { name, total, decimals, unit } = input.result;
      const level = levelOf(input) as Level;
      const value = formatNumber(total as number, { decimals, unit: clean(unit, 60) });
      return `${clean(name)} : ${value}. ${level.name} : ${level.text}.`;
    },
  },
};
