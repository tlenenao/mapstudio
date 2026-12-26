// Pages composed without a browser: every letter has the same width.
import { inputOf, renderChart, renderKpi } from '../../charts/index.ts';
import { contextOf, measureText, resultOf } from '../../charts/testing/index.ts';
import { GRID_TEMPLATE, type Grid, layoutPage } from '../../layout/index.ts';
import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  convert,
  type DataRequest,
  type DataResult,
  DEFAULT_THEME,
  type Definition,
  type FrozenLine,
  type FrozenParagraph,
  neutralOptions,
  neutralRequest,
  newDefinition,
  type PageTheme,
  type Paragraph,
  type Placement,
  pageOf,
  type Rect,
  type SlotId,
  slotIdSchema,
  type TextRole,
} from '../../schema/index.ts';
import { newMapBlock } from '../../style/neutral.ts';
import { styleOf } from '../../text/index.ts';
import type { CheckInput } from '../index.ts';

type Frame = { width: number; theme: PageTheme; body: number };
function freeze(
  text: readonly Paragraph[],
  role: TextRole,
  { width, theme, body }: Frame,
): FrozenParagraph[] {
  let y = 0;
  return text.map(({ kind, runs }) => {
    const { tag, style } = styleOf(role, kind, theme, body);
    const measure = (words: string) => measureText(words, style);
    const em = convert(style.size, 'pt', 'mm');
    const rows: string[] = [];
    for (const word of runs
      .map((run) => run.text)
      .join('')
      .split(' ')) {
      const longer = rows.length > 0 ? `${rows.at(-1)} ${word}` : word;
      if (rows.length > 0 && measure(longer) <= width) rows[rows.length - 1] = longer;
      else rows.push(word);
    }
    const row = em * style.lineHeight;
    const lines = rows
      .filter((words) => words !== '')
      .map((words, i): FrozenLine => {
        const baseline = (i + 0.5) * row + 0.3 * em;
        return { runs: [{ text: words }], x: 0, width: measure(words), baseline, wordSpacing: 0 };
      });
    const paragraph = { tag, style, y, height: Math.max(1, lines.length) * row, lines, key: 'k' };
    y += paragraph.height + 0.6 * em;
    return paragraph;
  });
}
const heightOf = (paragraphs: readonly FrozenParagraph[]) => {
  const last = paragraphs.at(-1);
  return last ? last.y + last.height : 0;
};

function contentOf(
  block: Block,
  { width, height }: Rect,
  { body }: Grid,
  theme: PageTheme,
  result: DataResult | undefined,
): ComputedBlock['content'] {
  if (block.type === 'text')
    return { kind: 'text', paragraphs: freeze(block.text, block.role, { width, theme, body }) };
  if (block.type === 'shape' && block.paint.kind === 'solid')
    return {
      kind: 'shape',
      shape: block.shape === 'line' ? 'line' : 'rectangle',
      fill: block.paint.color ?? theme.colors.line,
    };
  if (block.type === 'map')
    return { kind: 'map', files: { pdf: null, svg: null }, background: theme.colors.surface };
  const isChart = block.type === 'chart' && result !== undefined;
  const title: Paragraph[] = isChart
    ? [{ kind: 'heading', align: 'left', runs: [{ text: block.title ?? result.name }] }]
    : [];
  const caption = freeze(title, 'subtitle', { width, theme, body });
  const y = Math.min(isChart ? heightOf(caption) + convert(body / 2, 'pt', 'mm') : 0, 0.9 * height);
  const context = { ...contextOf(width, height - y, body), theme };
  const fill = theme.colors.surface;
  return {
    kind: 'drawing',
    caption,
    drawingRect: { x: 0, y, width, height: height - y },
    drawing: isChart
      ? renderChart(block.kind, inputOf(result, { options: block.options }), context)
      : block.type === 'kpi' && result
        ? renderKpi(block.label ?? '', result, context)
        : {
            tag: 'svg',
            attributes: { viewBox: `0 0 ${width} ${height}` },
            children: [{ tag: 'rect', attributes: { x: 0, y: 0, width, height, fill }, children: [] }],
          },
  };
}

export type Extra = Partial<Pick<CheckInput, 'results' | 'images' | 'template'>> & { theme?: PageTheme };
export function composed(definition: Definition, extra: Extra = {}): CheckInput {
  const { theme = DEFAULT_THEME, template = GRID_TEMPLATE, images = new Map() } = extra;
  const page = pageOf(definition);
  const { format } = definition.parameters;
  const results =
    extra.results ??
    new Map(
      page.blocks.flatMap(({ id, type }) => (type === 'kpi' || type === 'chart' ? [[id, resultOf()]] : [])),
    );
  const layout = layoutPage(page, template, format, definition.template.density, (block, width, { body }) =>
    block.type === 'text' ? heightOf(freeze(block.text, block.role, { width, theme, body })) : 0,
  );
  const inSlots = page.blocks
    .filter(({ placement }) => placement.mode === 'grid')
    .toSorted((a, b) => rankOf(a) - rankOf(b));
  const free = page.blocks.filter(({ placement }) => placement.mode === 'free');
  const blocks = [...inSlots, ...free.toSorted((a, b) => rankOf(a) - rankOf(b))].flatMap(
    (block): ComputedBlock[] => {
      const rect = layout.rects[block.id];
      if (!rect) return [];
      const alt = block.type === 'kpi' || block.type === 'chart' ? 'Réparations' : block.alt;
      return [
        {
          ...{ id: block.id, rect, alt },
          rotation: block.placement.mode === 'free' ? block.placement.rotation : 0,
          content: contentOf(block, rect, layout.grid, theme, results.get(block.id)),
        },
      ];
    },
  );
  return {
    ...{ definition, layout, template, results, images },
    document: {
      ...{ version: 2, title: 'Bilan', language: 'fr', bleed: 3, theme, files: [] },
      pages: [{ title: 'Bilan', format, blocks }],
      metadata: { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1, sources: [], dataDate: null },
    },
  };
}
const rankOf = ({ placement }: Block) =>
  placement.mode === 'free'
    ? placement.z
    : slotIdSchema.options.indexOf(placement.slot) * 1000 + placement.order;
/** The page of a changed definition, really composed again. */
export const recompose = (
  { document, results, images, template }: CheckInput,
  definition: Definition,
): CheckInput => composed(definition, { theme: document.theme, results, images, template });

export const inSlot = (
  slot: SlotId,
  order = 0,
  span: Extract<Placement, { mode: 'grid' }>['span'] = null,
): Placement => ({ mode: 'grid', slot, order, span });
export const freely = (
  x: number,
  y: number,
  width: number,
  height: number,
  rotation = 0,
  z = 0,
): Placement => ({
  mode: 'free',
  slot: null,
  density: null,
  rect: { x, y, width, height },
  ...{ rotation, z },
});

const common = { mode: 'auto', alt: null, group: null } as const;
const REQUEST: DataRequest = {
  ...neutralRequest(),
  ...{ indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
};
export const textBlock = (
  id: string,
  placement: Placement,
  words = 'Bilan',
  role: TextRole = 'body',
): BlockOf<'text'> => ({
  ...{ ...common, id, type: 'text', role, placement },
  text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
});
export const kpiBlock = (id: string, placement: Placement): BlockOf<'kpi'> => ({
  ...{ ...common, id, type: 'kpi', placement, label: null, kind: 'figure', target: null },
  data: { from: 'catalogue', request: REQUEST },
});
export const chartBlock = (
  id: string,
  placement: Placement,
  kind: BlockOf<'chart'>['kind'] = 'bar',
): BlockOf<'chart'> => ({
  ...{ ...common, id, type: 'chart', placement, kind, title: null, options: neutralOptions() },
  data: { from: 'catalogue', request: REQUEST },
});
export const shapeBlock = (
  id: string,
  placement: Placement,
  color: string | null = null,
  shape: BlockOf<'shape'>['shape'] = 'rectangle',
): BlockOf<'shape'> => ({
  ...{ ...common, id, type: 'shape', placement, shape, paint: { kind: 'solid', color } },
});
export const imageBlock = (
  id: string,
  placement: Placement,
  crop = { x: 0, y: 0, width: 1, height: 1 },
): BlockOf<'image'> => ({
  ...{ ...common, id, type: 'image', placement, asset: 'photo', crop, tone: 'original', alt: 'Un atelier' },
});
export const mapBlock = (id: string, placement: Placement): BlockOf<'map'> => ({
  ...newMapBlock(id, placement, '0'.repeat(32)),
  ...{ ...common, alt: 'Carte' },
});

export const pageWith = (
  blocks: Block[],
  change: (definition: Definition) => void = () => {},
): Definition => {
  const definition = {
    ...newDefinition('page-1'),
    pages: [{ id: 'page-1', grid: null, blocks }] as [Definition['pages'][0]],
  };
  change(definition);
  return definition;
};
