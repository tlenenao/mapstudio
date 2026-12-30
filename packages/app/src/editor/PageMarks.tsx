import { COLUMNS, FORMATS, type PageLayout, rectOf, SAFE_ZONE } from '@mapstudio/core';
import { type ReactNode, useState } from 'react';
import { createPortal } from 'react-dom';
import { useStore } from 'zustand';
import { useMarks } from './marks.ts';
import styles from './page-marks.module.css';
import type { EditorStore } from './store.ts';

// Millimetres, from one line of a ruler to the next. A number at every 50.
const STEP = 5;
const FIGURE = 50;

const box = (x: number, y: number, width: number, height: number) =>
  `M${x} ${y}h${width}v${height}h${-width}z`;
const cellsOf = (grid: PageLayout['grid']) =>
  Array.from({ length: COLUMNS * grid.rows }, (_, i) => {
    const cell = rectOf(grid, { col: i % COLUMNS, row: Math.floor(i / COLUMNS), cols: 1, rows: 1 });
    return box(cell.x, cell.y, cell.width, cell.height);
  }).join('');

function Ruler({ side, length }: { side: 'top' | 'left'; length: number }) {
  const ticks = Array.from({ length: Math.floor(length / STEP) + 1 }, (_, i) => i * STEP);
  const line = (at: number) => {
    const size = at % FIGURE === 0 ? 4 : at % 10 === 0 ? 2 : 1;
    return side === 'top' ? `M${at} 0v${-size}` : `M0 ${at}h${-size}`;
  };
  return (
    <g className={styles[side]}>
      <path d={ticks.map(line).join('')} />
      {ticks
        .filter((at) => at % FIGURE === 0)
        .map((at) => (
          <text key={at} {...(side === 'top' ? { x: at } : { y: at })}>
            {at}
          </text>
        ))}
    </g>
  );
}

/** What a person asked to see over the page and around it. Drawn beside the page, which is all that is exported. */
export function PageMarks({ store, grid }: { store: EditorStore; grid: PageLayout['grid'] }): ReactNode {
  const marks = useMarks();
  const format = useStore(store, ({ history }) => history.definition.parameters.format);
  const bleed = useStore(store, ({ history }) => history.definition.export.bleed);
  // The page cuts what goes beyond it: they are over it.
  const [sheet, setSheet] = useState<Element | null>(null);
  const { width, height } = FORMATS[format];
  return (
    <>
      <span
        hidden
        ref={(here) => setSheet(here?.closest('section')?.firstElementChild?.firstElementChild ?? null)}
      />
      {sheet &&
        createPortal(
          <svg
            className={styles.marks}
            style={{ width: `${width}mm`, height: `${height}mm` }}
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
            data-marks
          >
            {marks.grid && <path data-mark="grid" className={styles.cells} d={cellsOf(grid)} />}
            {marks.safe && (
              <path
                data-mark="safe"
                className={styles.safe}
                d={box(SAFE_ZONE, SAFE_ZONE, width - 2 * SAFE_ZONE, height - 2 * SAFE_ZONE)}
              />
            )}
            {marks.bleed && bleed > 0 && (
              <path
                data-mark="bleed"
                className={styles.bleed}
                d={box(-bleed, -bleed, width + 2 * bleed, height + 2 * bleed)}
              />
            )}
            {marks.rulers && (
              <g data-mark="rulers">
                <Ruler side="top" length={width} />
                <Ruler side="left" length={height} />
              </g>
            )}
          </svg>,
          sheet,
        )}
    </>
  );
}
