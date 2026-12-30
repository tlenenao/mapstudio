import {
  type Block,
  type BlockOf,
  type ChartInput,
  type ComputedBlock,
  colorOfIndicator,
  convert,
  type DataResult,
  DEFAULT_THEME,
  type DrawContext,
  describeChart,
  describeFigure,
  describeTable,
  formatNumber,
  type Grid,
  type PageTheme,
  type Rect,
  type RichText,
  readable,
  renderChart,
  renderFigure,
  renderTable,
  type SvgNode,
  type TextRole,
} from '@mapstudio/core';
import { typedDay } from '../blocks/sources.ts';
import { type BlockData, type DataBlock, inputIn, isData, type Loaded, shownIn } from '../data/bindings.ts';
import { heightOf, type Measurer } from '../text/freeze.ts';
import { texts } from '../texts.ts';

export type { BlockData } from '../data/bindings.ts';
export type ContentContext = {
  rect: Rect;
  grid: Grid;
  theme: PageTheme;
  data: BlockData | null;
  measurer: Measurer;
  // Of a text, when its template writes it as another one.
  role?: TextRole;
  // The figure that stands out is as large as its frame allows, and the others of one row have one size.
  isHero?: boolean;
  // The smallest text that is read, in points: for a name that would be cut.
  least?: number;
  // Nothing beside it: larger, and in the middle.
  isPoster?: boolean;
  // Of the options of a chart.
  icon?: ChartInput['icon'];
};
/** The drawing of a block: how it was made, and where it is in the frame. */
export type Space = {
  context: DrawContext;
  x: number;
  y: number;
  // Of a key figure alone in its frame: where its value is written, from the top, and what is free under its words.
  figure?: { baseline: number; free: number };
};
const spaces = new WeakMap<SvgNode, Space>();
export const spaceOf = (drawing: SvgNode): Space | undefined => spaces.get(drawing);

const surface = ({ width, height }: Pick<Rect, 'width' | 'height'>, theme: PageTheme): SvgNode => ({
  tag: 'rect',
  attributes: { x: 0, y: 0, width, height, fill: theme.colors.surface },
  children: [],
});

type Drawn = Extract<ComputedBlock['content'], { kind: 'drawing' }>;
/** The key figures of one row, whose values are all written on the line of the lowest one: one that is smaller to fit would be higher. */
export function onOneLine(row: readonly ComputedBlock['content'][]): ComputedBlock['content'][] {
  const figureIn = (content: ComputedBlock['content']) =>
    content.kind === 'drawing' ? spaceOf(content.drawing)?.figure : undefined;
  const line = Math.max(...row.map((content) => figureIn(content)?.baseline ?? 0));
  return row.map((content) => {
    const figure = figureIn(content);
    const by = figure ? Math.min(line - figure.baseline, figure.free) : 0;
    if (by < 0.01) return content;
    const { drawing } = content as Drawn;
    // Its panel stays.
    const words = drawing.children.at(-1) as SvgNode;
    const lowered: SvgNode = {
      tag: 'g',
      attributes: { transform: `translate(0 ${by})` },
      children: words.children,
    };
    const next = {
      ...drawing,
      children: [...drawing.children.slice(0, -1), { ...words, children: [lowered] }],
    };
    spaces.set(next, spaces.get(drawing) as Space);
    return { ...content, drawing: next } as Drawn;
  });
}

/** An empty area, where something will be, or should have been. */
export function blank({ width, height }: Rect, theme: PageTheme): ComputedBlock['content'] {
  const attributes = { viewBox: `0 0 ${width} ${height}` };
  return {
    ...{ kind: 'drawing', caption: [], drawingRect: { x: 0, y: 0, width, height } },
    drawing: { tag: 'svg', attributes, children: [surface({ width, height }, theme)] },
  };
}

// "Zone" becomes "zone", but an acronym stays as it is.
const lower = (name: string) =>
  /^\p{Lu}\p{Lu}/u.test(name) ? name : name.replace(/^./u, (first) => first.toLowerCase());
function titleOf(block: DataBlock, { name, grouping }: DataResult): string {
  // A key figure writes its own name, under its value.
  if (block.type === 'kpi') return '';
  if (block.title) return block.title;
  const { by, units } = texts.blocks;
  if (grouping.kind === 'none') return name;
  return by(name, grouping.kind === 'time' ? units[grouping.unit] : lower(grouping.name));
}

/** What must be said beside the values. */
function mentionsOf({ type }: DataBlock, { result, others, reference, shapes }: Loaded): string {
  const { provisional, against, typed } = texts.blocks.mentions;
  const isProvisional = [result, ...others, reference].some((one) => one?.provisional);
  // A map draws them, without a value.
  const left = shapes ? 0 : Math.max(...[result, ...others].map(({ uncodedZones = 0 }) => uncodedZones));
  return [
    result.typed ? typed(typedDay(result)) : '',
    isProvisional ? provisional : '',
    left > 0 ? texts.entities.withoutCode(left).replace(/\.$/, '') : '',
    // The forms of chart that compare draw it. Not the others: beside their groups, it could give a hidden one away.
    type === 'kpi' && reference && reference.total !== null
      ? against(reference.name, formatNumber(reference.total, reference))
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

// Closer to the paper: a drawing has no opacity.
const PALE = 0.45;
export function paler(theme: PageTheme): PageTheme {
  const { background } = theme.colors;
  const channel = (color: string, at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  const mix = (color: string) =>
    `#${[1, 3, 5]
      .map((at) => {
        const paper = channel(background, at);
        const value = Math.round(paper + (channel(color, at) - paper) * PALE);
        return value.toString(16).padStart(2, '0');
      })
      .join('')}`;
  const { colors } = theme;
  return {
    ...theme,
    series: theme.series.map(mix),
    neutrals: theme.neutrals.map(mix),
    palettes: {
      sequential: theme.palettes.sequential.map(mix),
      diverging: theme.palettes.diverging.map(mix),
    },
    colors: {
      ...colors,
      ...{ surface: mix(colors.surface), text: mix(colors.text), muted: mix(colors.muted) },
      ...{ line: mix(colors.line), primary: mix(colors.primary), accent: mix(colors.accent) },
      ...{ good: mix(colors.good), bad: mix(colors.bad) },
    },
  };
}

type Room = { side: number; top: number; after: number; bottom: number };
/** Around the title and the drawing, in shares of the text size. `after`: between the two. */
function roomOf({ ref, panel, space, strokes }: PageTheme, em: number, isTitled: boolean): Room {
  if (ref === DEFAULT_THEME.ref) return { side: 0, top: 0, after: em / 2, bottom: 0 };
  const pad = space * em;
  if (panel === 'none') return { side: 0, top: strokes.accent + 0.4 * pad, after: 0.5 * pad, bottom: 0 };
  if (panel === 'surface') return { side: pad, top: 0.8 * pad, after: 0.6 * pad, bottom: 0.8 * pad };
  return isTitled
    ? { side: pad, top: BAND * em, after: BAND * em + 0.7 * pad, bottom: 0.7 * pad }
    : { side: pad, top: (STRIPE + 0.7) * pad, after: 0.5 * pad, bottom: 0.7 * pad };
}
// Of a solid panel, in shares of the text size: above and below the title, and the thickness without one.
const BAND = 0.4;
const STRIPE = 0.4;

// Corners rounded at the top, or everywhere. A drawing has no other way to say it.
function rounded(width: number, height: number, radius: number, isWhole: boolean, fill: string): SvgNode {
  const r = Math.min(radius, width / 2, height / (isWhole ? 2 : 1));
  const arc = (x: number, y: number) => `A${r},${r} 0 0 1 ${x},${y}`;
  const foot = isWhole ? `V${height - r}${arc(width - r, height)}H${r}${arc(0, height - r)}` : `V${height}H0`;
  const d = `M0,${r}${arc(r, 0)}H${width - r}${arc(width, r)}${foot}Z`;
  return { tag: 'path', attributes: { d, fill }, children: [] };
}
/** What is behind the title and the drawing. `band`: the height of the one of the title. */
function panelOf({ width, height }: Rect, band: number, theme: PageTheme): SvgNode[] {
  const { panel, colors, strokes, radius } = theme;
  const area = (height: number, fill: string): SvgNode => ({
    tag: 'rect',
    attributes: { x: 0, y: 0, width, height, fill },
    children: [],
  });
  if (panel === 'none') return [area(Math.min(strokes.accent, height), colors.text)];
  if (panel === 'surface') return [area(height, colors.surface)];
  return [
    rounded(width, height, radius, true, colors.surface),
    rounded(width, Math.min(band, height), radius, false, colors.primary),
  ];
}

/** A key figure in the colour of its indicator, as its charts, in the font and the weight of the titles, and in the middle of its panel. */
function figureOf(
  drawing: SvgNode,
  theme: PageTheme,
  // Null: it already takes the whole height.
  height: number | null,
  em: number,
  color: string,
  // Beside others, it is near the top of a high frame as they are.
  isMiddle: boolean,
): { children: SvgNode[]; figure?: { baseline: number; free: number } } {
  const isText = (node: SvgNode | string): node is SvgNode => typeof node !== 'string' && node.tag === 'text';
  const foot = Math.max(0, ...drawing.children.filter(isText).map(({ attributes: { y } }) => y ?? 0));
  const middle = height === null ? 0 : Math.max(0, (height - foot - 0.3 * em) / 2);
  const down = isMiddle ? middle : theme.panel === 'none' ? 0 : Math.min(middle, 2 * em);
  const children = drawing.children.map((node) =>
    isText(node) && node.attributes['font-weight'] === 700
      ? {
          ...node,
          attributes: {
            ...node.attributes,
            'font-family': `'${theme.fonts.title}'` as const,
            'font-weight': theme.titleWeight,
            fill: color,
          },
        }
      : node,
  );
  const value = drawing.children.filter(isText).find((node) => node.attributes['font-weight'] === 700);
  return {
    children: [{ tag: 'g', attributes: { transform: `translate(0 ${down})` }, children }],
    // None in a frame too small for it: its message stays where it is.
    ...(value && {
      figure: {
        baseline: down + (value.attributes.y ?? 0),
        free: height === null ? 0 : Math.max(0, height - down - foot - 0.3 * em),
      },
    }),
  };
}

async function dataContent(
  block: DataBlock,
  {
    rect,
    grid: { body },
    theme,
    data,
    measurer,
    isHero,
    least,
    isPoster = false,
    icon = null,
  }: ContentContext,
): Promise<ComputedBlock['content']> {
  const { width, height } = rect;
  const isFirst = theme.ref === DEFAULT_THEME.ref;
  const isSolid = theme.panel === 'solid';
  const loaded = shownIn(data);
  const result = loaded?.result;
  const words = result ? titleOf(block, result) : data?.status === 'error' ? data.message : texts.loading;
  const isTitled = result !== undefined && words !== '';
  // Less room in a small frame.
  const em = Math.min(convert(body, 'pt', 'mm'), width / 12, height / 6);
  const { side, top, after, bottom } = roomOf(theme, isFirst ? convert(body, 'pt', 'mm') : em, isTitled);
  const { colors } = theme;
  const titleAt = (size: number) =>
    measurer.freeze({
      text: words ? [{ kind: result ? 'heading' : 'body', align: 'left', runs: [{ text: words }] }] : [],
      role: result && isFirst ? 'subtitle' : 'body',
      ...{ width: width - 2 * side, body: size },
      // On its band, a title is written as on paper, in the colour that is read there.
      theme:
        isTitled && isSolid
          ? { ...theme, panel: 'none', colors: { ...colors, text: colors.onPrimary } }
          : theme,
    });
  let lines = await titleAt(body);
  // A long title leaves room for the drawing: as small as the text around it, not less.
  if (isHero !== undefined && result && heightOf(lines) > TITLE_SHARE * height)
    lines = await titleAt(SMALL_TITLE * body);
  const mentions = loaded ? mentionsOf(block, loaded) : '';
  const note = await measurer.freeze({
    text: mentions ? [{ kind: 'body', align: 'left', runs: [{ text: mentions }] }] : [],
    role: 'note',
    ...{ width: width - 2 * side, body, theme },
  });
  const noteTop = lines.length > 0 ? heightOf(lines) + after : 0;
  const written = [...lines, ...note.map((paragraph) => ({ ...paragraph, y: paragraph.y + noteTop }))];
  const caption = written.map((paragraph) => ({
    ...paragraph,
    y: paragraph.y + top,
    lines: paragraph.lines.map((line) => ({ ...line, x: line.x + side })),
  }));
  const above = top + noteTop + (note.length > 0 ? heightOf(note) + 0.3 * em : 0);
  // A frame lower than its title keeps a drawing, which says that it is too small.
  const y = Math.min(above, height * 0.9);
  const size = { width: width - 2 * side, height: height - y - Math.min(bottom, (height - y) / 2) };
  const drawn: PageTheme = {
    ...theme,
    // The colour of its indicator comes first.
    series: theme.series.map((_, i) => colorOfIndicator(theme, (data?.rank ?? 0) + i)),
    // What is hollow shows what is behind.
    colors: { ...colors, background: theme.panel === 'none' ? colors.background : colors.surface },
  };
  const isFigure = block.type === 'kpi' && !isFirst && !!result && result.total !== null;
  const { measureText } = measurer;
  // Room for a value of a few digits, its label and its change.
  const largest = convert(Math.min(size.height / 9.5, size.width / 13), 'mm', 'pt');
  const context: DrawContext = {
    size,
    isRoomy: isHero !== undefined,
    ...(least !== undefined && { least }),
    body:
      isHero && block.type === 'kpi' ? Math.min(Math.max(largest, body), (isPoster ? 4 : 3) * body) : body,
    // As `figureOf` writes it.
    measureText: isFigure
      ? (text, font) => {
          if (font.weight !== 700) return measureText(text, font);
          const width = (text: string) => measureText(text, { ...font, family: theme.fonts.title });
          return isHero === undefined ? width(text) : Math.max(width(text), width(USUAL));
        }
      : measureText,
    theme: data?.status === 'loading' ? paler(drawn) : drawn,
  };
  const drawing: SvgNode =
    !loaded || !result
      ? {
          tag: 'svg',
          attributes: { viewBox: `0 0 ${width} ${size.height}` },
          children: theme.panel === 'none' ? [surface(size, theme)] : [],
        }
      : block.type === 'kpi'
        ? renderFigure(block.kind, block.label ?? '', inputIn(block, loaded), context)
        : block.type === 'chart'
          ? renderChart(block.kind, { ...inputIn(block, loaded), icon }, context)
          : renderTable(inputIn(block, loaded), block.decor, context);
  if (isFirst) {
    spaces.set(drawing, { context, x: 0, y: 0 });
    return { kind: 'drawing', caption, drawingRect: { x: 0, y, ...size }, drawing };
  }
  const [own = colors.text] = context.theme.series;
  const made = isFigure
    ? figureOf(
        drawing,
        theme,
        block.kind === 'figure' ? size.height : null,
        em,
        readable(own, context.theme.colors.background, 4.5),
        // On the grid, as it has always been.
        isHero === undefined ? theme.panel !== 'none' : isPoster,
      )
    : null;
  const children = made?.children ?? drawing.children;
  const band = isTitled ? top + heightOf(lines) + BAND * em : STRIPE * em;
  const whole: SvgNode = {
    tag: 'svg',
    attributes: { ...drawing.attributes, viewBox: `0 0 ${width} ${height}` },
    children: [
      ...panelOf(rect, band, theme),
      { tag: 'g', attributes: { transform: `translate(${side} ${y})` }, children },
    ],
  };
  const figure = made && block.type === 'kpi' && block.kind === 'figure' ? made.figure : null;
  spaces.set(whole, {
    ...{ context, x: side, y },
    ...(figure && { figure: { ...figure, baseline: y + figure.baseline } }),
  });
  // The whole block, for what is behind.
  return { kind: 'drawing', caption, drawingRect: { x: 0, y: 0, width, height }, drawing: whole };
}

const TITLE_SHARE = 0.2;
const SMALL_TITLE = 0.8;

/** What a block asks for in a template that shares the room by need: a text to measure, and what goes around it. */
export function needOf(
  block: DataBlock,
  data: BlockData | null,
  { body }: Grid,
  width: number,
  theme: PageTheme,
): { text: RichText; width: number; body: number; more: number } {
  const em = convert(body, 'pt', 'mm');
  const loaded = shownIn(data);
  const isFigure = block.type === 'kpi';
  const words = loaded ? (isFigure ? block.label || loaded.result.name : titleOf(block, loaded.result)) : '';
  const { side, top, after, bottom } = roomOf(theme, em, !isFigure);
  // Under its title, a line for each group, and those of an axis or of a key.
  const rows = Math.min(loaded?.result.points.length ?? 0, 12);
  const drawing = isFigure ? FIGURE_ROOM : Math.max(7, 0.95 * rows + 2.5) + after / em;
  return {
    text: words ? [{ kind: isFigure ? 'body' : 'heading', align: 'left', runs: [{ text: words }] }] : [],
    ...{ width: width - 2 * side, body: isFigure ? body : SMALL_TITLE * body },
    more: top + bottom + drawing * em,
  };
}
// A value well above the size of its name, and its change.
const FIGURE_ROOM = 5;
/** From the top of a block to its title, for a text beside it to begin on the same line. */
export const titleTop = (theme: PageTheme, { body }: Grid): number =>
  roomOf(theme, convert(body, 'pt', 'mm'), true).top;

// As wide as most values.
const USUAL = '88,8 %';
export const isPlain = (shape: BlockOf<'shape'>['shape']) => shape === 'rectangle' || shape === 'line';
export async function contentOf(block: Block, context: ContentContext): Promise<ComputedBlock['content']> {
  const { rect, grid, theme, measurer, role: shown } = context;
  if (block.type === 'text') {
    const { text, role: own } = block;
    const role = shown ?? own;
    const paragraphs = await measurer.freeze({ text, role, width: rect.width, theme, body: grid.body });
    return { kind: 'text', paragraphs: [...paragraphs] };
  }
  if (block.type === 'shape' && block.paint.kind === 'solid' && isPlain(block.shape))
    return { kind: 'shape', shape: block.shape, fill: block.paint.color ?? theme.colors.line };
  if (isData(block)) return dataContent(block, context);
  // Until its own task draws it, a table typed on the page for example: the name of the type in a frame.
  const { width, height } = rect;
  return {
    kind: 'drawing',
    caption: [],
    drawingRect: { x: 0, y: 0, width, height },
    drawing: {
      tag: 'svg',
      attributes: { viewBox: `0 0 ${width} ${height}` },
      children: [
        surface(rect, theme),
        {
          tag: 'text',
          attributes: {
            x: width / 2,
            y: height / 2,
            fill: theme.colors.text,
            'text-anchor': 'middle',
            'font-family': `'${theme.fonts.body}'`,
            'font-size': convert(grid.body, 'pt', 'mm'),
          },
          children: [texts.editor.types[block.type]],
        },
      ],
    },
  };
}

/** `context`: of the drawing, where an annotation may find no room. Null for a text, which speaks for itself, and for a figure that is not there. */
export function altOf(block: Block, data: BlockData | null, context?: DrawContext): string | null {
  if (block.type === 'text') return null;
  if (!isData(block)) return block.alt;
  const loaded = shownIn(data);
  if (!loaded) return null;
  const describe = () => {
    const input = inputIn(block, loaded);
    if (block.type === 'kpi') return describeFigure(block.kind, block.label ?? '', input);
    if (block.type === 'chart') return describeChart(block.kind, input, context);
    return describeTable(titleOf(block, loaded.result), input, block.decor, context);
  };
  const { filter, indicator, name } = loaded.result;
  let alt = block.alt ?? describe();
  // Whoever wrote it: nobody else tells a reader that this is not every row, nor the catalogue.
  if (filter && !alt.includes(filter)) alt += ` ${texts.sources.filtered(name)}.`;
  if (indicator.startsWith('own.')) alt += ` ${texts.sources.own(name)}.`;
  // The most that a document holds.
  alt = alt.slice(0, 2000);
  return data?.status === 'loading' ? texts.blocks.updating(alt) : alt;
}
