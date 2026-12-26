import { type ChartProblem, type ExportOutput, pageOf } from '@mapstudio/core';
import { Banner, Button, Select } from '@mapstudio/ui';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { blockOf, nameOf } from '../editor/announce.ts';
import type { KeptPrints, Prints } from '../map/prints.ts';
import type { BlockProblem, Composition } from '../page/compose.ts';
import { ApiFailure, type FailureCode } from '../persistence/api.ts';
import type { SaveView, Saving } from '../persistence/useSync.ts';
import { causeOf } from '../save/cause.tsx';
import { isGone } from '../save/status.ts';
import { printTexts } from '../texts/print.ts';
import { texts } from '../texts.ts';
import styles from './export.module.css';
import { download, fileNameOf } from './file.ts';
import { preflight } from './preflight.ts';

const say = texts.export;
// Before the page is asked for again, when a map is still being drawn.
const PAUSE = 100;
// Typed here: a new code without its text does not compile.
const FAILURES: Record<FailureCode, string> = say.failures;
// By the reason of the service. The other ones are changed in the settings of the map.
const STYLE_REFUSED: Partial<Record<string, string>> = say.styleRefused;
const OUTPUTS = (['pdf', 'pdf-accessible', 'pdf-printer', 'png', 'svg'] satisfies ExportOutput[]).map(
  (value) => ({
    value,
    label: say.outputs[value],
  }),
);

// For the causes that another reading does not solve.
const ADVICE: Partial<Record<string, string>> = {
  [texts.data.unknownIndicator]: say.problems.unknownIndicator,
  [texts.data.errors.token]: say.problems.token,
  [texts.data.errors.denied]: say.problems.denied,
  [texts.data.refusals['unknown-entity']]: say.problems.unknownEntity,
};

function adviceOf({ kind, detail, isLasting }: BlockProblem): string {
  switch (kind) {
    case 'too-long':
      return say.problems.tooLong;
    case 'unplaced':
      return say.problems.unplaced;
    case 'missing-glyph':
      return say.problems.missingGlyph(texts.editor.missingGlyphs(detail));
    case 'chart':
      if (detail === 'not-loaded') return say.problems.notLoaded;
      return detail === 'no-comparison'
        ? say.problems.noComparison
        : say.problems.chart(texts.blocks.problems[detail as ChartProblem]);
    case 'annotation':
    case 'map-source':
    case 'map-fields':
    case 'map-legend':
    case 'map-print':
    case 'map-image':
      return detail;
    case 'loading':
      return say.problems.loading;
    case 'error':
      return say.problems.error(detail, ADVICE[detail] ?? (isLasting && say.problems.lasting));
    case 'partial':
      return say.problems.partial(detail, isLasting);
    case 'missing-source':
      return say.problems.missingSource(detail);
    case 'missing-map':
      return say.problems.missingMap;
    case 'heavy-map':
      return say.problems.heavyMap;
    case 'remote-picture':
      return say.problems.remotePicture;
    case 'map-overlap':
      return detail || say.problems.mapOverlap;
    case 'no-data':
      return say.problems.noData;
    case 'no-bleed':
      return say.problems.noBleed;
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

// The state means nothing until the page is open: `saved`, perhaps, of a version that was given up.
const isSaved = ({ phase, state }: SaveView) => phase === 'open' && state.pending === 0;
// What this device kept, until the service answers. Sending would open the page again, and close this dialog.
const isReopening = ({ state }: SaveView) => state.readOnly && state.status === 'offline';
function whyNotSaved(view: SaveView): string {
  const { phase, state } = view;
  const { status, failure } = state;
  if (phase !== 'open') return say.notOpen;
  if (isGone(view)) return say.notSaved(say.gone);
  if (status === 'outdated') return say.notSaved(FAILURES['too-recent']);
  if (status === 'conflict' || status === 'rejected') return say.notSaved(say.choose);
  if (status === 'locked') return say.notSaved(FAILURES.locked);
  if (failure === 'unauthenticated') return say.notSaved(FAILURES.unauthenticated);
  if (isReopening(view)) return say.notYetOpen;
  return say.notSaved(say.retry(causeOf(failure)));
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
  onHide,
}: {
  title: string;
  problems: readonly BlockProblem[];
  definition: Composition['definition'];
  onSelect: (block: string) => void;
  onHide?: ((block: string, layer: string) => void) | undefined;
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
              {onHide && problem.layer !== undefined && (
                <Button
                  aria-label={printTexts.hideOne(name)}
                  onPress={() => onHide(problem.block, problem.layer ?? '')}
                >
                  {printTexts.hide}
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
  saving,
  block,
  prints: ofPage,
  opener,
  onFocus,
  onSelect,
  onHide,
  onClose,
}: {
  /** The page shown, for its problems. */
  composition: Composition;
  /** The page once nothing waits any more: the one that is judged and sent. */
  settled: () => Promise<Composition>;
  /** The page is saved first: the service refuses a revision that it does not have. */
  saving: Pick<Saving, 'getView' | 'subscribe' | 'flush' | 'exportFile'>;
  /** This one alone, in SVG and at its size. */
  block?: string | undefined;
  /** The files of the maps. Without them, a page with a map cannot be exported. */
  prints?: Pick<Prints, 'print' | 'problemsOf'> | undefined;
  /** The button that opens it. Without it, the closing gives the focus back to what had it. */
  opener?: RefObject<HTMLElement | null>;
  /** The person comes to it. */
  onFocus?: () => void;
  /** Shows the block, and may take the focus there. */
  onSelect: (block: string) => void;
  /** Hides a layer that cannot be printed. Without it, the page cannot be changed. */
  onHide?: ((block: string, layer: string) => void) | undefined;
  onClose: () => void;
}): ReactNode {
  const title = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [output, setOutput] = useState<ExportOutput>(block === undefined ? 'pdf' : 'svg');
  // The export on its way. Read before the next render too: a second press must not start another.
  const running = useRef<AbortController>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  // The map to blame for this failure.
  const [refused, setRefused] = useState<string | null>(null);
  // Of a map: only when another try may do better.
  const [mayRetry, setMayRetry] = useState(false);

  // The block selected from here last: the closing goes back to it.
  const selected = useRef<HTMLElement | null>(null);
  // Before anything is taken off the page: the focus would already be lost.
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const dialog = heading.current?.parentElement;
    const button = opener?.current;
    // Loaded late: the person may already be typing elsewhere.
    if (!before?.matches('input, [contenteditable="true"]')) {
      heading.current?.focus();
      // Both in view, when the whole screen scrolls.
      button?.scrollIntoView();
      dialog?.scrollIntoView({ block: 'nearest' });
    }
    return () => {
      if (!dialog?.contains(document.activeElement)) return;
      const back = [selected.current, button, before].find((element) => element?.isConnected);
      back?.focus();
    };
  }, [opener]);
  // In a small window, it scrolls with the page, and inside. What was in view before it says something more stays there:
  // the dialog, and what has the focus in it. The person may have scrolled away: nothing pulls them back.
  const inView = useRef<Element[]>([]);
  useLayoutEffect(() => {
    const dialog = heading.current?.parentElement;
    const look = () => {
      const focused = document.activeElement;
      inView.current = [];
      if (!focused || !dialog?.contains(focused)) return;
      const { top, bottom } = dialog.getBoundingClientRect();
      const [first, last] = [Math.max(top, 0), Math.min(bottom, innerHeight)];
      const isWhole = (element: Element) => {
        const box = element.getBoundingClientRect();
        return box.top >= first - 1 && box.bottom <= last + 1;
      };
      inView.current = [dialog, focused].filter(isWhole);
    };
    const keep = () => {
      for (const element of inView.current) element.scrollIntoView({ block: 'nearest' });
      look();
    };
    keep();
    const events = ['scroll', 'focusin'];
    for (const event of events) addEventListener(event, look, true);
    // Also when the person enlarges the page.
    addEventListener('resize', keep);
    return () => {
      for (const event of events) removeEventListener(event, look, true);
      removeEventListener('resize', keep);
    };
  });
  const select = (block: string) => {
    onSelect(block);
    const here = document.activeElement as HTMLElement | null;
    if (!heading.current?.parentElement?.contains(here)) selected.current = here;
  };
  useEffect(() => () => running.current?.abort(), []);

  const view = useSyncExternalStore(saving.subscribe, saving.getView);
  const { state } = view;
  const isStored = isSaved(view);
  useEffect(() => {
    if (isStored) setFailure((failure) => (failure.startsWith(say.notSaved('')) ? '' : failure));
  }, [isStored]);
  // Otherwise they cannot be sent: the export says why.
  const waits = !state.readOnly && state.pending > 0 && ['saving', 'offline'].includes(state.status);
  const { definition } = composition;
  // The block may be removed while the dialog is open: nothing is left to export.
  const isLost = block !== undefined && !blockOf(definition, block);
  useLayoutEffect(() => {
    if (isLost) onClose();
  }, [isLost, onClose]);
  const shown = useRef(definition);
  useLayoutEffect(() => {
    shown.current = definition;
  }, [definition]);
  // Alone, a block leaves behind what is around it: a map would lose its legend and its credits, and is refused.
  const prints = block === undefined ? ofPage : undefined;
  const judge = (page: Composition) => preflight(page, output, block, prints?.problemsOf(page));
  const { blocking, warnings } = judge(composition);
  const isBlocked = blocking.length > 0;
  useEffect(() => {
    if (!isBlocked) setMessage((message) => (message === say.refused ? '' : message));
  }, [isBlocked]);

  /** A file made, a message or a failure. Nothing at all once cancelled: another export may be on its way. */
  function end(
    stop: AbortController,
    {
      said = '',
      failed = '',
      block = null,
      retry = false,
    }: { said?: string; failed?: string; block?: string | null; retry?: boolean },
  ) {
    if (running.current !== stop) return;
    running.current = null;
    setIsRunning(false);
    setMessage(said);
    setFailure(failed);
    setRefused(block);
    setMayRetry(retry);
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
    // Of this export only: another one prints its maps again.
    const kept: KeptPrints = new Map();
    try {
      let page: Composition;
      let document: Composition['document'];
      const step = (text: string) => running.current === stop && setMessage(text);
      // Again when it has changed meanwhile: the file and its revision are those of one page.
      for (;;) {
        page = await settled();
        const hasMaps = pageOf(page.definition).blocks.some(({ type }) => type === 'map');
        if (stop.signal.aborted) return;
        if (block !== undefined && !blockOf(page.definition, block)) return onClose();
        if (judge(page).blocking.length > 0) return end(stop, { said: say.refused });
        const view = saving.getView();
        if (isSaved(view)) {
          ({ document } = page);
          if (!prints || !hasMaps) break;
          step(printTexts.steps.page);
          const printed = await prints.print(
            page,
            output,
            (at, of) => step(printTexts.steps.map(at, of)),
            stop.signal,
            kept,
          );
          if (stop.signal.aborted) return;
          if ('failed' in printed) {
            const { block, detail, mayRetry } = printed.failed;
            return end(stop, { failed: detail, block, retry: mayRetry });
          }
          if ('late' in printed) {
            await new Promise((resolve) => setTimeout(resolve, PAUSE));
            continue;
          }
          step(printTexts.steps.compose);
          // Its maps are kept: another turn only prints what changed meanwhile.
          if ((await settled()) !== page || !isSaved(saving.getView())) continue;
          ({ document } = printed);
          // Now that the files are there: a map without its own stops here.
          const [problem] = preflight({ ...page, document }, output, block).blocking;
          if (problem) return end(stop, { failed: adviceOf(problem), block: problem.block || null });
          break;
        }
        if (isReopening(view)) return end(stop, { failed: whyNotSaved(view) });
        setMessage(say.saving);
        await saving.flush();
        if (stop.signal.aborted) return;
        const now = saving.getView();
        // Nothing was stored: another turn would not help.
        if (!isSaved(now) && now.state.revision === view.state.revision)
          return end(stop, { failed: whyNotSaved(now) });
      }
      setMessage(document.files.length > 0 ? `${printTexts.steps.file} ${say.running}` : say.running);
      const { revision } = saving.getView().state;
      const metadata = { ...document.metadata, date: new Date().toISOString(), revision };
      const request = { output, document: { ...document, metadata }, ...(block !== undefined && { block }) };
      const { file, warnings } = await saving.exportFile(request, stop.signal);
      if (stop.signal.aborted) return;
      const name = fileNameOf(block === undefined ? document.title : nameIn(page.definition, block), output);
      download(file, name);
      const said = [say.done(name), ...warnings.map((warning) => say.printer.warnings[warning])];
      if (shown.current !== page.definition) said.push(say.changed);
      end(stop, { said: said.join(' ') });
    } catch (error) {
      if (!(error instanceof ApiFailure)) return end(stop, { failed: say.notMade });
      const { code, block, kind } = error;
      const printer: Partial<Record<FailureCode, string>> =
        output === 'pdf-printer' ? say.printer.failures : {};
      const failed =
        block === null
          ? (printer[code] ?? FAILURES[code])
          : code === 'style-refused'
            ? (STYLE_REFUSED[kind ?? ''] ?? say.styleRefused.other)
            : output === 'pdf-printer'
              ? say.printer.mapRefused
              : say.problems.mapRefused;
      end(stop, { failed, block });
    }
  }

  return (
    <dialog
      open
      // A click on its text keeps the focus here, and the keys with it.
      tabIndex={-1}
      aria-labelledby={title}
      className={styles.dialog}
      onFocus={onFocus}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) onClose();
      }}
    >
      <h2 id={title} ref={heading} tabIndex={-1}>
        {block === undefined ? say.title : say.blockTitle}
      </h2>
      {block === undefined ? (
        <Select label={say.output} value={output} options={OUTPUTS} onChange={setOutput} />
      ) : (
        <p>{say.ofBlock(nameIn(definition, block))}</p>
      )}
      {output === 'pdf-accessible' && <p>{say.accessible}</p>}
      {output === 'pdf-printer' && <p>{say.printer.note}</p>}
      <Problems
        definition={definition}
        onSelect={select}
        onHide={onHide}
        title={say.blocking}
        problems={blocking}
      />
      <Problems definition={definition} onSelect={select} title={say.warnings} problems={warnings} />
      {waits && <p>{say.unsaved}</p>}
      {/* Always there: a region added with its text may not be announced. */}
      <p role="status">{message}</p>
      {isRunning && <Elapsed />}
      {failure && (
        <Banner
          tone="error"
          action={
            refused !== null && (
              <>
                <Button
                  aria-label={say.selectOne(nameIn(definition, refused))}
                  onPress={() => select(refused)}
                >
                  {say.select}
                </Button>
                {mayRetry && (
                  <Button
                    onPress={() => {
                      // This button goes with the failure.
                      heading.current?.focus();
                      void start();
                    }}
                  >
                    {printTexts.retry}
                  </Button>
                )}
              </>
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
