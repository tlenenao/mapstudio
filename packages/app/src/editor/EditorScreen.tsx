import type { ComputedDocument, FrozenLayout } from '@mapstudio/core';
import { DEFAULT_THEME, pageOf } from '@mapstudio/core';
import { Banner } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { BlockData, Composer, Composition } from '../page/compose.ts';
import { createComposer } from '../page/compose.ts';
import { createMeasurer } from '../text/freeze.ts';
import { texts } from '../texts.ts';
import { blockOf, nameOf } from './announce.ts';
import { Canvas } from './Canvas.tsx';
import styles from './editor.module.css';
import { reducedOf } from './placement.ts';
import type { EditorStore } from './store.ts';

const MAX_WARNINGS = 3;

// What the author asked for and the layout could not give.
function warningsOf({ definition, layout }: Composition): string[] {
  const { reduced, unplaced, tooLong, others } = texts.editor;
  const all = [
    ...layout.unplaced.flatMap((id) => {
      const block = blockOf(definition, id);
      return block?.placement.mode === 'grid' ? [unplaced(nameOf(block), block.placement.slot)] : [];
    }),
    ...layout.overflowing.flatMap((id) => {
      const block = blockOf(definition, id);
      return block ? [tooLong(nameOf(block))] : [];
    }),
    ...reducedOf(pageOf(definition), layout).flatMap(({ id, wanted, obtained }) => {
      const block = blockOf(definition, id);
      return block ? [reduced(nameOf(block), wanted, obtained)] : [];
    }),
  ];
  const left = all.length - MAX_WARNINGS;
  return left > 0 ? [...all.slice(0, MAX_WARNINGS), others(left)] : all;
}

export function EditorScreen({
  store,
  results,
  metadata,
  saved,
  measurer = createMeasurer,
}: {
  store: EditorStore;
  // By identifier of block.
  results: ReadonlyMap<string, BlockData>;
  metadata: ComputedDocument['metadata'];
  // The lines saved with the definition. Read when the screen opens, and only then.
  saved: FrozenLayout | null;
  // The same one for the life of the screen.
  measurer?: typeof createMeasurer;
}): ReactNode {
  const [opened] = useState(saved);
  const host = useRef<HTMLDivElement>(null);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [composition, setComposition] = useState<Composition | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState({ text: '', count: 0 });
  const announce = useCallback((text: string) => setMessage(({ count }) => ({ text, count: count + 1 })), []);

  useEffect(() => {
    let mounted = true;
    const publish = (next: Composition) => {
      // At once: `settled` promises that the page shows the last change.
      if (mounted)
        flushSync(() => {
          setComposition(next);
          setFailed(false);
        });
    };
    measurer(host.current as HTMLDivElement, opened).then(
      (measurer) => mounted && setComposer(createComposer(measurer, publish)),
      () => mounted && setFailed(true),
    );
    return () => {
      mounted = false;
    };
  }, [measurer, opened]);

  useEffect(() => {
    if (!composer) return;
    const ask = () => {
      const { definition } = store.getState().history;
      composer.request({ definition, theme: DEFAULT_THEME, results, metadata });
      composer.settled().catch(() => setFailed(true));
    };
    ask();
    // Not through a render: whoever changes the page can wait for `settled` in the next line.
    return store.subscribe((state, before) => {
      if (state.history !== before.history) ask();
    });
  }, [composer, store, results, metadata]);

  const warnings = [
    ...(failed ? [composition ? texts.editor.failed : texts.editor.notShown] : []),
    ...(composition ? warningsOf(composition) : []),
  ];
  return (
    <main className={styles.screen}>
      <h1 className={styles.title}>{texts.editor.title}</h1>
      {composer && composition ? (
        <Canvas store={store} composition={composition} settled={composer.settled} announce={announce} />
      ) : (
        // The other region says what failed.
        <p>{failed ? '' : texts.loading}</p>
      )}
      {/* Both regions stay mounted: one added with its text may not be announced. */}
      <div className={styles.messages}>
        <div className={message.text ? styles.message : styles.empty}>
          <Banner tone="info">
            {/* A new element each time: the same words twice are two announcements. */}
            <span key={message.count}>{message.text}</span>
          </Banner>
        </div>
        <div className={warnings.length > 0 ? styles.message : styles.empty}>
          <Banner tone="warning">
            {warnings.map((warning, i) => (
              <div key={i}>{warning}</div>
            ))}
          </Banner>
        </div>
      </div>
      <div ref={host} className={styles.host} aria-hidden="true" />
    </main>
  );
}
