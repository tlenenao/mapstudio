import {
  type Block,
  type ComputedBlock,
  convert,
  type DataResult,
  type Grid,
  type PageTheme,
  type Rect,
} from '@mapstudio/core';
import type { Measurer } from '../text/freeze.ts';
import { texts } from '../texts.ts';

export type BlockData =
  { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; result: DataResult };
export type ContentContext = {
  rect: Rect;
  grid: Grid;
  theme: PageTheme;
  data: BlockData | null;
  measurer: Measurer;
  previous: ComputedBlock['content'] | null;
  sources: readonly DataResult['source'][];
};

export async function contentOf(
  block: Block,
  { rect, grid, theme, measurer }: ContentContext,
): Promise<ComputedBlock['content']> {
  if (block.type === 'text') {
    const { text, role } = block;
    const paragraphs = await measurer.freeze({ text, role, width: rect.width, theme, body: grid.body });
    return { kind: 'text', paragraphs: [...paragraphs] };
  }
  if (block.type === 'shape')
    return { kind: 'shape', shape: block.shape, fill: block.fill ?? theme.colors.line };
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
        {
          tag: 'rect',
          attributes: { x: 0, y: 0, width, height, fill: theme.colors.surface },
          children: [],
        },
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

// A text speaks for itself.
export function altOf(block: Block, _data: BlockData | null): string | null {
  return block.type === 'text' ? null : block.alt;
}
