import { type BlockOf, contrastRatio, type DataResult, type SvgNode } from '../schema/index.ts';
import { viewOfTable } from '../tables/view.ts';
import {
  bar,
  clean,
  type DrawContext,
  element,
  fit,
  hatch,
  legend,
  MIDDLE,
  max,
  message,
  namesOf,
  type Pen,
  round,
  wrap,
} from './draw.ts';
import { changeOf, formatChange, formatNumber } from './numbers.ts';
import { marksOf, OTHERS, PROTECTED } from './points.ts';
import type { ChartInput } from './shape.ts';

export type TableDecor = BlockOf<'table'>['decor'];
export type TableChange = { word: 'hausse' | 'baisse' | 'stable'; sense: 'good' | 'bad' | 'neutral' };
export type TableView = {
  columns: { name: string; align: 'left' | 'right'; kind: 'text' | 'number' | 'bar' | 'spark' | 'change' }[];
  rows: {
    // Null: no value, or a protected one when the row is `masked`.
    cells: (string | null)[];
    // From zero, as a share of the longest: from -1 to 1.
    bar?: number;
    // Class of the first column of values.
    heat?: 0 | 1 | 2 | 3 | 4;
    // Its cell says it in words.
    spark?: (number | null)[];
    // Places in `spark` of the protected values.
    hatched?: number[];
    change?: TableChange;
    masked?: true;
    // « Autres »: how many groups it holds. 0: not known, or not to be told.
    holds?: number;
  }[];
  // Groups that are not there, those of « Autres » included.
  cut: number;
  // « Autres » is not there, and holds nobody knows how many.
  cutOthers?: true;
  // Sentences under the rows, without a full stop.
  notes?: string[];
};
const MISSING = 'n.\u00a0d.';
const UNITS = { year: 'Année', quarter: 'Trimestre', month: 'Mois' };

const headOf = ({ name, unit }: DataResult) => {
  const [title, own] = [clean(name), clean(unit, 60)];
  return own && own !== '%' ? `${title} (${own})` : title;
};
const write = (value: number, { decimals, unit }: DataResult) =>
  formatNumber(value, { decimals, unit: clean(unit, 60) === '%' ? '%' : '' });

/** The groups of the result, one on each row, with its other indicators beside. */
export function tableOf(input: ChartInput, decor: TableDecor): TableView {
  if (input.typed) return viewOfTable(input.typed, decor);
  const { result, others } = input;
  const { grouping, additivity, direction, unit, series, split } = result;
  // Added up, the groups would give a masked total away: none of them is shown.
  const marks = marksOf(result).map((mark) =>
    result.totalMasked ? { ...mark, value: null, previous: null, masked: true } : mark,
  );
  const points = new Map(result.points.map((point) => [point.key, point]));
  const values = marks.flatMap(({ value }) => value ?? []);
  const longest = max(values.map(Math.abs));
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const compared = result.compare !== 'none';
  const lines = decor.sparkline && split?.kind === 'time' && !result.totalMasked ? series : undefined;
  const first =
    grouping.kind === 'time'
      ? UNITS[grouping.unit]
      : grouping.kind === 'dimension'
        ? clean(grouping.name)
        : '';
  const keys = new Set(marks.map(({ key }) => key));
  const beside = others.map((other) => besideOf(other, keys));
  const notes = beside.flatMap(({ note }) => note ?? []);
  return {
    columns: [
      { name: first, align: 'left', kind: 'text' },
      { name: headOf(result), align: 'right', kind: decor.bars ? 'bar' : 'number' },
      ...(compared
        ? [{ name: 'Évolution', align: 'right', kind: decor.arrows ? 'change' : 'number' } as const]
        : []),
      ...(lines ? [{ name: 'Tendance', align: 'left', kind: 'spark' } as const] : []),
      ...others.map((other) => ({ name: headOf(other), align: 'right', kind: 'number' }) as const),
    ],
    rows: marks.map(({ key, label, value, previous, masked }) => {
      const hides = result.previousTotalMasked || points.get(key)?.previousMasked;
      const known = value !== null && previous !== null && !hides;
      const change = known ? changeOf(value, previous, additivity, unit) : null;
      const word = !change ? null : change.amount > 0 ? 'hausse' : change.amount < 0 ? 'baisse' : 'stable';
      const good = (word === 'hausse') === (direction === 'up-is-good');
      // Added up, the values of a protected row would give it away.
      const months = masked ? [] : (lines ?? []).map((one) => one.points.find((point) => point.key === key));
      const spark = months.map((month) => month?.value ?? null);
      const hatched = months.flatMap((month, i) => (month?.masked ? [i] : []));
      const ends = spark.filter((one) => one !== null);
      const trend =
        ends.length > 0
          ? `de ${write(ends[0] as number, result)} à ${write(ends.at(-1) as number, result)}${hatched.length > 0 ? ` (${PROTECTED})` : ''}`
          : hatched.length > 0 || (lines && result.seriesMasked && !masked)
            ? 'protégé'
            : null;
      return {
        cells: [
          label,
          value === null ? null : write(value, result),
          ...(compared
            ? [
                masked
                  ? null
                  : hides
                    ? 'protégé'
                    : known
                      ? (formatChange(value, previous, additivity, unit) ?? MISSING)
                      : MISSING,
              ]
            : []),
          ...(lines ? [trend] : []),
          ...beside.map(({ textOf }) => textOf(key)),
        ],
        ...(decor.bars && value !== null ? { bar: longest === 0 ? 0 : value / longest } : {}),
        ...(decor.heat && value !== null ? { heat: classOf(value, low, high) } : {}),
        ...(ends.length > 0 ? { spark, ...(hatched.length > 0 ? { hatched } : {}) } : {}),
        ...(decor.arrows && word
          ? {
              change: {
                word,
                sense: word === 'stable' || direction === 'neutral' ? 'neutral' : good ? 'good' : 'bad',
              } as const,
            }
          : {}),
        ...(masked ? { masked } : {}),
        ...(key === OTHERS ? { holds: result.foldedGroups ?? 0 } : {}),
      };
    }),
    cut: 0,
    ...(notes.length > 0 ? { notes } : {}),
  };
}
// Each indicator ranks the groups by its own values: its groups, and what its "Autres" holds, may differ.
function besideOf(other: DataResult, keys: ReadonlySet<string>) {
  const marks = new Map(marksOf(other).map((mark) => [mark.key, mark]));
  const same = marks.size === keys.size && [...keys].every((key) => marks.has(key));
  const folds = marks.has(OTHERS);
  const textOf = (key: string): string => {
    const mark = marks.get(key);
    if (mark?.masked || other.totalMasked) return 'protégé';
    if (key === OTHERS && !same) return 'non comparable';
    if (!mark && folds) return 'non détaillé';
    return mark?.value == null ? MISSING : write(mark.value, other);
  };
  const unseen = [...marks.values()].filter(({ key }) => !keys.has(key) || (key === OTHERS && !same));
  const names = unseen.map(({ label }) => clean(label, 40));
  const [listed, more] = names.length > 4 ? [names.slice(0, 3), names.length - 3] : [names, 0];
  const parts = [
    ...(names.length > 0
      ? [`non affichés : ${listed.join(', ')}${more > 0 ? ` et ${more} autres` : ''}`]
      : []),
    ...(folds && [...keys].some((key) => key !== OTHERS && !marks.has(key))
      ? ['«\u00a0non détaillé\u00a0» : dans «\u00a0Autres\u00a0» ou sans donnée']
      : []),
  ];
  return { textOf, note: parts.length > 0 ? `${clean(other.name, 60)} : ${parts.join(' ; ')}` : null };
}
// Five equal steps between the lowest and the highest.
const classOf = (value: number, low: number, high: number) =>
  (high > low ? Math.min(4, Math.floor(((value - low) / (high - low)) * 5)) : 2) as 0 | 1 | 2 | 3 | 4;

const count = (n: number, one: string, many: string) => `${n} ${n < 2 ? one : many}`;
type Cut = Pick<TableView, 'cut' | 'cutOthers'>;
/** What is left out of a table that only shows its first rows. */
function cutAfter({ rows, cut, cutOthers }: TableView, shown: number): Cut {
  const left = rows.slice(shown);
  return {
    cut: left.reduce((sum, { holds = 1 }) => sum + holds, cut),
    ...(cutOthers || left.some(({ holds }) => holds === 0) ? { cutOthers: true } : {}),
  };
}
const OTHERS_TOO = '«\u00a0Autres\u00a0»';
function cutText({ cut, cutOthers }: Cut): string | null {
  if (!cutOthers)
    return cut > 0 ? count(cut, 'ligne n’est pas affichée', 'lignes ne sont pas affichées') : null;
  if (cut === 0) return `${OTHERS_TOO} n’est pas affiché`;
  return `${count(cut, 'ligne', 'lignes')} et ${OTHERS_TOO} ne sont pas affichées`;
}

// Capitals at the size of small ones. What is between parentheses is a unit, whose case has a meaning.
const HEAD = 0.8;
const capitals = (name: string) => name.replace(/^[^(]*/, (start) => start.toLocaleUpperCase('fr'));

type Column = {
  kind: TableView['columns'][number]['kind'];
  align: 'left' | 'right';
  x: number;
  width: number;
  // Of the texts, on the left of a bar or on the right of an arrow.
  text: number;
  head: string[];
};
type Layout = {
  columns: Column[];
  head: number;
  tops: number[];
  lines: string[][][];
  bottom: number;
  count: number;
};

// The name of a column and its unit, "" without one.
function partsOf(head: string): [string, string] {
  const at = head.endsWith(')') ? head.lastIndexOf(' (') : -1;
  return at < 0 ? [head, ''] : [head.slice(0, at), head.slice(at + 1)];
}
// Last resort before no table at all: `cutHeads`.
function layOut(pen: Pen, view: TableView, cutHeads: boolean): Layout | null {
  const { columns, rows, notes } = view;
  const { em, line, width, height, size } = pen;
  const gap = 1.4 * em;
  const measureHead = (text: string) => pen.measure(text, 700, HEAD * size);
  const heads = columns.map(({ name }) => capitals(clean(name)));
  const sizes = columns.map(({ kind }, i) => {
    const head = measureHead(heads[i] as string);
    const word = max((heads[i] as string).split(' ').map(measureHead));
    const text = max(rows.map(({ cells }) => (cells[i] == null ? 0 : pen.measure(clean(cells[i], 300)))));
    const missing = rows.some(({ cells }) => cells[i] == null) ? 3 * em : 0;
    // On two lines at least for a long name.
    const whole = Math.max(word, 0.55 * head);
    const [, unit] = partsOf(heads[i] as string);
    const narrow = cutHeads ? Math.min(whole, Math.max(6 * em, Math.min(measureHead(unit), 14 * em))) : whole;
    if (kind === 'text')
      return { text, least: Math.min(Math.max(text, word), 6 * em), wish: Math.max(text, head) };
    if (kind === 'spark') return { text: 0, least: 5 * em, wish: Math.max(9 * em, head) };
    const own = Math.max(text, missing);
    const extra =
      kind === 'bar' ? 4.5 * em : kind === 'change' ? 1.1 * em + pen.measure('hausse') + 0.8 * em : 0;
    const least = Math.max(own + extra, narrow);
    return { text: own, least, wish: Math.max(least, head, kind === 'bar' ? own + 12 * em : 0) };
  });
  const gaps = (columns.length - 1) * gap;
  const least = sizes.reduce((sum, one) => sum + one.least, gaps);
  if (least > width + 0.001) return null;
  const wanted = sizes.reduce((sum, one) => sum + one.wish - one.least, 0);
  const share = wanted > 0 ? Math.min(1, (width - least) / wanted) : 0;
  const rest = Math.max(0, width - least - share * wanted) / columns.length;
  const headIn = (name: string, own: number) => {
    const whole = wrap(name, own, 2, measureHead);
    if (whole.join(' ') === name || !cutHeads) return whole;
    // The unit is kept: without it, the figures have no meaning.
    return partsOf(name).flatMap((part) => (part ? wrap(part, own, 1, measureHead) : []));
  };
  let x = 0;
  const laid = columns.map(({ kind, align }, i): Column => {
    const { text, least, wish } = sizes[i] as (typeof sizes)[number];
    const own = least + share * (wish - least) + rest;
    const column = { kind, align, x, width: own, text, head: headIn(heads[i] as string, own) };
    x += own + gap;
    return column;
  });
  if (!cutHeads && laid.some((column, i) => column.head.join(' ') !== heads[i])) return null;
  const head = max(laid.map((column) => column.head.length)) * HEAD * line + 0.5 * em;

  const isNamed = laid[0]?.kind === 'text';
  const names = isNamed
    ? namesOf(
        rows.map(({ cells }) => clean(cells[0] ?? '', 300)),
        laid[0]?.width ?? 0,
        2,
        pen,
      )
    : [];
  if (!names) return null;
  const written = rows.map(({ cells }, r) =>
    laid.map(({ kind, width }, i) => {
      const cell = cells[i];
      if (cell == null || kind === 'spark') return [];
      if (i === 0 && isNamed) return names[r] as string[];
      return kind === 'text' ? wrap(clean(cell, 300), width, 2, pen.measure) : [clean(cell, 300)];
    }),
  );
  const heights = written.map(
    (row) => 1.5 * em + (Math.max(1, max(row.map(({ length }) => length))) - 1) * line,
  );
  const until = (limit: number) => {
    let [bottom, shown] = [head, 0];
    while (shown < rows.length && bottom + (heights[shown] as number) <= limit + 0.001)
      bottom += heights[shown++] as number;
    return shown;
  };
  const foot = (shown: number) => footOf(pen, rows.slice(0, shown), cutAfter(view, shown), notes);
  let shown = until(height);
  // The note takes the place of a row, which adds one to what it says.
  for (;;) {
    const note = foot(shown);
    if (!note) return null;
    const fits = until(height - note.height);
    if (fits >= shown) break;
    shown = fits;
  }
  if (shown === 0 && rows.length > 0) return null;
  const tops = heights.slice(0, shown).map((_, i) => head + heights.slice(0, i).reduce((a, b) => a + b, 0));
  const bottom = head + heights.slice(0, shown).reduce((a, b) => a + b, 0);
  return { columns: laid, head, tops, lines: written, bottom, count: shown };
}
const SCALE = 'Tendance : échelle propre à chaque ligne';
// What the reader must know under the rows. Null: it does not fit.
function footOf(pen: Pen, rows: TableView['rows'], cut: Cut, sentences: readonly string[] = []) {
  const missing = cutText(cut);
  const said = [...(rows.some(({ spark }) => spark) ? [SCALE] : []), ...sentences];
  const wrapped = said.map((one) => wrap(one, pen.width, 5, pen.measure));
  if (wrapped.some((lines, i) => lines.join(' ') !== said[i])) return null;
  const notes = legend(pen, [
    ...(rows.some(({ masked, hatched }) => masked || hatched)
      ? [{ mark: 'hatch', label: PROTECTED } as const]
      : []),
    ...(missing ? [{ mark: 'none', label: missing } as const] : []),
    ...wrapped.flat().map((label) => ({ mark: 'none', label }) as const),
  ]);
  // A thinner space than above a drawing: here it is above the notes.
  return notes && { nodes: notes.nodes, height: Math.max(0, notes.height - 0.2 * pen.em) };
}

const fitted = (context: DrawContext, view: TableView) => {
  let layout: Layout | null = null;
  const attempt = (cutMiddle: boolean, cutHeads: boolean) =>
    fit(context, context.body, (pen) => {
      layout = layOut({ ...pen, cutMiddle }, view, cutHeads);
      return layout && draw(pen, view, layout);
    });
  const drawing = attempt(false, false) ?? attempt(true, false) ?? attempt(true, true);
  return { drawing, layout: layout as Layout | null };
};
/** The table as it is drawn in this frame: whole rows, and the number of those that are left out. */
export function fitTable(view: TableView, context: DrawContext): TableView {
  const shown = fitted(context, view).layout?.count ?? 0;
  return { ...view, rows: view.rows.slice(0, shown), ...cutAfter(view, shown) };
}
export function renderTable(view: TableView, context: DrawContext): SvgNode {
  if (view.rows.length === 0) return message(context, 'Aucune donnée');
  return fitted(context, view).drawing ?? message(context, 'Cadre trop petit pour ce tableau');
}

function draw(pen: Pen, view: TableView, layout: Layout): SvgNode[] {
  const { em, line, size, width, theme } = pen;
  const { text, muted, background, good, bad, accent } = theme.colors;
  const { columns, head, tops, bottom, count } = layout;
  const rows = view.rows.slice(0, count);
  const color = theme.series[0] as string;
  const valued = columns.findIndex(({ kind }) => kind === 'number' || kind === 'bar');
  // One zero for all the bars, and room on its left only for negative values.
  const lengths = view.rows.map((row) => row.bar ?? 0);
  const [low, high] = [Math.min(0, ...lengths), Math.max(0, ...lengths)];
  const hidden: Parameters<typeof hatch>[0][number][] = [];
  const nodes: SvgNode[] = columns.flatMap(({ head: lines, align, x, width, kind, text: own }) => {
    // Above its figures, which are on the left of the bars.
    const isBar = kind === 'bar' && max(lines.map((one) => pen.measure(one, 700, HEAD * size))) <= own;
    const right = align === 'right' ? x + (isBar ? own : width) : x;
    return lines.map((one, i) =>
      pen.write(
        kind === 'bar' && !isBar ? x : right,
        head - 0.5 * em - (lines.length - 1 - i) * HEAD * line - 0.28 * HEAD * em,
        one,
        {
          ...{ size: HEAD * size, weight: 700, fill: muted },
          ...(align === 'right' && !(kind === 'bar' && !isBar) ? { anchor: 'end' } : {}),
        },
      ),
    );
  });
  const rule = (ys: readonly number[], stroke: string, weight: number) =>
    element('path', {
      d: ys.map((y) => `M0,${round(y)}H${round(width)}`).join(''),
      ...{ fill: 'none', stroke, 'stroke-width': weight },
    });
  const rules = [
    ...(tops.length > 1 ? [rule(tops.slice(1), theme.colors.line, theme.strokes.hairline)] : []),
    rule([head, bottom], muted, theme.strokes.line),
  ];
  for (const [r, row] of rows.entries()) {
    const top = tops[r] as number;
    const height = (tops[r + 1] ?? bottom) - top;
    const middle = top + 0.75 * em;
    const baseline = middle + MIDDLE * em;
    for (const [c, column] of columns.entries()) {
      const { kind, align, x, width, text: own } = column;
      const cell = row.cells[c];
      // The end of the figures.
      const right = kind === 'bar' ? x + own : x + width;
      const isHeat = c === valued && row.heat !== undefined;
      const fill = isHeat ? (theme.palettes.sequential[row.heat as number] as string) : background;
      if (cell == null) {
        if (row.masked) {
          const box = {
            x,
            y: middle - 0.45 * em,
            width: kind === 'bar' ? width : Math.min(width, 3 * em),
            height: 0.9 * em,
          };
          hidden.push(kind === 'bar' || align === 'left' ? box : { ...box, x: x + width - box.width });
        } else {
          const at = align === 'left' ? x : right;
          nodes.push(
            pen.write(at, baseline, MISSING, { fill: muted, ...(align === 'left' ? {} : { anchor: 'end' }) }),
          );
        }
        continue;
      }
      if (kind === 'spark') {
        if (row.spark) {
          const box = { x, y: middle - 0.5 * em, width: Math.min(width, 12 * em), height: em };
          nodes.push(...spark(row.spark, box, color, accent));
          const step = box.width / row.spark.length;
          for (const i of row.hatched ?? []) hidden.push({ ...box, x: x + i * step, width: step });
        } else nodes.push(pen.write(x, baseline, clean(cell, 300)));
        continue;
      }
      if (isHeat) {
        const wide = Math.max(own, 3.5 * em) + 0.8 * em;
        const from = Math.max(0, x - 0.4 * em, right + 0.4 * em - wide);
        const to = Math.min(pen.width, right + 0.4 * em);
        nodes.push(bar({ x: from, y: top + 0.1, width: to - from, height: height - 0.2 }, fill));
      }
      const ink = contrastRatio(text, fill) >= contrastRatio(background, fill) ? text : background;
      const sense = kind === 'change' ? row.change?.sense : undefined;
      const tone = sense === 'good' ? good : sense === 'bad' ? bad : ink;
      const options = {
        ...(tone === text ? {} : { fill: tone }),
        ...(align === 'right' ? { anchor: 'end' as const } : {}),
      };
      for (const [i, one] of (layout.lines[r]?.[c] ?? []).entries())
        nodes.push(pen.write(align === 'right' ? right : x, baseline + i * line, one, options));
      if (kind === 'change' && row.change) {
        const start = right - own - 0.8 * em - pen.measure('hausse') - 1.1 * em;
        nodes.push(
          element('path', { d: arrow(row.change.word, start, middle, em), fill: tone }),
          pen.write(start + 1.1 * em, baseline, row.change.word, tone === text ? {} : { fill: tone }),
        );
      }
      if (kind === 'bar' && row.bar !== undefined) {
        const from = x + own + 0.7 * em;
        const scale = (x + width - from) / (high - low || 1);
        const [zero, end] = [from - low * scale, from + (row.bar - low) * scale];
        nodes.push(
          bar(
            { x: Math.min(zero, end), y: middle - 0.4 * em, width: Math.abs(end - zero), height: 0.8 * em },
            color,
          ),
        );
      }
    }
  }
  if (hidden.length > 0) nodes.push(hatch(hidden, muted));
  const notes = footOf(pen, rows, cutAfter(view, count), view.notes);
  if (notes && notes.nodes.length > 0)
    nodes.push(element('g', { transform: `translate(0 ${round(bottom + 0.3 * em)})` }, notes.nodes));
  return [...rules, ...nodes];
}
// Its own scale for each row: it shows a movement, the figures are beside it.
function spark(
  values: readonly (number | null)[],
  { x, y, width, height }: { x: number; y: number; width: number; height: number },
  color: string,
  accent: string,
): SvgNode[] {
  const known = values.filter((value) => value !== null);
  const [low, high] = [Math.min(...known), Math.max(...known)];
  const place = (value: number, i: number) => {
    const up = high > low ? (value - low) / (high - low) : 0.5;
    return `${round(x + ((i + 0.5) / values.length) * width)},${round(y + height - up * height)}`;
  };
  const d = values.map((value, i) => {
    if (value === null) return '';
    const [before, after] = [values[i - 1] ?? null, values[i + 1] ?? null];
    return `${before === null ? 'M' : 'L'}${place(value, i)}${before === null && after === null ? 'h0' : ''}`;
  });
  const last = values.findLastIndex((value) => value !== null);
  const line = { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
  return [
    element('path', { d: d.join(''), ...line, stroke: color, 'stroke-width': 0.35 }),
    element('path', {
      d: `M${place(values[last] as number, last)}h0`,
      ...line,
      stroke: accent,
      'stroke-width': 1.2,
    }),
  ];
}
// The shapes of the key figures.
function arrow(word: TableChange['word'], x: number, middle: number, em: number): string {
  const [left, center, right] = [x, x + 0.35 * em, x + 0.7 * em].map(round);
  const [top, bottom] = [middle - 0.3 * em, middle + 0.3 * em].map(round);
  if (word === 'hausse') return `M${left},${bottom}H${right}L${center},${top}Z`;
  if (word === 'baisse') return `M${left},${top}H${right}L${center},${bottom}Z`;
  const bars = [middle - 0.2 * em, middle + 0.08 * em].map(round);
  return bars.map((y) => `M${left},${y}H${right}v${round(0.12 * em)}H${left}Z`).join('');
}

// Below the 2,000 characters of a text alternative.
const LONGEST = 1900;
/** Give it the table of `fitTable`: it reads the rows that are there. */
export function describeTable(title: string, view: TableView): string {
  const { columns, rows, cut, notes = [] } = view;
  const missing = cutText(view);
  const name = clean(title);
  const names = columns.map((column) => clean(column.name, 60));
  const about = `Tableau${name ? ` « ${name} »` : ''}. ${count(rows.length + cut, 'ligne', 'lignes')}, ${count(columns.length, 'colonne', 'colonnes')}.`;
  const end = [...(missing ? [missing] : []), ...notes].map((note) => ` ${note}.`).join('');
  let text = about;
  for (const [i, { cells, change, masked }] of rows.entries()) {
    const said = cells.flatMap((cell, c) => {
      const kind = columns[c]?.kind;
      const value = cell === null ? (masked ? PROTECTED : 'non disponible') : clean(cell, 100);
      const word = kind === 'change' && change && cell !== null ? `${change.word} ` : '';
      return c === 0 && kind === 'text' ? [] : [`${names[c] ? `${names[c]} ` : ''}${word}${value}`];
    });
    const first = columns[0]?.kind === 'text' ? `${clean(cells[0] ?? '', 100) || '—'} : ` : '';
    const sentence = ` ${first}${said.join(', ')}.`.replace(/\.\.$/, '.');
    if (text.length + sentence.length + end.length > LONGEST) {
      const left = cutAfter(view, i);
      const more = left.cut > 0 ? [count(left.cut, 'autre ligne', 'autres lignes')] : [];
      const rest = ` Et ${[...more, ...(left.cutOthers ? [OTHERS_TOO] : [])].join(' et ')}.`;
      return `${text}${rest}${notes.map((note) => ` ${note}.`).join('')}`;
    }
    text += sentence;
  }
  return text + end;
}
