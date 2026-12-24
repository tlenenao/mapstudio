import type { ChartProblem } from '@mapstudio/core';
import { Banner, Button, Select } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { blockOf, nameOf } from '../editor/announce.ts';
import type { BlockProblem, Composition } from '../page/compose.ts';
import { ApiFailure, type FailureCode, type FileOutput, type FileRequest } from '../persistence/api.ts';
import { texts } from '../texts.ts';
import styles from './export.module.css';
import { download, fileNameOf } from './file.ts';
import { preflight } from './preflight.ts';

const say = texts.export;
// Typed here: a new code without its text does not compile.
const FAILURES: Record<FailureCode, string> = say.failures;
const OUTPUTS = (['pdf', 'pdf-accessible', 'png', 'svg'] satisfies FileOutput[]).map((value) => ({
  value,
  label: say.outputs[value],
}));

// For the causes that another reading does not solve.
const ADVICE: Partial<Record<string, string>> = {
  [texts.data.unknownIndicator]: say.problems.unknownIndicator,
  [texts.data.errors.token]: say.problems.token,
};

function adviceOf({ kind, detail }: BlockProblem): string {
  switch (kind) {
    case 'too-long':
      return say.problems.tooLong;
    case 'unplaced':
      return say.problems.unplaced;
    case 'missing-glyph':
      return say.problems.missingGlyph(texts.editor.missingGlyphs(detail));
    case 'chart':
      return detail === 'no-comparison'
        ? say.problems.noComparison
        : say.problems.chart(texts.blocks.problems[detail as ChartProblem]);
    case 'loading':
      return say.problems.loading;
    case 'error':
      return say.problems.error(detail, ADVICE[detail]);
    case 'missing-source':
      return say.problems.missingSource(detail);
    case 'missing-map':
      return say.problems.missingMap;
    case 'heavy-map':
      return say.problems.heavyMap;
    case 'remote-picture':
      return say.problems.remotePicture;
    case 'map-overlap':
      return say.problems.mapOverlap;
    case 'not-drawn':
      return say.problems.notDrawn;
    case 'no-data':
      return say.problems.noData;
    case 'missing-alt':
      return say.problems.missingAlt;
    case 'nothing-to-read':
      return say.problems.nothingToRead;
    case 'no-title':
      return say.problems.noTitle;
    case 'empty-drawing':
      return say.problems.emptyDrawing;
    case 'off-sheet':
      return detail === 'text' ? say.problems.textOffSheet : say.problems.offSheet;
    case 'title-order':
      return say.problems.titleOrder;
    case 'blank-title':
      return say.problems.blankTitle;
  }
}

function nameIn(definition: Composition['definition'], id: string): string {
  const block = blockOf(definition, id);
  return block ? nameOf(block) : say.unknownBlock;
}

// Its button goes with it: without this, the focus would be nowhere.
const keepFocus = (item: HTMLLIElement | null) => () => {
  if (item?.contains(document.activeElement)) item.closest('dialog')?.querySelector('h2')?.focus();
};

function Problems({
  title,
  problems,
  definition,
  onSelect,
}: {
  title: string;
  problems: readonly BlockProblem[];
  definition: Composition['definition'];
  onSelect: (block: string) => void;
}): ReactNode {
  const id = useId();
  if (problems.length === 0) return null;
  const keys = problems.map(({ block, kind, detail }) => `${block} ${kind} ${detail}`);
  return (
    <>
      <h3 id={id}>{title}</h3>
      <ul className={styles.problems} aria-labelledby={id}>
        {problems.map((problem, i) => {
          // Empty: a problem of the page.
          const name = problem.block && nameIn(definition, problem.block);
          const same = keys.slice(0, i).filter((key) => key === keys[i]).length;
          return (
            <li key={`${keys[i]} ${same}`} ref={keepFocus}>
              <span>{name ? texts.editor.problem(name, adviceOf(problem)) : adviceOf(problem)}</span>
              {name && (
                <Button aria-label={say.selectOne(name)} onPress={() => onSelect(problem.block)}>
                  {say.select}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

// Not a live region: it changes every second.
function Elapsed(): ReactNode {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <p>{say.elapsed(seconds)}</p>;
}

/** Not modal: the page can be changed meanwhile. It goes with its export: mounted only while it is open. */
export default function ExportDialog({
  composition,
  settled,
  revision,
  isSaved,
  send,
  onSelect,
  onClose,
}: {
  /** The page shown, for its problems. */
  composition: Composition;
  /** The page once nothing waits any more: the one that is judged and sent. */
  settled: () => Promise<Composition>;
  /** The last one that the service stored: it refuses a later one. */
  revision: () => number;
  /** False while changes wait to be saved. */
  isSaved: boolean;
  /** `exportFile` of the `ApiClient`, for this infographic. */
  send: (request: FileRequest, signal: AbortSignal) => Promise<Blob>;
  onSelect: (block: string) => void;
  onClose: () => void;
}): ReactNode {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [output, setOutput] = useState<FileOutput>('pdf');
  // The export on its way. Read before the next render too: a second press must not start another.
  const running = useRef<AbortController>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  // The map to blame for this failure.
  const [refused, setRefused] = useState<string | null>(null);

  // Before anything is taken off the page: the focus would already be lost.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const dialog = heading.current?.parentElement;
    heading.current?.focus();
    return () => {
      if (dialog?.contains(document.activeElement)) before?.focus();
    };
  }, []);
  useEffect(() => () => running.current?.abort(), []);

  const { definition } = composition;
  const shown = useRef(definition);
  useLayoutEffect(() => {
    shown.current = definition;
  }, [definition]);
  const { blocking, warnings } = preflight(composition, output);
  const isBlocked = blocking.length > 0;
  useEffect(() => {
    if (!isBlocked) setMessage((message) => (message === say.refused ? '' : message));
  }, [isBlocked]);

  /** A file made, a message or a failure. Nothing at all once cancelled: another export may be on its way. */
  function end(
    stop: AbortController,
    { said = '', failed = '', block = null }: { said?: string; failed?: string; block?: string | null },
  ) {
    if (running.current !== stop) return;
    running.current = null;
    setIsRunning(false);
    setMessage(said);
    setFailure(failed);
    setRefused(block);
  }
  function cancel() {
    const stop = running.current;
    if (!stop) return;
    stop.abort();
    end(stop, { said: say.cancelled });
  }
  async function start() {
    if (running.current) return;
    const stop = new AbortController();
    running.current = stop;
    setIsRunning(true);
    setMessage('');
    setFailure('');
    try {
      const page = await settled();
      if (stop.signal.aborted) return;
      if (preflight(page, output).blocking.length > 0) return end(stop, { said: say.refused });
      setMessage(say.running);
      const { document } = page;
      const metadata = { ...document.metadata, revision: revision() };
      const file = await send({ output, document: { ...document, metadata } }, stop.signal);
      if (stop.signal.aborted) return;
      const name = fileNameOf(document.title, output);
      download(file, name);
      end(stop, { said: say.done(name) + (shown.current === page.definition ? '' : ` ${say.changed}`) });
    } catch (error) {
      if (!(error instanceof ApiFailure)) return end(stop, { failed: say.notMade });
      const { code, block } = error;
      end(stop, { failed: block === null ? FAILURES[code] : say.problems.mapRefused, block });
    }
  }

  return (
    <dialog
      open
      aria-labelledby={title}
      className={styles.dialog}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) onClose();
      }}
    >
      <h2 id={title} ref={heading} tabIndex={-1}>
        {say.title}
      </h2>
      <Select label={say.output} value={output} options={OUTPUTS} onChange={setOutput} />
      {output === 'pdf-accessible' && <p>{say.accessible}</p>}
      <Problems {...{ definition, onSelect }} title={say.blocking} problems={blocking} />
      <Problems {...{ definition, onSelect }} title={say.warnings} problems={warnings} />
      {!isSaved && <p>{say.unsaved}</p>}
      {/* Always there: a region added with its text may not be announced. */}
      <p role="status">{message}</p>
      {isRunning && <Elapsed />}
      {failure && (
        <Banner
          tone="error"
          action={
            refused !== null && (
              <Button
                aria-label={say.selectOne(nameIn(definition, refused))}
                onPress={() => onSelect(refused)}
              >
                {say.select}
              </Button>
            )
          }
        >
          {refused === null ? failure : texts.editor.problem(nameIn(definition, refused), failure)}
        </Banner>
      )}
      <div className={styles.actions}>
        {/* One button: the focus stays on it. */}
        <Button onPress={isRunning ? cancel : onClose}>{isRunning ? say.cancel : say.close}</Button>
        <Button variant="primary" onPress={() => void start()}>
          {say.start}
        </Button>
      </div>
    </dialog>
  );
}
