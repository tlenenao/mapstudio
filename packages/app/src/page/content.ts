import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  convert,
  type DataResult,
  type DrawContext,
  describeChart,
  describeKpi,
  type Grid,
  inputOf,
  type PageTheme,
  type Rect,
  renderChart,
  renderKpi,
  type SvgNode,
} from '@mapstudio/core';
import type { BlockData } from '../data/useBlockData.ts';
import { heightOf, type Measurer } from '../text/freeze.ts';
import { texts } from '../texts.ts';

export type { BlockData } from '../data/useBlockData.ts';
export type ContentContext = {
  rect: Rect;
  grid: Grid;
  theme: PageTheme;
  data: BlockData | null;
  measurer: Measurer;
};
type DataBlock = BlockOf<'kpi' | 'chart'>;

/** What is on the page: the last value while the next one loads. */
export const shownResult = (data: BlockData | null): DataResult | undefined =>
  data?.status === 'ready' ? data.result : data?.status === 'loading' ? data.previous : undefined;

const surface = ({ width, height }: Pick<Rect, 'width' | 'height'>, theme: PageTheme): SvgNode => ({
  tag: 'rect',
  attributes: { x: 0, y: 0, width, height, fill: theme.colors.surface },
  children: [],
});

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

// Closer to the paper: a drawing has no opacity.
const PALE = 0.45;
function paler(theme: PageTheme): PageTheme {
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
    colors: {
      ...colors,
      ...{ surface: mix(colors.surface), text: mix(colors.text), muted: mix(colors.muted) },
      ...{ line: mix(colors.line), primary: mix(colors.primary), accent: mix(colors.accent) },
      ...{ good: mix(colors.good), bad: mix(colors.bad) },
    },
  };
}

async function dataContent(
  block: DataBlock,
  { rect: { width, height }, grid: { body }, theme, data, measurer }: ContentContext,
): Promise<ComputedBlock['content']> {
  const result = shownResult(data);
  const words = result ? titleOf(block, result) : data?.status === 'error' ? data.message : texts.loading;
  const caption = await measurer.freeze({
    text: words ? [{ kind: result ? 'heading' : 'body', align: 'left', runs: [{ text: words }] }] : [],
    role: result ? 'subtitle' : 'body',
    ...{ width, theme, body },
  });
  const above = caption.length > 0 ? heightOf(caption) + convert(body / 2, 'pt', 'mm') : 0;
  // A frame lower than its title keeps a drawing, which says that it is too small.
  const y = Math.min(above, height * 0.9);
  const size = { width, height: height - y };
  const context: DrawContext = {
    ...{ size, body, measureText: measurer.measureText },
    theme: data?.status === 'loading' ? paler(theme) : theme,
  };
  return {
    kind: 'drawing',
    caption: [...caption],
    drawingRect: { x: 0, y, ...size },
    drawing: !result
      ? {
          tag: 'svg',
          attributes: { viewBox: `0 0 ${width} ${size.height}` },
          children: [surface(size, theme)],
        }
      : block.type === 'kpi'
        ? renderKpi(block.label ?? '', result, context)
        : renderChart(block.kind, inputOf(result, { options: block.options }), context),
  };
}

const isPlain = (shape: BlockOf<'shape'>['shape']) => shape === 'rectangle' || shape === 'line';
export async function contentOf(block: Block, context: ContentContext): Promise<ComputedBlock['content']> {
  const { rect, grid, theme, measurer } = context;
  if (block.type === 'text') {
    const { text, role } = block;
    const paragraphs = await measurer.freeze({ text, role, width: rect.width, theme, body: grid.body });
    return { kind: 'text', paragraphs: [...paragraphs] };
  }
  if (block.type === 'shape' && block.paint.kind === 'solid' && isPlain(block.shape))
    return { kind: 'shape', shape: block.shape, fill: block.paint.color ?? theme.colors.line };
  if (block.type === 'kpi' || block.type === 'chart') return dataContent(block, context);
  // Until its own task draws it: the name of the type in a frame.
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
  if (block.type !== 'kpi' && block.type !== 'chart') return block.alt;
  const result = shownResult(data);
  if (!result) return null;
  const alt =
    block.alt ??
    (block.type === 'kpi'
      ? describeKpi(block.label ?? '', result)
      : describeChart(block.kind, inputOf(result, { options: block.options }), context));
  return data?.status === 'loading' ? texts.blocks.updating(alt) : alt;
}
