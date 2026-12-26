import { type Bin, convert, drawHistogram, type PageTheme, type Renderer } from '@mapstudio/core';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react';
import { decimal } from '../numbers.ts';
import { Drawing } from '../page/Drawing.tsx';
import { panelTexts } from '../texts/map-panel.ts';
import { NumberField } from './Committed.tsx';
import styles from './map-panel.module.css';
import { moveLimit, roomOf, stepOf } from './recipes.ts';

const say = panelTexts.breaks;
const SIZE = { width: 80, height: 26 };
const KEYS: Record<string, number> = {
  ...{ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 },
  ...{ PageDown: -10, PageUp: 10, Home: Number.NEGATIVE_INFINITY, End: Number.POSITIVE_INFINITY },
};

/** The counts, under one cursor for each limit, and a field for each. A gesture, or a key held down, is one change. */
export function BreaksField({
  bins,
  hasFailed,
  limits: written,
  count,
  renderer,
  preview,
  theme,
  onCommit,
}: {
  bins: readonly Bin[];
  /** The counts could not be read. */
  hasFailed: boolean;
  limits: readonly number[];
  /** Of the limits that there will be: their room is kept until they come. */
  count: number;
  renderer: Renderer;
  /** The drawing with these limits, which are not kept yet. */
  preview: (limits: readonly number[]) => Renderer | null;
  theme: PageTheme;
  onCommit: (limits: readonly number[]) => void;
}): ReactNode {
  const scale = useRef<HTMLDivElement>(null);
  const [draft, setDrawn] = useState<readonly number[] | null>(null);
  // The release may come before the move is drawn.
  const latest = useRef(draft);
  const setDraft = (next: readonly number[] | null) => {
    latest.current = next;
    setDrawn(next);
  };
  const limits = draft ?? written;
  const ends = [bins[0]?.from ?? 0, bins.at(-1)?.to ?? 0] as const;
  const [low, high] = ends;
  const commit = () => {
    const next = latest.current;
    setDraft(null);
    if (next && JSON.stringify(next) !== JSON.stringify(written)) onCommit(next);
  };
  const press = (i: number) => (event: KeyboardEvent) => {
    const steps = KEYS[event.key];
    if (steps === undefined) return;
    event.preventDefault();
    const to = (limits[i] as number) + steps * stepOf(low, high);
    // At the ends of what it may take.
    setDraft(moveLimit(limits, i, Math.min(Math.max(to, low), high), ends));
  };
  const drag = (i: number) => (event: PointerEvent<HTMLElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { left = 0, width = 1 } = scale.current?.getBoundingClientRect() ?? {};
    const share = Math.min(Math.max((event.clientX - left) / width, 0), 1);
    setDraft(moveLimit(limits, i, low + share * (high - low), ends));
  };
  const context = {
    ...{ size: SIZE, theme, body: 8 },
    // ponytail: figures only, all about as wide. The ruler of the page if words are ever drawn there.
    measureText: (text: string, { size }: { size: number }) => 0.56 * text.length * convert(size, 'pt', 'mm'),
  };
  return (
    <div className={styles.group}>
      {bins.length === 0 ? (
        <div className={`${styles.histogram} ${styles.uncounted}`}>
          {/* As high as the counts. */}
          <div style={{ aspectRatio: `${SIZE.width} / ${SIZE.height}` }}>
            {hasFailed && <p>{say.failed}</p>}
          </div>
          <div className={styles.scale} />
        </div>
      ) : (
        <div className={styles.histogram}>
          <Drawing
            node={drawHistogram(bins, (draft && preview(draft)) ?? renderer, context)}
            alt={say.histogram}
          />
          <div ref={scale} className={styles.scale}>
            {high > low &&
              limits.map((limit, i) => {
                const [min, max] = roomOf(limits, i, ends);
                return (
                  <div
                    key={i}
                    className={styles.cursor}
                    role="slider"
                    tabIndex={0}
                    aria-label={say.limit(i + 1)}
                    aria-valuemin={min}
                    aria-valuemax={max}
                    aria-valuenow={limit}
                    aria-valuetext={decimal(limit)}
                    style={{
                      left: `${(100 * (Math.min(Math.max(limit, low), high) - low)) / (high - low)}%`,
                    }}
                    onKeyDown={press(i)}
                    onKeyUp={commit}
                    onBlur={commit}
                    onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
                    onPointerMove={drag(i)}
                    onPointerUp={commit}
                    onPointerCancel={() => setDraft(null)}
                  />
                );
              })}
          </div>
        </div>
      )}
      <div className={styles.numbers}>
        {limits.map((limit, i) => {
          const [min, max] = bins.length > 0 ? roomOf(limits, i, ends) : roomOf(limits, i, [-1e12, 1e12]);
          return (
            <NumberField
              key={i}
              label={say.limit(i + 1)}
              value={limit}
              {...{ min, max }}
              says={say.between}
              isInside={(value) => value > min && value < max}
              onCommit={(value) => onCommit(limits.with(i, value))}
            />
          );
        })}
        {Array.from({ length: Math.max(0, count - limits.length) }, (_, i) => (
          <div key={`to-come-${i}`} className={styles.toCome}>
            <NumberField label={say.limit(i + 1)} value={0} min={0} max={0} onCommit={() => {}} />
          </div>
        ))}
      </div>
    </div>
  );
}
