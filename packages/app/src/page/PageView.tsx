import {
  type ComputedBlock,
  type ComputedDocument,
  type ComputedPage,
  convert,
  FORMATS,
  lineSize,
  type Rect,
} from '@mapstudio/core';
import { type CSSProperties, Fragment, memo, type ReactNode } from 'react';
import { Drawing } from './Drawing.tsx';
import { FrozenText } from './FrozenText.tsx';
import { type Layer, layersOf } from './layers.ts';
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

// Chromium moves the edges of an image to whole pixels, or 0.13 mm. The drawing of a map must be under the labels and
// the shapes laid over it: placed by a transform, which moves nothing, and drawn larger, so that a pixel is small.
const FINE = 16;
const drawingPlace = ({ rect, rotation }: ComputedBlock) => ({
  ...boxOf({ ...rect, x: 0, y: 0 }),
  transform: `translate(${px(rect.x)}, ${px(rect.y)}) rotate(${rotation}deg)`,
});

function shapeStyle(rect: Rect, shape: 'rectangle' | 'line'): CSSProperties {
  if (shape === 'rectangle') return { inset: 0 };
  const [width, height] = lineSize(rect);
  return boxOf({ x: (rect.width - width) / 2, y: (rect.height - height) / 2, width, height });
}

type File = ComputedDocument['files'][number];
// The same text at each render: it may be of a megabyte.
const addresses = new WeakMap<File, string>();
function addressOf({ content }: ComputedBlock, files: readonly File[]): string | undefined {
  const file = content.kind === 'image' && files.find(({ id }) => id === content.file);
  if (!file) return undefined;
  const address = addresses.get(file) ?? `data:${file.type};base64,${file.base64}`;
  addresses.set(file, address);
  return address;
}

type Shown = {
  block: ComputedBlock;
  printing: boolean;
  drawing?: string | undefined;
  map?: ReactNode;
  // The address of its image.
  picture?: string | undefined;
};
function Content({ block, printing, drawing, picture }: Shown): ReactNode {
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
          style={{
            ...{ inset: '0 auto auto 0', width: `${100 * FINE}%`, height: `${100 * FINE}%` },
            ...{ transform: `scale(${1 / FINE})`, transformOrigin: '0 0' },
            ...{ objectFit: 'contain', background: content.background },
          }}
          src={drawing}
          alt={alt ?? ''}
        />
      ) : (
        <div className={styles.fill} style={{ inset: 0, background: content.background }} {...named} />
      );
    // A pixel of the screen moves nothing here: no label is laid over it to the tenth of a millimetre.
    case 'image':
      return (
        <img
          className={styles.fill}
          style={{ inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
          src={picture}
          alt={alt ?? ''}
        />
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
  map,
  picture,
  isEmpty,
}: Shown & { isEmpty: boolean }) {
  return (
    <div
      data-block={block.id}
      data-line-shape={isLine(block) || undefined}
      className={styles.block}
      style={drawing ? drawingPlace(block) : placeStyle(block)}
    >
      {!isEmpty && (map ?? <Content {...{ block, printing, drawing, picture }} />)}
    </div>
  );
});

// At its real size. `overlay` is laid over the blocks, from the corner of the trimmed page.
export function PageView({
  page,
  document,
  edges,
  number,
  overlay,
  printing = false,
  typed = null,
  layer,
  drawings,
  marks = 0,
  under,
  bleeds,
  renderMap,
}: {
  page: ComputedPage;
  document: ComputedDocument;
  edges: 'trim' | 'bleed';
  // In /render, from 1: each page is on its own sheet.
  number?: number;
  overlay?: ReactNode;
  // In /render: see FrozenText. The renderer paints the sheet, or leaves it transparent.
  printing?: boolean;
  // The block whose text is in an editor, laid over it: not drawn here.
  typed?: string | null;
  // Only the blocks of this one.
  layer?: Layer | undefined;
  // The address of the drawing of each map, by block. Without one, only its frame is painted.
  drawings?: ReadonlyMap<string, string>;
  // In /render, for a printer: millimetres of the band of the crop marks, around the bleed.
  marks?: number;
  // With `marks`: the band and the bleed, from the corner of the sheet, under the lowest layer.
  under?: ReactNode;
  // With `marks`: what continues each block in the bleed, to paint under it.
  bleeds?: ReadonlyMap<string, ReactNode>;
  // In the editor: what takes the place of the content of a map. Null for any other block.
  renderMap?: ((block: ComputedBlock) => ReactNode) | undefined;
}): ReactNode {
  const layers = layer && layersOf(page).layer;
  const { width, height } = FORMATS[page.format];
  const bleed = edges === 'bleed' ? document.bleed : 0;
  const margin = bleed + marks;
  const [sheetWidth, sheetHeight] = [width + 2 * margin, height + 2 * margin];
  return (
    <div
      data-page={number}
      className={styles.page}
      lang={document.language}
      style={{
        width: px(sheetWidth),
        height: px(sheetHeight),
        // With `under`, the band of the marks stays without the colour of the page.
        background: printing || under ? undefined : document.theme.colors.background,
        color: document.theme.colors.text,
        breakBefore: number && number > 1 ? 'page' : undefined,
      }}
    >
      {under}
      <div
        className={styles.trim}
        style={{
          ...boxOf({ x: marks > 0 ? 0 : margin, y: marks > 0 ? 0 : margin, width, height }),
          // Chromium moves each text to a whole pixel: from the corner of the format, as without marks.
          ...(marks > 0
            ? {
                transform: `translate(${px(margin)}, ${px(margin)})`,
                overflow: 'clip',
                overflowClipMargin: px(bleed),
              }
            : {}),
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
                map={renderMap?.(block)}
                picture={addressOf(block, document.files)}
                isEmpty={block.id === typed}
              />
            </Fragment>
          ))}
        {overlay}
      </div>
    </div>
  );
}
