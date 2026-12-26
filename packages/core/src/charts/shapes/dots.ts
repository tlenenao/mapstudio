import { type SvgNode, TOGETHER } from '../../schema/index.ts';
import { tint } from '../../theme/colors.ts';
import { endsIn, isOutside, outsideNote } from '../axis.ts';
import {
  ASCENT,
  clean,
  element,
  legend,
  MIDDLE,
  max,
  namesOf,
  type Pen,
  round,
  shorten,
  wrap,
} from '../draw.ts';
import { OTHERS } from '../points.ts';
import { drawAxis } from '../scales.ts';
import type { ChartInput, ChartProblem, Drawn, Family } from '../shape.ts';
import {
  axisUnder,
  byKey,
  count,
  GRID,
  isCropped,
  lineOf,
  note,
  openAxis,
  quiet,
  short,
  write,
} from './axes.ts';
import { type Reading, readingOf, titleIn, titleWith, withEnds } from './reading.ts';

type Joined = {
  outside: number;
  dots: { key: string; label: string; isGroup: boolean; values: number[] }[];
  notes: string[];
};
// A group is placed if every indicator shows it. The others are counted, by reason, without their name.
function join({ result, others, options }: ChartInput, sized: boolean): Joined {
  const sides = [result, ...others.slice(0, sized ? 2 : 1)].map((one) => byKey(one));
  const keys = new Set(sides.flatMap((side) => [...side.keys()]));
  // It is not made of the same groups in each result, and holds some of those that are missing.
  const rest = keys.delete(OTHERS);
  const dots: Joined['dots'] = [];
  let [missing, flat, outside] = [0, 0, 0];
  const ends = endsIn(sized ? 'bubble' : 'scatter', options);
  for (const key of keys) {
    const marks = sides.map((side) => side.get(key));
    if (sides.some((side) => !side.has(key) && side.has(OTHERS))) continue;
    else {
      const values = marks.flatMap((mark) => mark?.value ?? []);
      if (values.length < sides.length) missing++;
      else if (sized && (values[2] as number) <= 0) flat++;
      else if (ends && isOutside(ends, values[0] as number)) outside++;
      else dots.push({ key, label: marks[0]?.label ?? key, isGroup: !!marks[0]?.members, values });
    }
  }
  // Whatever the frame, so that the text says the same as the drawing.
  const largest = sized ? max(dots.map(({ values }) => values[2] as number)) : 0;
  const tiny = dots.filter(({ values }) => sized && (values[2] as number) < largest / 1000).length;
  const notes = [
    ...(tiny ? [count(tiny, 'bulle à peine visible', 'bulles à peine visibles')] : []),
    ...(missing ? [count(missing, 'groupe sans donnée', 'groupes sans donnée')] : []),
    ...(flat ? [`${count(flat, 'groupe', 'groupes')} de taille nulle ou négative`] : []),
    ...(rest ? ['Groupes de « Autres » non placés'] : []),
  ];
  return { dots, notes, outside };
}
const unrelated =
  (sized: boolean) =>
  (input: ChartInput): ChartProblem[] => {
    const others = input.others.slice(0, sized ? 2 : 1);
    if (others.length < (sized ? 2 : 1)) return [sized ? 'needs-three-measures' : 'needs-two-measures'];
    if (others.some(({ totalMasked }) => totalMasked)) return ['all-masked'];
    const { dots, outside } = join(input, sized);
    if (dots.length > 1) return [];
    return [dots.length + outside > 1 ? 'axis-too-short' : 'not-enough-points'];
  };
const RANKS = ['Premier indicateur', 'Deuxième indicateur', 'Troisième indicateur'];
const UNITS = ['Unité horizontale', 'Unité verticale', 'Unité de l’aire'];
const disc = (x: number, y: number, radius: number) => {
  const [left, right, middle, r] = [x - radius, x + radius, y, radius].map(round);
  return `M${left},${middle}A${r},${r} 0 1 0 ${right},${middle}A${r},${r} 0 1 0 ${left},${middle}Z`;
};
// Three round sizes from the largest that is not above `high`: 200, 100, 50.
function sizesOf(high: number, unit: number): number[] {
  const steps = [5, 2, 1];
  const sizes: number[] = [];
  for (let power = 10 ** Math.floor(Math.log10(high)); sizes.length < 3 && power > 0; power /= 10)
    for (const step of steps) if (step * power <= high && sizes.length < 3) sizes.push(step * power);
  const written = sizes.filter((size) => size >= unit);
  return written.length > 0 ? written : [high];
}

type Dot = { key: string; label: string; x: number; y: number; r: number };
type Area = { left: number; right: number; top: number; bottom: number };
// Two circles that are closer than this, in mm, all around, read as one.
const APART = 0.3;
function hiddenIn(dots: readonly Dot[]): number {
  const seen: Dot[] = [];
  for (const dot of dots)
    if (!seen.some(({ x, y, r }) => Math.hypot(x - dot.x, y - dot.y) + Math.abs(r - dot.r) < APART))
      seen.push(dot);
  return dots.length - seen.length;
}
const hiddenNote = (n: number) => count(n, 'point caché par un autre', 'points cachés par d’autres');
const namelessNote = (n: number) => count(n, 'point sans nom', 'points sans nom');
const MAX_NAMES = 12;
// The highlighted one, then from the farthest to the middle, as long as a name touches nothing.
function nameDots(
  pen: Pen,
  dots: readonly Dot[],
  area: Area & { grid: readonly number[] },
  highlight: string | null,
): { texts: SvgNode[]; boxes: Area[]; named: Set<string> } {
  const { em, line, measure } = pen;
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const [cx, cy] = [mean(dots.map(({ x }) => x)), mean(dots.map(({ y }) => y))];
  const [w, h] = [area.right - area.left, area.bottom - area.top];
  const far = ({ key, x, y }: Dot) =>
    key === highlight ? 9 : Math.max(Math.abs(x - cx) / w, Math.abs(y - cy) / h);
  const placed: Area[] = [];
  const isFree = ({ left, right, top, bottom }: Area, own: Dot) =>
    left >= area.left &&
    right <= area.right &&
    top >= area.top &&
    bottom <= area.bottom &&
    !placed.some(
      (o) => left < o.right + 0.3 * em && o.left < right + 0.3 * em && top < o.bottom && o.top < bottom,
    ) &&
    !dots.some(
      ({ x, y, r, key }) =>
        key !== own.key &&
        Math.hypot(x - Math.min(Math.max(x, left), right), y - Math.min(Math.max(y, top), bottom)) <
          r + (own.key === highlight ? 0 : 0.3 * em),
    );
  const texts: SvgNode[] = [];
  const named = new Set<string>();
  for (const dot of dots.toSorted((a, b) => far(b) - far(a)).slice(0, 4 * MAX_NAMES)) {
    if (placed.length === MAX_NAMES) break;
    const { x, y, r, key, label } = dot;
    const weight = key === highlight ? 700 : 400;
    const text = shorten(label, 0.4 * w, (one) => measure(one, weight));
    const start = text.slice(0, text.lastIndexOf('…'));
    // Once cut, it could be another one, or several could read as one.
    if (
      text !== label &&
      (start === '' ||
        dots.some((o) => o.key !== key && o.label.startsWith(start)) ||
        (label.endsWith(TOGETHER) && !text.endsWith(TOGETHER)))
    )
      continue;
    const [width, beside] = [measure(text, weight), r + 0.4 * em];
    const centered = Math.max(area.left, Math.min(x - width / 2, area.right - width));
    const corners: [number, number][] = [
      [x + beside, y - line / 2],
      [x - beside - width, y - line / 2],
      [centered, y - r - 0.1 * em - line],
      [centered, y + r + 0.1 * em],
    ];
    if (2 * r > width + 0.6 * em) corners.unshift([x - width / 2, y - line / 2]);
    const free = corners
      .map(([left, top]) => ({ left, top, right: left + width, bottom: top + line }))
      .filter((one) => isFree(one, dot));
    // Rather where no line of the grid goes through the letters.
    const box =
      free.find(({ top }) => !area.grid.some((at) => at > top + 0.3 * em && at < top + ASCENT * em)) ??
      free[0];
    if (!box) continue;
    placed.push(box);
    named.add(key);
    texts.push(pen.write(box.left, box.top + ASCENT * em, text, { weight }));
  }
  const boxes = placed.map(({ left, right, top, bottom }) => ({
    ...{ left: left - 0.15 * em, right: right + 0.15 * em },
    ...{ top: top + 0.1 * line, bottom },
  }));
  return { texts, boxes, named };
}
// A line of a grid, from `start` to `end`, which stops around the names: nothing is drawn over what may be behind.
function cutLine(boxes: readonly Area[], lies: boolean, at: number, start: number, end: number): string {
  const holes = boxes
    .map(({ left, right, top, bottom }) => (lies ? [top, bottom, left, right] : [left, right, top, bottom]))
    .filter(([low = 0, high = 0]) => low < at && at < high)
    .map(([, , from = 0, to = 0]) => [from, to] as const)
    .sort(([a], [b]) => a - b);
  let d = '';
  for (const [from, to] of [...holes, [end, end] as const]) {
    if (from > start)
      d += lies
        ? `M${round(start)},${round(at)}H${round(from)}`
        : `M${round(at)},${round(start)}V${round(from)}`;
    start = Math.max(start, to);
  }
  return d;
}

const NOT_FROM_ZERO = {
  both: 'Axes ne partant pas de zéro',
  x: 'Axe horizontal ne partant pas de zéro',
  y: 'Axe vertical ne partant pas de zéro',
};
const relation = (sized: boolean) => (input: ChartInput) => {
  const measures = [input.result, ...input.others.slice(0, sized ? 2 : 1)];
  const readings = measures.map(readingOf);
  const [forX, forY, forSize] = readings as [Reading, Reading, Reading | undefined];
  const titles = measures.map(({ name }, i) => `${i === 2 ? 'Aire : ' : ''}${clean(name) || RANKS[i]}`);
  const { dots, notes: counted, outside } = join(input, sized);
  const said = outside > 0 ? [...counted, outsideNote(outside)] : counted;
  const ends = endsIn(sized ? 'bubble' : 'scatter', input.options);
  const { title } = input.options.axis;
  if (title) titles[0] = clean(title, 80);
  const column = (i: number) => dots.map(({ values }) => values[i] as number);
  const largest = sized ? max(column(2)) : 0;
  const sizes = forSize ? sizesOf(largest, forSize.unit) : [];
  const asked = dots.find(({ key }) => key === input.options.highlight);
  return (pen: Pen): Drawn | null => {
    const { em, line, width, height, theme } = pen;
    const { muted, accent, background } = theme.colors;
    // Smaller when there are many, so that they do not cover each other.
    const crowd = Math.max(0.4, Math.min(1, Math.sqrt(15 / dots.length)));
    const radius = sized
      ? Math.min(9, 0.09 * Math.min(width, height)) * crowd
      : (dots.length > 60 ? 0.22 : 0.32) * em;
    const radiusOf = (value: number) => radius * Math.sqrt(value / largest);
    // At least half of a figure of the axis, which is beside the first and the last ticks.
    const pad = Math.max((sized ? 1 : 1.5) * radius + 0.3, 0.5 * em);
    // The key of the sizes is at the right of the names, or under the first when these need the whole width.
    let keyWidth = 0;
    const key = sizes.map((size) => {
      const [r, text] = [radiusOf(size), forSize?.format(size) ?? ''];
      const x = keyWidth + (keyWidth > 0 ? 0.9 * em : 0) + r;
      keyWidth = x + r + 0.3 * em + pen.measure(text);
      return { r, text, x };
    });
    const keyHeight = sized ? Math.max(line, 2 * radiusOf(sizes[0] as number) + 0.6) : 0;
    const beside = width - keyWidth - em >= 0.35 * width;
    const room = sized && beside ? width - keyWidth - em : width;
    const full = titles.map((title, i) => titleWith(title, readings[i] as Reading));
    const cut = titles.map((title, i) => titleIn(title, readings[i] as Reading, room, 2, pen.measure));
    // Once cut, two names may read the same: `namesOf` then tells them apart, or refuses.
    const names = namesOf(new Set(cut).size < new Set(full).size ? full : cut, room, 2, pen);
    if (!names || keyWidth > width) return null;
    const lost = readings.flatMap(({ unitName }, i) =>
      names[i]?.join(' ').toLowerCase().includes(unitName.toLowerCase()) ? [] : [`${UNITS[i]} : ${unitName}`],
    );
    // On several lines, rather than no drawing.
    const notes = [...lost.flatMap((text) => wrap(text, width, 4, pen.measure)), ...said];
    const [nameX, nameY, nameSize] = names as [string[], string[], string[] | undefined];

    const layout = (reserved: readonly string[]): { fits: boolean; drawn: Drawn } | null => {
      const items = notes.map(note);
      const kept = legend(pen, [...items, ...reserved.map(note)]);
      if (!kept) return null;
      const sizeTop = kept.height;
      const under = sizeTop + (nameSize?.length ?? 0) * line;
      const keyTop = beside ? sizeTop : under;
      const top =
        Math.max(under + (beside ? 0 : keyHeight) + nameY.length * line, keyTop + keyHeight) + 0.3 * em;
      const bottom = height - (1.5 + nameX.length) * line;
      const span = bottom - top - 2 * pad;
      if (span < 1.5 * line) return null;
      const axisY = openAxis(pen, column(1), forY.unit, span, forY.format, false);
      if (!axisY) return null;
      const left = axisY.width + 0.8 * em;
      const x = axisUnder(pen, column(0), withEnds(forX, ends), { from: left + pad, to: width - pad }, ends);
      if (!x) return null;
      const y = (value: number) => bottom - pad - ((value - axisY.low) / (axisY.high - axisY.low)) * span;

      const [cropX, cropY] = [isCropped(x.axis), isCropped(axisY)];
      const area = { left, right: width, top, bottom, grid: axisY.ticks.map(({ value }) => y(value)) };
      const place = (highlight: string | null) => {
        const placed = dots.map(({ key, label, values }): Dot => {
          const r = sized
            ? Math.max(radiusOf(values[2] as number), 0.1)
            : key === highlight
              ? 1.5 * radius
              : radius;
          return { key, label, x: x.at(values[0] as number), y: y(values[1] as number), r };
        });
        return { highlight, placed, ...nameDots(pen, placed, area, highlight) };
      };
      let marks = place(asked?.key ?? null);
      // Without its name, a group would be read as the only one of its members that was put forward.
      if (asked?.isGroup && !marks.named.has(asked.key)) marks = place(null);
      const { highlight, placed, texts, boxes } = marks;
      const [nameless, hidden] = [dots.length - texts.length, hiddenIn(placed)];
      // As a last resort, the drawing without the count of names rather than no drawing.
      const said = legend(pen, [
        ...items,
        ...(nameless && !pen.cutMiddle ? [note(namelessNote(nameless))] : []),
        ...(cropX || cropY ? [note(NOT_FROM_ZERO[cropX && cropY ? 'both' : cropX ? 'x' : 'y'])] : []),
        ...(hidden ? [note(hiddenNote(hidden))] : []),
      ]);
      if (!said) return null;
      // One path: the outlines stay visible where the marks overlap, and a document holds few values.
      const draw = (some: readonly Omit<Dot, 'key' | 'label'>[], color: string, outline: number) =>
        element('path', {
          d: some.map((dot) => disc(dot.x, dot.y, dot.r)).join(''),
          ...(sized
            ? { fill: tint(color, background), stroke: color, 'stroke-width': outline }
            : { fill: color, stroke: background, 'stroke-width': 0.15 }),
        });
      // Its fill is under the others and its outline over them: it hides none, and none hides it.
      const lit = placed.filter(({ key }) => key === highlight);
      const rest = placed.filter(({ key }) => key !== highlight);
      const { line: thin, accent: thick } = theme.strokes;
      const write = (lines: readonly string[], from: number) =>
        lines.map((text, i) => pen.write(0, from + i * line + ASCENT * em, text, { fill: muted }));
      const keyLeft = beside ? width - keyWidth : 0;
      const middle = keyTop + keyHeight / 2;
      return {
        fits: said.height <= kept.height,
        drawn: {
          nodes: [
            ...said.nodes,
            ...write(nameSize ?? [], sizeTop),
            ...(sized
              ? [
                  draw(
                    key.map((one) => ({ ...one, x: keyLeft + one.x, y: middle })),
                    muted,
                    thin,
                  ),
                ]
              : []),
            ...key.map(({ x, r, text }) =>
              pen.write(keyLeft + x + r + 0.3 * em, middle + MIDDLE * em, text, { fill: muted }),
            ),
            ...write(nameY, top - 0.3 * em - nameY.length * line),
            lineOf(
              [
                ...axisY.ticks.map(({ value }) =>
                  cutLine(boxes, true, y(value), axisY.width + 0.4 * em, width),
                ),
                ...x.axis.ticks.map(({ value }) => cutLine(boxes, false, x.at(value), top, bottom)),
              ].join(''),
              theme.colors.line,
              GRID,
            ),
            // Without their own lines.
            ...drawAxis(pen, axisY, y, axisY.width, width).slice(1),
            ...x.draw(top, bottom).slice(1),
            ...nameX.map((text, i) =>
              pen.write(width, bottom + (1.5 + i) * line + (ASCENT - 0.1) * em, text, {
                anchor: 'end',
                fill: muted,
              }),
            ),
            ...(lit.length > 0 ? [draw(lit, accent, thin)] : []),
            ...(rest.length > 0
              ? [draw(rest, lit.length > 0 ? quiet(pen) : (theme.series[0] as string), thin)]
              : []),
            ...lit.map(({ x, y, r }) => lineOf(disc(x, y, r), accent, sized ? thick : thin)),
            ...texts,
          ],
          plot: { x: left, y: top, width: width - left, height: bottom - top },
          anchors: new Map(placed.map(({ key, x, y }) => [key, { x, y }])),
          ...{ valueAt: x.at, along: 'x' },
        },
      };
    };
    // What is said depends on the layout, and takes some of its room: the longest notes always leave enough.
    const [crop, all] = [NOT_FROM_ZERO.x, dots.length];
    const rooms = [[], [crop], [namelessNote(all), crop], [namelessNote(all), crop, hiddenNote(all)]];
    let found: ReturnType<typeof layout> = null;
    for (const room of rooms) {
      found = layout(room);
      if (!found || found.fits) break;
    }
    return found?.drawn ?? null;
  };
};
const describeRelation = (sized: boolean) => (input: ChartInput) => {
  const { dots, notes } = join(input, sized);
  const measures = [input.result, ...input.others.slice(0, sized ? 2 : 1)];
  const ranges = measures.map((measure, i) => {
    const say = (better: (a: number, b: number) => boolean) => {
      const at = ({ values }: (typeof dots)[number]) => values[i] as number;
      const best = dots.reduce((a, b) => (better(at(b), at(a)) ? b : a));
      const text = write(at(best), measure);
      const equal = dots.filter((dot) => write(at(dot), measure) === text).length > 1;
      return `${text} (${short(best.label)}${equal ? ', à égalité' : ''})`;
    };
    const name = short(measure.name) || RANKS[i];
    const role = ['Axe horizontal', 'Axe vertical', 'Aire'][i];
    return `${role} : ${name}, de ${say((a, b) => a < b)} à ${say((a, b) => a > b)}.`;
  });
  const asked = dots.find(({ key }) => key === input.options.highlight);
  // Whatever the frame: the drawing may have no room to say it.
  const joined = asked?.isGroup
    ? [`Le groupe à mettre en avant est réuni à d’autres : ${short(asked.label)}.`]
    : [];
  return [...ranges, `${dots.length} groupes placés.`, ...joined, ...notes.map((one) => `${one}.`)].join(' ');
};

/** Two or three indicators: a mark for each group. */
export const DOTS: Family = {
  scatter: {
    ...{ name: 'Nuage de points', question: 'related' },
    score: (input) => (join(input, false).dots.length < 8 ? 0.4 : 0.8),
    ...{ problems: unrelated(false), draw: relation(false), describe: describeRelation(false) },
    outside: (input) => join(input, false).outside,
  },
  bubble: {
    ...{ name: 'Graphique à bulles', question: 'related', score: () => 0.7 },
    ...{ problems: unrelated(true), draw: relation(true), describe: describeRelation(true) },
    outside: (input) => join(input, true).outside,
  },
};
