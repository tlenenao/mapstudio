import {
  type ComputedBlock,
  type ComputedDocument,
  type ComputedPage,
  convert,
  FORMATS,
  type Rect,
} from '@mapstudio/core';
import { type CSSProperties, memo, type ReactNode } from 'react';
import { Drawing } from './Drawing.tsx';
import { FrozenText } from './FrozenText.tsx';
import styles from './page.module.css';

const px = (millimetres: number) => `${convert(millimetres, 'mm', 'px')}px`;
export const boxOf = ({ x, y, width, height }: Rect) => ({
  left: px(x),
  top: px(y),
  width: px(width),
  height: px(height),
});
// The whole style of a block: a gesture writes over it, then puts it back.
export const placeStyle = ({ rect, rotation }: Pick<ComputedBlock, 'rect' | 'rotation'>) => ({
  ...boxOf(rect),
  transform: rotation === 0 ? '' : `rotate(${rotation}deg)`,
});

// Points: the thickness of a line, along the longer side of its block.
const LINE = 1;
function shapeStyle({ width, height }: Rect, shape: 'rectangle' | 'line'): CSSProperties {
  if (shape === 'rectangle') return { inset: 0 };
  const thickness = convert(LINE, 'pt', 'mm');
  return boxOf(
    width >= height
      ? { x: 0, y: (height - thickness) / 2, width, height: thickness }
      : { x: (width - thickness) / 2, y: 0, width: thickness, height },
  );
}

function Content({ block, printing }: { block: ComputedBlock; printing: boolean }): ReactNode {
  const { content, alt, rect } = block;
  const named = alt === null ? { 'aria-hidden': true } : { role: 'img', 'aria-label': alt };
  switch (content.kind) {
    case 'text':
      return <FrozenText paragraphs={content.paragraphs} printing={printing} />;
    case 'drawing':
      return (
        <>
          <FrozenText paragraphs={content.caption} printing={printing} />
          <div className={styles.drawing} style={boxOf(content.drawingRect)}>
            <Drawing node={content.drawing} alt={alt} />
          </div>
        </>
      );
    // The files are laid over the page by the export.
    case 'map':
      return <div className={styles.fill} style={{ inset: 0, background: content.background }} {...named} />;
    case 'shape':
      return (
        <div
          className={styles.fill}
          style={{ ...shapeStyle(rect, content.shape), background: content.fill }}
          {...named}
        />
      );
  }
}

const isLine = ({ content }: ComputedBlock) => content.kind === 'shape' && content.shape === 'line';
const BlockView = memo(function BlockView({ block, printing }: { block: ComputedBlock; printing: boolean }) {
  return (
    <div
      data-block={block.id}
      data-line-shape={isLine(block) || undefined}
      className={styles.block}
      style={placeStyle(block)}
    >
      <Content block={block} printing={printing} />
    </div>
  );
});

// At its real size. `overlay` is laid over the blocks, from the corner of the trimmed page.
export function PageView({
  page,
  document,
  edges,
  overlay,
  printing = false,
}: {
  page: ComputedPage;
  document: ComputedDocument;
  edges: 'trim' | 'bleed';
  overlay?: ReactNode;
  // In /render: see FrozenText. The renderer paints the sheet, or leaves it transparent.
  printing?: boolean;
}): ReactNode {
  const { width, height } = FORMATS[page.format];
  const bleed = edges === 'bleed' ? document.bleed : 0;
  return (
    <div
      className={styles.page}
      lang={document.language}
      style={{
        width: px(width + 2 * bleed),
        height: px(height + 2 * bleed),
        background: printing ? undefined : document.theme.colors.background,
        color: document.theme.colors.text,
      }}
    >
      <div className={styles.trim} style={boxOf({ x: bleed, y: bleed, width, height })}>
        {page.blocks.map((block) => (
          <BlockView key={block.id} block={block} printing={printing} />
        ))}
        {overlay}
      </div>
    </div>
  );
}
