import { type ComputedBlock, type ComputedDocument, type ComputedPage, FORMATS } from '@mapstudio/core';
import type { ReactNode } from 'react';
import { bleedOf } from './bleed.ts';
import type { Area } from './edges.ts';
import { boxOf, placeStyle } from './PageView.tsx';
import styles from './page.module.css';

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

/** The marks in the band, and the bleed in the colour of the page. In a drawing, nothing is moved to a whole pixel. */
function Band({ page, document, marks }: { page: ComputedPage; document: ComputedDocument; marks: number }) {
  const { bleed, theme } = document;
  const { width, height } = FORMATS[page.format];
  const margin = bleed + marks;
  const [sheetWidth, sheetHeight] = [width + 2 * margin, height + 2 * margin];
  return (
    <svg
      aria-hidden
      className={styles.fill}
      viewBox={`0 0 ${sheetWidth} ${sheetHeight}`}
      style={boxOf({ x: 0, y: 0, width: sheetWidth, height: sheetHeight })}
    >
      <rect
        {...{ x: marks, y: marks, width: width + 2 * bleed, height: height + 2 * bleed }}
        fill={theme.colors.background}
      />
      <path d={cropMarks(sheetWidth, sheetHeight, margin, marks)} stroke="#000000" strokeWidth={0.09} />
    </svg>
  );
}

/** Placed as the block, and painted as it is: a shape is moved to whole pixels, a drawing is not. */
const Bleed = ({ block, areas }: { block: ComputedBlock; areas: readonly Area[] }): ReactNode => (
  <div aria-hidden className={styles.block} style={{ ...placeStyle(block), overflow: 'visible' }}>
    {block.content.kind === 'shape' ? (
      areas.map(({ fill, ...area }, i) => (
        <div key={i} className={styles.fill} style={{ ...boxOf(area), background: fill }} />
      ))
    ) : (
      <svg
        aria-hidden
        className={styles.fill}
        viewBox={`0 0 ${block.rect.width} ${block.rect.height}`}
        style={{ ...boxOf({ ...block.rect, x: 0, y: 0 }), overflow: 'visible' }}
      >
        {areas.map((area, i) => (
          <rect key={i} {...area} />
        ))}
      </svg>
    )}
  </div>
);

/** What `PageView` needs to draw a page as on the sheet of a printer. `marks`: millimetres of the band of the marks. */
export const printerSheet = (page: ComputedPage, document: ComputedDocument, marks: number) => ({
  ...{ edges: 'bleed' as const, marks },
  under: <Band page={page} document={document} marks={marks} />,
  bleeds: new Map(
    page.blocks.flatMap((block) => {
      const areas = bleedOf(block, page.format, document.bleed);
      return areas.length > 0 ? [[block.id, <Bleed key={block.id} block={block} areas={areas} />]] : [];
    }),
  ),
});
