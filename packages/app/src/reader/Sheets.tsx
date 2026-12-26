import {
  type ComputedBlock,
  type ComputedDocument,
  convert,
  type DefinitionRecord,
  FORMATS,
} from '@mapstudio/core';
import { type ReactNode, type RefObject, useLayoutEffect, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { blockOf } from '../editor/announce.ts';
import { followed } from '../page/compose.ts';
import { PageView } from '../page/PageView.tsx';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import styles from './reader.module.css';
import type { Reading } from './useReading.ts';

const PX_PER_MM = convert(1, 'mm', 'px');
// Larger, a page of a phone would not be in view.
const MAX_ZOOM = 1.5;

/** The focus goes to the block, and the block comes into view. */
export function selectIn(canvas: HTMLElement | null, block: string): void {
  const element = canvas?.querySelector<HTMLElement>(`[data-block="${block}"]`);
  if (!element) return;
  element.tabIndex = -1;
  element.focus();
  element.scrollIntoView({ block: 'nearest' });
}

/** All the pages, one under the other, as wide as there is room. */
export function Sheets({
  canvas,
  label,
  document,
  drawings,
  renderMap,
  children,
}: {
  canvas: RefObject<HTMLDivElement | null>;
  label: string;
  /** Without it, `children` alone. */
  document: ComputedDocument | undefined;
  drawings?: ReadonlyMap<string, string>;
  renderMap?: (block: ComputedBlock, page: number, zoom: number) => ReactNode;
  children?: ReactNode;
}): ReactNode {
  const [zoom, setZoom] = useState(1);
  const pages = document?.pages ?? [];
  const { width, height } = FORMATS[pages[0]?.format ?? 'a4-portrait'];
  useLayoutEffect(() => {
    const element = canvas.current as HTMLDivElement;
    const fit = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(element);
      const room = element.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight);
      setZoom(Math.min(MAX_ZOOM, Math.max(room, 1) / (width * PX_PER_MM)));
    };
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [canvas, width]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the keyboard must reach it.
    <section ref={canvas} className={styles.canvas} aria-label={label} tabIndex={0}>
      {children}
      {document &&
        pages.map((page, i) => (
          <div
            key={i}
            {...(pages.length > 1 && {
              role: 'group',
              'aria-label': pagesTexts.place(i + 1, pages.length),
            })}
            className={styles.sheet}
            style={{ width: width * PX_PER_MM * zoom, height: height * PX_PER_MM * zoom }}
          >
            <div className={styles.scaled} style={{ transform: `scale(${zoom})` }}>
              <PageView
                {...{ page, document }}
                edges="trim"
                {...(drawings && { drawings })}
                renderMap={renderMap && ((block) => renderMap(block, i, zoom))}
              />
            </div>
          </div>
        ))}
    </section>
  );
}

/** Those of a page being read, whose maps are live. */
export function LiveSheets({
  canvas,
  label,
  data,
  record: { definition },
  reading: { ofMaps, composition, failed },
  select,
}: {
  canvas: RefObject<HTMLDivElement | null>;
  label: string;
  data: DataSession;
  record: DefinitionRecord;
  reading: Reading;
  select: (block: string) => void;
}): ReactNode {
  const { maps } = ofMaps;
  return (
    <Sheets
      {...{ canvas, label }}
      document={composition?.document}
      renderMap={({ id, rect, alt }, page, zoom) => {
        const block = blockOf(definition, id);
        if (!maps || !composition || block?.type !== 'map') return null;
        return (
          <maps.LiveMap
            {...{ live: maps.live, rect, alt, zoom }}
            block={followed(block, definition.pages[page]?.blocks ?? [])}
            extent={composition.extents.get(id)}
            where={composition.wheres.get(id) ?? {}}
            local={data.settings.projection}
            background={composition.document.theme.colors.background}
            onDone={() => select(id)}
          />
        );
      }}
    >
      {!composition && !failed && <p>{texts.loading}</p>}
    </Sheets>
  );
}
