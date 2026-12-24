import type { ComputedDocument } from '@mapstudio/core';
import { DEFAULT_THEME, pageOf } from '@mapstudio/core';
import { Banner } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { BlockData, Composer, Composition } from '../page/compose.ts';
import { createComposer } from '../page/compose.ts';
import { createMeasurer } from '../text/pending.ts';
import { texts } from '../texts.ts';
import { blockOf, nameOf } from './announce.ts';
import { Canvas } from './Canvas.tsx';
import styles from './editor.module.css';
import { reducedOf } from './placement.ts';
import type { EditorStore } from './store.ts';

const MAX_WARNINGS = 3;

// What the author asked for and the layout could not give.
function warningsOf({ definition, layout }: Composition): string[] {
  const { reduced, unplaced, others } = texts.editor;
  const all = [
    ...layout.unplaced.flatMap((id) => {
      const block = blockOf(definition, id);
      return block?.placement.mode === 'grid' ? [unplaced(nameOf(block), block.placement.slot)] : [];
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
}: {
  store: EditorStore;
  // By identifier of block.
  results: ReadonlyMap<string, BlockData>;
  metadata: ComputedDocument['metadata'];
}): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [composition, setComposition] = useState<Composition | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState('');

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
    createMeasurer(host.current as HTMLDivElement, null).then(
      (measurer) => mounted && setComposer(createComposer(measurer, publish)),
      () => mounted && setFailed(true),
    );
    return () => {
      mounted = false;
    };
  }, []);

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
    ...(failed ? [texts.editor.failed] : []),
    ...(composition ? warningsOf(composition) : []),
  ];
  return (
    <main className={styles.screen}>
      <h1 className={styles.title}>{texts.editor.title}</h1>
      {composer && composition ? (
        <Canvas store={store} composition={composition} settled={composer.settled} announce={setMessage} />
      ) : (
        <p>{texts.loading}</p>
      )}
      {/* Both regions stay mounted: one added with its text may not be announced. */}
      <div className={styles.status}>
        <div className={message ? undefined : styles.empty}>
          <Banner tone="info">{message}</Banner>
        </div>
      </div>
      <div className={warnings.length > 0 ? undefined : styles.empty}>
        <Banner tone="warning">
          {warnings.map((warning, i) => (
            <div key={i}>{warning}</div>
          ))}
        </Banner>
      </div>
      <div ref={host} className={styles.host} aria-hidden="true" />
    </main>
  );
}
