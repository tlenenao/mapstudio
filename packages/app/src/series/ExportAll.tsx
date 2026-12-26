import type { DefinitionRecord, PrintTemplate, Series, SeriesItem } from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { blockOf, nameOf } from '../editor/announce.ts';
import { adviceOf } from '../export/advice.ts';
import { download, fileNameOf } from '../export/file.ts';
import { preflight } from '../export/preflight.ts';
import type { KeptPrints } from '../map/prints.ts';
import type { BlockProblem, Composition } from '../page/compose.ts';
import { type ApiClient, ApiFailure, codeOf, createApiClient } from '../persistence/api.ts';
import type { SeriesClient } from '../persistence/series.ts';
import { LiveSheets } from '../reader/Sheets.tsx';
import { useReading } from '../reader/useReading.ts';
import type { Session } from '../session.ts';
import { exportTexts } from '../texts/export.ts';
import { seriesTexts } from '../texts/series.ts';
import { useSkin } from '../useSkin.tsx';
import styles from './series.module.css';

const say = seriesTexts.export;
// One infographic that does not come must not hold the others.
const LONGEST_MS = 180_000;
// Before the page is asked for again, when its data or a map are still to come.
const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

/** Why there is no file. `isLast`: the next ones would have the same answer. */
class NotExported extends Error {
  readonly isLast: boolean;
  constructor(message: string, isLast = false) {
    super(message);
    this.isLast = isLast;
  }
}
const adviceIn = (definition: Composition['definition'], problem: BlockProblem) => {
  const block = blockOf(definition, problem.block);
  return block ? say.ofBlock(nameOf(block), adviceOf(problem)) : adviceOf(problem);
};
function reasonOf(error: unknown): NotExported {
  if (error instanceof NotExported) return error;
  if (!(error instanceof ApiFailure)) return new NotExported(exportTexts.notMade);
  const { code, block } = error;
  const text = block === null ? exportTexts.failures[code] : exportTexts.problems.mapRefused;
  return new NotExported(text, ['export-quota', 'unauthenticated', 'offline'].includes(code));
}

type OneProps = {
  data: DataSession;
  api: ApiClient;
  record: DefinitionRecord;
  /** Null: the file is there. */
  onEnd: (failure: NotExported | null) => void;
  fileName: string;
};
/** One infographic, drawn in this page as for its reader, checked as in the dialog of the export, then its file. */
function One({ data, api, record, fileName, onEnd }: OneProps): ReactNode {
  const canvas = useRef<HTMLDivElement>(null);
  const reading = useReading(data, record);
  const { composer, composition, failed, blocks, ofMaps } = reading;
  const hasMaps = blocks.some(({ type }) => type === 'map');
  const isReady = !!composer && !!composition && (!hasMaps || !!ofMaps.maps);
  const hasFailed = failed || ofMaps.failed;
  const now = useRef({ composer, prints: ofMaps.maps?.prints, onEnd });
  now.current = { composer, prints: ofMaps.maps?.prints, onEnd };

  useEffect(() => {
    if (hasFailed) now.current.onEnd(new NotExported(say.notOpened));
  }, [hasFailed]);
  useEffect(() => {
    if (!isReady) return;
    const stop = new AbortController();
    const { signal } = stop;
    const kept: KeptPrints = new Map();
    const make = async () => {
      // Strict mode runs an effect twice: nothing is sent by the first one.
      await Promise.resolve();
      signal.throwIfAborted();
      // As the export of one infographic: a page that a new threshold changes is looked at first.
      const isRaised = await data.renew().catch((error) => {
        const isLost = error?.code === 'session-lost';
        throw new NotExported(
          isLost ? exportTexts.failures.unauthenticated : exportTexts.thresholdsUnread,
          true,
        );
      });
      if (isRaised) throw new NotExported(say.raised, true);
      for (;;) {
        signal.throwIfAborted();
        const { composer, prints } = now.current;
        const file = await composer?.settled();
        signal.throwIfAborted();
        if (!file) throw new NotExported(say.notOpened);
        const { blocking } = preflight(file, 'pdf', undefined, prints?.problemsOf(file));
        const problem = blocking.find(({ kind }) => kind !== 'loading');
        if (problem) throw new NotExported(adviceIn(file.definition, problem));
        if (blocking.length > 0) {
          await pause();
          continue;
        }
        let { document } = file;
        let templates: PrintTemplate[] | undefined;
        if (prints && hasMaps) {
          const made = await prints.print(file, 'pdf', () => {}, signal, kept);
          signal.throwIfAborted();
          if ('failed' in made) {
            const block = blockOf(file.definition, made.failed.block);
            throw new NotExported(
              block ? say.ofBlock(nameOf(block), made.failed.detail) : made.failed.detail,
            );
          }
          if ('late' in made || (await composer?.settled()) !== file) {
            await pause();
            continue;
          }
          ({ document, prints: templates } = made);
          const [left] = preflight({ ...file, document }, 'pdf').blocking;
          if (left) throw new NotExported(adviceIn(file.definition, left));
        }
        const metadata = { ...document.metadata, date: new Date().toISOString() };
        const request = {
          ...{ output: 'pdf' as const, document: { ...document, metadata } },
          ...(templates && { prints: templates }),
        };
        const { file: made } = await api.exportFile(record.id, request, signal);
        signal.throwIfAborted();
        return download(made, fileName);
      }
    };
    make().then(
      () => now.current.onEnd(null),
      (error) => {
        if (!signal.aborted) now.current.onEnd(reasonOf(error));
      },
    );
    return () => stop.abort();
  }, [isReady, data, api, record, fileName, hasMaps]);
  return (
    <>
      <div className={styles.preview}>
        <LiveSheets {...{ canvas, data, record, reading }} label={say.preview} select={() => {}} />
      </div>
      <div ref={reading.host} className={styles.host} aria-hidden="true" />
    </>
  );
}

/** Reads it, and waits for its skin. */
function Opened({ data, api, id, onEnd, fileName }: Omit<OneProps, 'record'> & { id: string }): ReactNode {
  const [record, setRecord] = useState<DefinitionRecord | null>(null);
  const skin = useSkin(record?.definition.parameters.theme, data.auth);
  const end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    let isMounted = true;
    api.read(id).then(
      (read) => isMounted && setRecord(read),
      (error) => {
        const code = codeOf(error);
        const isLast = ['unauthenticated', 'offline'].includes(code);
        if (isMounted) end.current(new NotExported(code === 'not-found' ? say.gone : say.notOpened, isLast));
      },
    );
    // For the reading, the drawing and the export together. Once told, this one goes and its export with it.
    const timer = setTimeout(() => end.current(new NotExported(say.tooLong)), LONGEST_MS);
    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [api, id]);
  return record && skin.isReady && <One {...{ data, api, record, onEnd, fileName }} />;
}

export type ExportAllProps = {
  session: Session;
  client: Pick<SeriesClient, 'read'>;
  series: Series;
  /** Those that are chosen, and there. */
  items: readonly SeriesItem[];
  /** The file of this page is there. */
  onDone: (n: number) => void;
  onClose: () => void;
};
type Result = { n: number; name: string; failure: string | null };

/** One PDF after the other, by the export of one infographic: this page stays open. */
export default function ExportAll({
  session,
  client,
  series,
  items,
  onDone,
  onClose,
}: ExportAllProps): ReactNode {
  // The choice as it was made: the board goes on under the dialog.
  const [chosen] = useState(items);
  const [opened, setOpened] = useState<{ data: DataSession; api: ApiClient; left: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  const [isStarted, setIsStarted] = useState(false);
  const [isStopped, setIsStopped] = useState(false);
  const [results, setResults] = useState<readonly Result[]>([]);

  // `turn` asks again. What is left has changed since the board was read.
  useEffect(() => {
    let isMounted = true;
    Promise.all([client.read(series.id), session.openData()]).then(
      ([{ exportsLeft: left }, data]) => {
        const api = createApiClient({ auth: session.auth, fetch, tab: crypto.randomUUID() });
        if (isMounted) setOpened({ data, api, left });
      },
      () => isMounted && setFailed(true),
    );
    return () => {
      isMounted = false;
    };
  }, [client, series.id, session, turn]);

  const left = opened?.left ?? 0;
  const those = chosen.slice(0, left);
  const next = those[results.length];
  const isRunning = isStarted && !isStopped && next !== undefined;
  const isEnded = isStarted && !isRunning;
  const done = results.filter(({ failure }) => failure === null).length;
  const end =
    ({ n, name }: SeriesItem) =>
    (failure: NotExported | null) => {
      setResults((all) =>
        all.some((one) => one.n === n) ? all : [...all, { n, name, failure: failure?.message ?? null }],
      );
      if (!failure) onDone(n);
      if (failure?.isLast) setIsStopped(true);
    };
  // What there is no file of, when it ends: those after the last one that was tried, those above the quota too.
  const untried = chosen.slice(results.length);
  useEffect(() => {
    if (!isRunning) return;
    const ask = (event: Event) => event.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [isRunning]);
  const again = () => {
    setFailed(false);
    setTurn((count) => count + 1);
  };
  return (
    <Dialog
      title={say.title}
      isOpen
      isWide
      // Escape does not throw away what is being made: the button stops it, and what was done is told.
      onClose={() => !isRunning && onClose()}
      actions={
        <>
          <Button onPress={isRunning ? () => setIsStopped(true) : onClose}>
            {isRunning ? say.stop : say.close}
          </Button>
          {failed ? (
            <Button variant="primary" onPress={again}>
              {seriesTexts.board.again}
            </Button>
          ) : (
            !isStarted &&
            those.length > 0 && (
              <Button variant="primary" onPress={() => setIsStarted(true)}>
                {say.start(those.length)}
              </Button>
            )
          )}
        </>
      }
    >
      <div className={styles.export}>
        {!isEnded && <p>{say.help}</p>}
        {failed && <Banner tone="error">{say.notRead}</Banner>}
        {!isStarted && !failed && (
          <p role="status">
            {!opened
              ? say.reading
              : left === 0
                ? say.noneLeft
                : [
                    say.left(left),
                    ...(chosen.length > left ? [say.onlyFirst(left, chosen.length)] : []),
                  ].join(' ')}
          </p>
        )}
        {isStarted && (
          <>
            <p role="status">
              {isRunning
                ? say.running(results.length + 1, those.length, next.name)
                : [...(isStopped ? [say.stopped] : []), say.ended(done, those.length)].join(' ')}
            </p>
            <progress aria-label={say.progress} max={those.length} value={results.length} />
          </>
        )}
        {(results.length > 0 || isEnded) && (
          <ul aria-label={say.results}>
            {results.map(({ n, name, failure }) => (
              <li key={n}>{say.result(name, failure ?? say.done)}</li>
            ))}
            {isEnded && untried.map(({ n, name }) => <li key={n}>{say.result(name, say.notYet)}</li>)}
          </ul>
        )}
        {isEnded && done < chosen.length && <p>{say.kept}</p>}
        {isRunning && opened && next.definition && (
          <Opened
            key={next.n}
            {...{ data: opened.data, api: opened.api, id: next.definition, onEnd: end(next) }}
            // The name first: a long title is cut.
            fileName={fileNameOf(`${next.name} - ${series.title}`, 'pdf')}
          />
        )}
      </div>
    </Dialog>
  );
}
