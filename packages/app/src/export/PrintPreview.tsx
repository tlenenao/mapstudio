import { type ComputedBlock, MARKS, pageOf } from '@mapstudio/core';
import { Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { blockOf, nameOf } from '../editor/announce.ts';
import type { Live } from '../map/live.ts';
import type { KeptPrints } from '../map/prints.ts';
import type { PageMaps } from '../map/useMaps.ts';
import type { Composition } from '../page/compose.ts';
import { PageView } from '../page/PageView.tsx';
import { printerSheet } from '../page/printer-sheet.tsx';
import { printTexts } from '../texts/print.ts';
import { texts } from '../texts.ts';
import { adviceOf } from './advice.ts';
import { preflight } from './preflight.ts';
import styles from './print-preview.module.css';

const say = printTexts.preview;
// Before the page is asked for again, when a map is still being drawn.
const PAUSE = 100;
/** What the print service gave of a map. Undefined: nothing yet. */
type Received = { url: string } | { failure: string } | undefined;

function PrintedMap({
  live,
  block: { id, alt },
  background,
  received,
}: {
  live: Pick<Live, 'subscribe' | 'pictureOf'>;
  block: ComputedBlock;
  /** Of the page: seen through a map, as in its file. */
  background: string;
  received: Received;
}): ReactNode {
  const onScreen = useSyncExternalStore(live.subscribe, () => live.pictureOf(id));
  const failure = received && 'failure' in received ? received.failure : null;
  const picture = received ? 'url' in received && received.url : onScreen;
  return (
    <div
      className={styles.map}
      style={{ background }}
      data-print={failure !== null ? 'failed' : received ? 'printed' : 'waiting'}
    >
      {picture && <img src={picture} alt={alt ?? ''} />}
      {!received && <p>{say.waiting}</p>}
      {failure !== null && (
        <p>
          {say.failed} : {failure}
        </p>
      )}
    </div>
  );
}

/** The page as it will be printed: its maps come from the print service. Nothing can be changed here. */
export default function PrintPreview({
  composition,
  maps,
  onClose,
}: {
  composition: Composition;
  /** Null until they are loaded. */
  maps: Pick<PageMaps, 'live' | 'prints'> | null;
  onClose: () => void;
}): ReactNode {
  const [isGrey, setIsGrey] = useState(false);
  const [isPrinter, setIsPrinter] = useState(false);
  // With the page that they were asked for: never those of another one, whose filter may differ.
  const [prints, setPrints] = useState<{ of: Composition; byId: ReadonlyMap<string, Received> } | null>(null);
  // Until the closing: another opening prints again, and so does an export, whose files are not these ones.
  const kept = useRef<KeptPrints>(new Map());
  const { definition, document } = composition;
  const ids = pageOf(definition).blocks.flatMap(({ id, type }) => (type === 'map' ? [id] : []));
  useEffect(() => {
    if (!maps) return;
    const stop = new AbortController();
    const urls: string[] = [];
    // Another page: its maps have all their tries.
    for (const one of kept.current.values()) one.tries = 0;
    const ask = async (id: string) => {
      for (;;) {
        const outcome = await maps.prints.preview(composition, id, stop.signal, kept.current);
        if (stop.signal.aborted) return;
        if ('late' in outcome) {
          await new Promise((resolve) => setTimeout(resolve, PAUSE));
          if (stop.signal.aborted) return;
          continue;
        }
        let received: Received;
        if ('failed' in outcome) received = { failure: outcome.failed.detail };
        else {
          const url = URL.createObjectURL(new Blob([outcome.bytes.slice()], { type: 'image/png' }));
          urls.push(url);
          received = { url };
        }
        return setPrints((old) => ({
          of: composition,
          byId: new Map(old?.of === composition ? old.byId : []).set(id, received),
        }));
      }
    };
    // Rejects only once cancelled.
    for (const { id, type } of pageOf(composition.definition).blocks)
      if (type === 'map') ask(id).catch(() => {});
    return () => {
      stop.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [composition, maps]);

  const [page] = document.pages;
  const received = prints?.of === composition ? prints.byId : null;
  const failures = ids.flatMap((id) => {
    const one = received?.get(id);
    const block = blockOf(definition, id);
    return one && 'failure' in one && block ? [texts.editor.problem(nameOf(block), one.failure)] : [];
  });
  // The same judge as the export, so that a page told ready is never refused there.
  const { blocking } = preflight(
    composition,
    isPrinter ? 'pdf-printer' : 'pdf',
    undefined,
    maps?.prints.problemsOf(composition) ?? [],
  );
  const refused = blocking.flatMap((problem) => {
    if (problem.kind === 'loading') return [];
    const block = blockOf(definition, problem.block);
    const advice = adviceOf(problem);
    return [block ? texts.editor.problem(nameOf(block), advice) : advice];
  });
  // Some are told by both: the map that cannot be printed, and its print.
  const told = [...new Set([...refused, ...failures])];
  const isWaiting = blocking.some(({ kind }) => kind === 'loading') || ids.some((id) => !received?.has(id));
  return (
    <Dialog
      title={say.title}
      isOpen
      isWide="full"
      onClose={onClose}
      actions={<Button onPress={onClose}>{say.close}</Button>}
    >
      <div className={styles.choices}>
        <label>
          <input type="checkbox" checked={isGrey} onChange={({ target }) => setIsGrey(target.checked)} />
          {say.grey}
        </label>
        <label>
          <input
            type="checkbox"
            checked={isPrinter}
            onChange={({ target }) => setIsPrinter(target.checked)}
          />
          {say.printer}
        </label>
      </div>
      {/* Always there: a region added with its text may not be announced. */}
      <p role="status">
        {[
          ...(told.length > 0 ? [say.refused, ...told] : []),
          ...(isWaiting ? [say.waiting] : told.length > 0 ? [] : [say.ready]),
        ].join(' ')}
      </p>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, also from the keyboard. */}
      <section className={styles.page} aria-label={say.page} tabIndex={0}>
        <div className={isGrey ? styles.grey : ''}>
          {page && (
            <PageView
              page={page}
              document={document}
              edges="trim"
              {...(isPrinter && printerSheet(page, document, MARKS))}
              renderMap={(block) =>
                maps && ids.includes(block.id) ? (
                  <PrintedMap
                    live={maps.live}
                    block={block}
                    background={document.theme.colors.background}
                    received={received?.get(block.id)}
                  />
                ) : null
              }
            />
          )}
        </div>
      </section>
    </Dialog>
  );
}
