import type { ChartKind, DataResult, SvgNode } from '../../schema/index.ts';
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
  wrap,
} from '../draw.ts';
import { greyed } from '../highlight.ts';
import { type Mark, marksOf, OTHERS, PROTECTED, valuesOf } from '../points.ts';
import { axisOf, type Domain, domainOf, drawLabels, labelRows } from '../scales.ts';
import type { ChartInput, Drawn } from '../shape.ts';
import { notesOf, type Reading, readingOf } from './reading.ts';

type Panel = { key: string; label: string; marks: Mark[] };
type Cells = { columns: number; rows: number; width: number; gapX: number; gapY: number; top: number };
type Look = {
  kind: ChartKind;
  panels: readonly Panel[];
  domain: Domain;
  reading: Reading;
  // Colour of a mark, and of the line or the surface of its panel.
  isStrong(panel: Panel, mark?: Mark): boolean;
};

// Every panel has the same groups, in the same order.
function panelsOf(result: DataResult): Panel[] {
  const order = marksOf(result).map(({ key }) => key);
  const panels = (result.series ?? []).map(({ key, label, points }): Panel => {
    const marks = new Map(marksOf({ ...result, points }).map((mark) => [mark.key, mark]));
    return {
      ...{ key, label: clean(label) || clean(key) || '—' },
      marks: order.flatMap((one) => marks.get(one) ?? []),
    };
  });
  if (result.split?.kind === 'time') return panels;
  // Among series sorted by size, the place of one that hides a value would tell its size.
  const hides = ({ marks }: Panel) => marks.some(({ masked }) => masked);
  const rank = (panel: Panel) => (panel.key === OTHERS ? 2 : hides(panel) ? 1 : 0);
  return panels.toSorted(
    (a, b) => rank(a) - rank(b) || (rank(a) === 1 ? (a.key < b.key ? -1 : Number(a.key > b.key)) : 0),
  );
}

/** One panel for each series, all on the same scale. */
export function multiples(kind: ChartKind, input: ChartInput): (pen: Pen) => Drawn | null {
  const { result, options } = input;
  const ordered = result.grouping.kind === 'time';
  const panels = panelsOf(result);
  const all = panels.flatMap(({ marks }) => marks);
  const reading = readingOf(result);
  const { highlight } = options;
  const onPanel = panels.some(({ key }) => key === highlight);
  const onMark = !onPanel && all.some(({ key, value }) => key === highlight && value !== null);
  const look: Look = {
    ...{ kind, panels, reading, domain: domainOf(valuesOf(all), reading.unit) },
    isStrong: (panel, mark) => (onPanel ? panel.key === highlight : onMark && mark?.key === highlight),
  };
  // A panel without any value says why in words.
  const notes = notesOf(
    panels.flatMap(({ marks }) => (valuesOf(marks).length > 0 ? marks : [])),
    reading,
    false,
  );
  return (given) => {
    const pen = onPanel || onMark ? greyed(given) : given;
    const head = legend(pen, notes);
    if (!head) return null;
    const { em, width, height } = pen;
    const [gapX, gapY] = [1.4 * em, 0.8 * em];
    // The panels closest to a readable shape first, then those that leave fewer holes.
    const target = ordered ? 1.7 : 1.3;
    const score = (columns: number) => {
      const rows = Math.ceil(panels.length / columns);
      const shape = width / columns / ((height - head.height) / rows);
      return Math.abs(Math.log(shape / target)) + 0.5 * (1 - panels.length / (columns * rows));
    };
    const counts = panels.map((_, i) => i + 1).toSorted((a, b) => score(a) - score(b));
    for (const columns of counts) {
      const cells: Cells = {
        ...{ columns, rows: Math.ceil(panels.length / columns), width, gapX, gapY },
        top: head.height,
      };
      const nodes = ordered ? overTime(pen, look, cells) : byGroup(pen, look, cells);
      if (nodes) return { nodes: [...head.nodes, ...nodes] };
    }
    return null;
  };
}

const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
/** In words: what is drawn, not the sums of the panels, which are not. */
export function describePanels(result: DataResult): string {
  const panels = panelsOf(result);
  const { format, unitName } = readingOf(result);
  const all = panels.flatMap(({ label, marks }) => marks.map((mark) => ({ ...mark, panel: label })));
  const shown = all.flatMap((mark) => (mark.value === null ? [] : [{ ...mark, value: mark.value }]));
  const masked = all.filter((mark) => mark.masked).length;
  const missing = all.length - shown.length - masked;
  const say = (word: string, sign: number) => {
    const [first] = shown.toSorted((a, b) => sign * (b.value - a.value));
    if (!first) return [];
    const figure = `${format(first.value)}${unitName && ` ${unitName}`}`;
    return [`${word} affiché : ${clean(first.panel, 60)}, ${clean(first.label, 60)}, ${figure}.`];
  };
  return [
    `${panels.length} vignettes à la même échelle : ${panels.map(({ label }) => clean(label, 40)).join(', ')}.`,
    ...say('Maximum', 1),
    ...say('Minimum', -1),
    ...(masked > 0 ? [`${count(masked, 'valeur protégée', 'valeurs protégées')}.`] : []),
    ...(missing > 0 ? [`${count(missing, 'valeur non disponible', 'valeurs non disponibles')}.`] : []),
  ].join(' ');
}

const isEmpty = ({ marks }: Panel) => valuesOf(marks).length === 0;
// In the place of the marks. Null: it does not fit.
function sentence(pen: Pen, { marks }: Panel, width: number, top: number, height: number): SvgNode[] | null {
  const text = marks.some(({ masked }) => masked) ? PROTECTED : 'Non disponible';
  const lines = wrap(text, width, 2, pen.measure);
  if (lines.join(' ') !== text || lines.length * pen.line > height) return null;
  const first = top + (height - lines.length * pen.line) / 2 + ASCENT * pen.em;
  return lines.map((line, i) =>
    pen.write(width / 2, first + i * pen.line, line, { anchor: 'middle', fill: pen.theme.colors.muted }),
  );
}
const namePanels = (pen: Pen, panels: readonly Panel[], width: number) =>
  namesOf(
    panels.map(({ label }) => label),
    width,
    1,
    { ...pen, measure: (text) => pen.measure(text, 700) },
  );
const moved = (x: number, y: number, nodes: SvgNode[]) =>
  element('g', { transform: `translate(${round(x)} ${round(y)})` }, nodes);

// Periods from left to right, and the axis of the values once for each row.
function overTime(pen: Pen, look: Look, cells: Cells): SvgNode[] | null {
  const { em, line, theme } = pen;
  const { panels, domain, reading } = look;
  const { columns, rows, gapX, gapY, top } = cells;
  const height = (pen.height - top - (rows - 1) * gapY) / rows;
  const dates = max(panels.map(({ marks }) => labelRows(marks))) * line + 0.6 * em;
  const [from, to] = [line + 0.5 * em, height - dates];
  if (to - from < 2 * line) return null;
  const axis = axisOf(pen, domain, reading.unit, to - from, reading.format);
  if (!axis) return null;
  const left = axis.width + 0.8 * em;
  const width = (pen.width - left - (columns - 1) * gapX) / columns;
  if (width < 6 * em) return null;
  const names = namePanels(pen, panels, width);
  if (!names) return null;
  const y = (value: number) => to - ((value - axis.low) / (axis.high - axis.low)) * (to - from);
  const nodes: SvgNode[] = [];
  for (const [i, panel] of panels.entries()) {
    const [column, row] = [i % columns, Math.floor(i / columns)];
    const offset = top + row * (height + gapY);
    if (column === 0) {
      const ticks = axis.ticks.map(({ value, text }) =>
        pen.write(axis.width, y(value) + MIDDLE * em, text, { anchor: 'end', fill: theme.colors.muted }),
      );
      nodes.push(moved(0, offset, ticks));
    }
    const words = isEmpty(panel) ? sentence(pen, panel, width, from, to - from) : null;
    if (isEmpty(panel) && !words) return null;
    const grid = axis.ticks.map(({ value }) => `M0,${round(y(value))}H${round(width)}`).join('');
    nodes.push(
      moved(left + column * (width + gapX), offset, [
        pen.write(0, ASCENT * em, names[i]?.[0] ?? '', { weight: 700 }),
        ...(words ?? [
          element('path', { d: grid, fill: 'none', stroke: theme.colors.line, 'stroke-width': 0.15 }),
          ...drawMarks(pen, look, panel, { width, from, to, y }),
          ...drawLabels(
            { ...pen, width },
            panel.marks,
            (at) => ((at + 0.5) * width) / panel.marks.length,
            to + 0.6 * em,
          ),
        ]),
      ]),
    );
  }
  return nodes;
}
function drawMarks(
  pen: Pen,
  look: Look,
  panel: Panel,
  { width, from, to, y }: { width: number; from: number; to: number; y: (value: number) => number },
): SvgNode[] {
  const { kind, isStrong } = look;
  const { colors, series } = pen.theme;
  const { marks } = panel;
  const step = width / marks.length;
  const x = (index: number) => (index + 0.5) * step;
  const colorOf = (strong: boolean) => (strong ? colors.accent : (series[0] as string));
  const masked = marks.flatMap((mark, i) =>
    mark.masked ? [{ x: i * step, y: from, width: step, height: to - from }] : [],
  );
  const missing = marks.flatMap(({ value, masked }, i) =>
    value === null && !masked ? [cross(x(i), y(0) - 0.5 * pen.em, Math.min(pen.em, 2 * step))] : [],
  );
  const round_ = { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
  const stroke = (d: string, color: string, weight: number) =>
    element('path', { d, fill: 'none', stroke: color, 'stroke-width': weight, ...round_ });
  const drawn: SvgNode[] = [];
  if (kind === 'line' || kind === 'area') {
    const runs: { x: number; y: number }[][] = [[]];
    for (const [i, { value }] of marks.entries()) {
      if (value === null) runs.push([]);
      else runs.at(-1)?.push({ x: x(i), y: y(value) });
    }
    const shown = runs.filter((run) => run.length > 0);
    const path = (run: (typeof runs)[number]) => run.map((at) => `${round(at.x)},${round(at.y)}`).join('L');
    const color = colorOf(isStrong(panel));
    if (kind === 'area') {
      const d = shown.map(
        (run) =>
          `M${round(run[0]?.x ?? 0)},${round(y(0))}L${path(run)}L${round(run.at(-1)?.x ?? 0)},${round(y(0))}Z`,
      );
      drawn.push(element('path', { d: d.join(''), fill: tint(color, colors.background) }));
    }
    drawn.push(
      stroke(shown.map((run) => `M${path(run)}${run.length === 1 ? 'h0' : ''}`).join(''), color, 0.5),
    );
    const point = marks.findIndex((mark) => mark.value !== null && isStrong(panel, mark));
    // The whole line has the colour when its panel is the one.
    if (point >= 0 && !isStrong(panel))
      drawn.push(stroke(`M${round(x(point))},${round(y(marks[point]?.value ?? 0))}h0`, colors.accent, 2));
  } else {
    for (const strong of [false, true]) {
      const some = marks.flatMap((mark, i) =>
        mark.value !== null && isStrong(panel, mark) === strong ? [{ x: x(i), y: y(mark.value) }] : [],
      );
      if (some.length === 0) continue;
      const color = colorOf(strong);
      if (kind === 'lollipop') {
        const size = Math.min(0.6 * step, 2);
        drawn.push(
          stroke(some.map((at) => `M${round(at.x)},${round(y(0))}V${round(at.y)}`).join(''), color, 0.3),
          stroke(some.map((at) => `M${round(at.x)},${round(at.y)}h0`).join(''), color, round(size)),
        );
      } else {
        // One path: a document accepts a limited number of values.
        const half = Math.min(0.36 * step, 10);
        const d = some
          .filter((at) => round(Math.abs(at.y - y(0))) > 0)
          .map(
            (at) =>
              `M${round(at.x - half)},${round(y(0))}V${round(at.y)}H${round(at.x + half)}V${round(y(0))}Z`,
          );
        if (d.length > 0) drawn.push(element('path', { d: d.join(''), fill: color }));
      }
    }
  }
  const zero = `M0,${round(y(0))}H${round(width)}`;
  return [
    ...(masked.length > 0 ? [hatch(masked, colors.muted)] : []),
    ...drawn,
    element('path', { d: zero, fill: 'none', stroke: colors.muted, 'stroke-width': 0.25 }),
    ...(missing.length > 0 ? [crosses(missing.join(''), colors.muted)] : []),
  ];
}

// A row for each group, named once on the left, with its value beside the mark: no axis is needed.
function byGroup(pen: Pen, look: Look, cells: Cells): SvgNode[] | null {
  const { em, line, theme } = pen;
  const { panels, domain, reading, kind, isStrong } = look;
  const { columns, rows, gapX, gapY, top } = cells;
  const groups = panels[0]?.marks ?? [];
  const height = (pen.height - top - (rows - 1) * gapY) / rows;
  const from = line + 0.3 * em;
  const step = Math.min((height - from) / groups.length, 1.8 * line);
  if (step < line) return null;
  const labels = groups.map(({ label }) => label);
  const side = Math.min(max(labels.map((label) => pen.measure(label))), 0.26 * pen.width);
  const names = namesOf(labels, side, 1, pen);
  const left = side + 0.8 * em;
  const width = (pen.width - left - (columns - 1) * gapX) / columns;
  const titles = namePanels(pen, panels, width);
  if (!names || !titles) return null;
  const texts = panels.map(({ marks }) =>
    marks.map(({ value }) => (value === null ? '' : reading.format(value))),
  );
  const room = max(texts.flat().map((text) => pen.measure(text))) + 0.7 * em;
  const start = domain.low < 0 ? room : 0;
  const length = width - start - room;
  if (length < 0.25 * width || length < 3 * em) return null;
  const x = (value: number) => start + ((value - domain.low) / (domain.high - domain.low)) * length;
  const nodes: SvgNode[] = [];
  for (const [i, panel] of panels.entries()) {
    const [column, row] = [i % columns, Math.floor(i / columns)];
    const offset = top + row * (height + gapY);
    const center = (at: number) => from + (at + 0.5) * step;
    if (column === 0)
      nodes.push(
        moved(
          0,
          offset,
          names.map((name, at) => pen.write(0, center(at) + MIDDLE * em, name[0] ?? '')),
        ),
      );
    const words = isEmpty(panel) ? sentence(pen, panel, width, from, step * groups.length) : null;
    if (isEmpty(panel) && !words) return null;
    const thickness = Math.min(0.62 * step, 9);
    const masked = panel.marks.flatMap((mark, at) =>
      mark.masked ? [{ x: start, y: center(at) - thickness / 2, width: length, height: thickness }] : [],
    );
    const missing = panel.marks.flatMap(({ value, masked }, at) =>
      value === null && !masked ? [cross(x(0) + 0.6 * em, center(at), em)] : [],
    );
    const marks = panel.marks.flatMap((mark, at): SvgNode[] => {
      const { value } = mark;
      if (value === null) return [];
      const color = isStrong(panel, mark) ? theme.colors.accent : (theme.series[0] as string);
      const [zero, end] = [x(0), x(value)];
      const drawn =
        kind === 'lollipop'
          ? [
              bar(
                { x: Math.min(zero, end), y: center(at) - 0.15, width: Math.abs(end - zero), height: 0.3 },
                color,
              ),
              element('circle', {
                cx: round(end),
                cy: round(center(at)),
                r: round(Math.min(0.3 * step, 1.2)),
                fill: color,
              }),
            ]
          : [
              bar(
                {
                  x: Math.min(zero, end),
                  y: center(at) - thickness / 2,
                  width: Math.abs(end - zero),
                  height: thickness,
                },
                color,
              ),
            ];
      const beside = end + (value < 0 ? -0.7 : 0.7) * (kind === 'lollipop' ? em : 0.6 * em);
      const text = texts[i]?.[at] ?? '';
      return [
        ...drawn,
        pen.write(beside, center(at) + MIDDLE * em, text, value < 0 ? { anchor: 'end' } : {}),
      ];
    });
    const line_ = `M${round(x(0))},${round(from)}V${round(from + step * groups.length)}`;
    nodes.push(
      moved(left + column * (width + gapX), offset, [
        pen.write(0, ASCENT * em, titles[i]?.[0] ?? '', { weight: 700 }),
        ...(words ?? [
          ...(masked.length > 0 ? [hatch(masked, theme.colors.muted)] : []),
          ...marks,
          element('path', { d: line_, fill: 'none', stroke: theme.colors.muted, 'stroke-width': 0.25 }),
          ...(missing.length > 0 ? [crosses(missing.join(''), theme.colors.muted)] : []),
        ]),
      ]),
    );
  }
  return nodes;
}
