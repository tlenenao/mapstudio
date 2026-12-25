import { type ComputedBlock, type ComputedDocument, type ComputedPage, FORMATS } from '@mapstudio/core';
import { type ReactNode, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { bleedOf } from '../page/bleed.ts';
import type { Area } from '../page/edges.ts';
import { type Layer, layersOf } from '../page/layers.ts';
import { boxOf, PageView, placeStyle } from '../page/PageView.tsx';
import styles from '../page/page.module.css';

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

// Only opened by the renderer, whose `printPage` says what `window` holds and paints the sheet.
// No text of the interface here: this page is printed.
export default function Render() {
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    // That of the interface would cover the sheet.
    document.body.style.background = 'none';
    let failure: { error: unknown } | null = null;
    // Its own root, to be told of a failure: React would leave an empty page, and the export would print it.
    const root = createRoot(main.current as HTMLElement, {
      onUncaughtError: (error) => {
        failure = { error };
      },
    });
    const draw = async (computed: ComputedDocument, layer?: Layer, marks = 0) => {
      failure = null;
      // The application stops such an export. Printed, the block would be over both maps, without a word.
      const conflicts = layer ? computed.pages.flatMap((page) => layersOf(page).conflicts) : [];
      if (conflicts.length > 0) throw new Error(`Between two maps: ${conflicts.join(', ')}`);
      const blocks = computed.pages.flatMap((page) => page.blocks);
      const drawings = new Map(
        blocks.flatMap(({ id, content }) => {
          const file = content.kind === 'map' && computed.files.find((file) => file.id === content.files.svg);
          if (!file) return [];
          // Never released: the page goes with its export.
          const bytes = new Blob([Uint8Array.fromBase64(file.base64)], { type: file.type });
          return [[id, URL.createObjectURL(bytes)] as const];
        }),
      );
      const bleedsOf = ({ blocks, format }: ComputedPage) =>
        new Map(
          (marks > 0 ? blocks : []).flatMap((block) => {
            const areas = bleedOf(block, format, computed.bleed);
            return areas.length > 0 ? [[block.id, <Bleed key={block.id} block={block} areas={areas} />]] : [];
          }),
        );
      flushSync(() =>
        root.render(
          computed.pages.map((page, i) => (
            <PageView
              key={i}
              page={page}
              document={computed}
              number={i + 1}
              edges={marks > 0 ? 'bleed' : 'trim'}
              marks={marks}
              under={marks > 0 && layer !== 'above' && <Band page={page} document={computed} marks={marks} />}
              bleeds={bleedsOf(page)}
              printing
              layer={layer}
              drawings={drawings}
            />
          )),
        ),
      );
      if (failure) throw (failure as { error: unknown }).error;
      // The layout asks for the fonts: before it, none is awaited.
      main.current?.getBoundingClientRect();
      await document.fonts.ready;
      for (const image of main.current?.querySelectorAll('img') ?? []) {
        const isDrawn = await image.decode().then(
          () => true,
          () => false,
        );
        if (!isDrawn) return image.closest<HTMLElement>('[data-block]')?.dataset.block;
      }
      return undefined;
    };
    window.mapstudioRender = (computed, layer, marks) => {
      window.mapstudioReady = draw(computed, layer, marks);
    };
  }, []);
  return <main ref={main} />;
}
