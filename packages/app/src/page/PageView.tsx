import {
  type ComputedBlock,
  type ComputedDocument,
  type ComputedPage,
  convert,
  FORMATS,
  type Rect,
} from '@mapstudio/core';
import { type CSSProperties, Fragment, memo, type ReactNode } from 'react';
import { Drawing } from './Drawing.tsx';
import { FrozenText } from './FrozenText.tsx';
import { type Layer, layersOf, lineSize } from './layers.ts';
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

function shapeStyle(rect: Rect, shape: 'rectangle' | 'line'): CSSProperties {
  if (shape === 'rectangle') return { inset: 0 };
  const [width, height] = lineSize(rect);
  return boxOf({ x: (rect.width - width) / 2, y: (rect.height - height) / 2, width, height });
}

type Shown = { block: ComputedBlock; printing: boolean; drawing?: string | undefined };
function Content({ block, printing, drawing }: Shown): ReactNode {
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
    // Without its drawing, a file is laid over the page by the export.
    case 'map':
      // In an image, a script never runs and a link is never followed. It stays made of vectors in a PDF.
      return drawing ? (
        <img
          className={styles.fill}
          style={{ width: '100%', height: '100%', objectFit: 'contain', background: content.background }}
          src={drawing}
          alt={alt ?? ''}
        />
      ) : (
        <div className={styles.fill} style={{ inset: 0, background: content.background }} {...named} />
      );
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
const BlockView = memo(function BlockView({
  block,
  printing,
  drawing,
  isEmpty,
}: Shown & { isEmpty: boolean }) {
  return (
    <div
      data-block={block.id}
      data-line-shape={isLine(block) || undefined}
      className={styles.block}
      style={placeStyle(block)}
    >
      {!isEmpty && <Content block={block} printing={printing} drawing={drawing} />}
    </div>
  );
});

// Eight lines on the edges of the trimmed page, in the band only: 1 mm away from the bleed and from the edge.
function cropMarks(width: number, height: number, margin: number, band: number): string {
  const ends = (size: number) => [
    [1, band - 1],
    [size - band + 1, size - 1],
  ];
  return [
    ...[margin, width - margin].flatMap((x) => ends(height).map(([from, to]) => `M${x} ${from}V${to}`)),
    ...[margin, height - margin].flatMap((y) => ends(width).map(([from, to]) => `M${from} ${y}H${to}`)),
  ].join('');
}

// At its real size. `overlay` is laid over the blocks, from the corner of the trimmed page.
export function PageView({
  page,
  document,
  edges,
  overlay,
  printing = false,
  typed = null,
  layer,
  drawings,
  marks = 0,
  bleeds,
}: {
  page: ComputedPage;
  document: ComputedDocument;
  edges: 'trim' | 'bleed';
  overlay?: ReactNode;
  // In /render: see FrozenText. The renderer paints the sheet, or leaves it transparent.
  printing?: boolean;
  // The block whose text is in an editor, laid over it: not drawn here.
  typed?: string | null;
  // Only the blocks of this one.
  layer?: Layer | undefined;
  // The address of the drawing of each map, by block. Without one, only its frame is painted.
  drawings?: ReadonlyMap<string, string>;
  // In /render, for a printer: millimetres of the band of the crop marks, around the bleed. The bleed is painted here,
  // under the lowest layer, and the band stays empty.
  marks?: number;
  // With `marks`: what continues each block in the bleed, to paint under it.
  bleeds?: ReadonlyMap<string, ReactNode>;
}): ReactNode {
  const layers = layer && layersOf(page).layer;
  const { width, height } = FORMATS[page.format];
  const bleed = edges === 'bleed' ? document.bleed : 0;
  const margin = bleed + marks;
  const [sheetWidth, sheetHeight] = [width + 2 * margin, height + 2 * margin];
  return (
    <div
      className={styles.page}
      lang={document.language}
      style={{
        width: px(sheetWidth),
        height: px(sheetHeight),
        background: printing ? undefined : document.theme.colors.background,
        color: document.theme.colors.text,
      }}
    >
      {/* In a drawing, nothing is moved to a whole pixel. */}
      {marks > 0 && layer !== 'above' && (
        <svg
          aria-hidden
          className={styles.fill}
          viewBox={`0 0 ${sheetWidth} ${sheetHeight}`}
          style={boxOf({ x: 0, y: 0, width: sheetWidth, height: sheetHeight })}
        >
          <rect
            {...{ x: marks, y: marks, width: width + 2 * bleed, height: height + 2 * bleed }}
            fill={document.theme.colors.background}
          />
          <path d={cropMarks(sheetWidth, sheetHeight, margin, marks)} stroke="#000000" strokeWidth={0.09} />
        </svg>
      )}
      <div
        className={styles.trim}
        style={{
          ...boxOf({ x: margin, y: margin, width, height }),
          ...(marks > 0 ? { overflow: 'clip', overflowClipMargin: px(bleed) } : {}),
        }}
      >
        {page.blocks
          .filter(({ id }) => layers?.get(id) === layer)
          .map((block) => (
            <Fragment key={block.id}>
              {bleeds?.get(block.id)}
              <BlockView
                block={block}
                printing={printing}
                drawing={drawings?.get(block.id)}
                isEmpty={block.id === typed}
              />
            </Fragment>
          ))}
        {overlay}
      </div>
    </div>
  );
}
