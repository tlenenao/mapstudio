import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { keepFocus } from '../focus.ts';
import { codeOf, type FailureCode, mayBeCreated } from '../persistence/api.ts';
import type { SaveView, Saving } from '../persistence/useSync.ts';
import { useHolder } from '../reader/holder.ts';
import { readerTexts } from '../texts/reader.ts';
import { texts } from '../texts.ts';
import { causeOf } from './cause.ts';
import { momentOf, useNow } from './moment.ts';
import styles from './save.module.css';
import { announcementOf, isAtRisk, isGone, stateText } from './status.ts';

const say = texts.save;
const reload = <Button onPress={() => location.reload()}>{say.reload}</Button>;

/**
 * `version`: the service has another one, or refuses this one. `take-over`: changes of this tab are written
 * nowhere, and taking over forgets them.
 */
type Choice = 'version' | 'take-over';
function choiceOf({ phase, state }: SaveView): Choice | null {
  if (phase !== 'open') return null;
  if (state.status === 'conflict' || state.status === 'rejected') return 'version';
  return state.status === 'locked' && state.unwritten > 0 ? 'take-over' : null;
}

function ChoiceDialog({
  choice,
  isRefused,
  isOnlyCopy,
  count,
  saving,
  onCopied,
  onGiveUp,
  onClose,
}: {
  choice: Choice;
  /** The service refuses a map. */
  isRefused: boolean;
  /** Deleted elsewhere: nothing to take back. */
  isOnlyCopy: boolean;
  count: number;
  saving: Saving;
  onCopied: (id: string) => void;
  /** Rejects when nothing was given up. */
  onGiveUp: () => Promise<void>;
  onClose: () => void;
}): ReactNode {
  // A second press makes a second copy, before the next render as well.
  const busy = useRef(false);
  const [work, setWork] = useState('');
  const [failure, setFailure] = useState({ text: '', count: 0 });
  const unlessBusy = (action: () => void) => () => {
    if (!busy.current) action();
  };
  const run = async (name: string, action: () => Promise<void>, failed: (error: unknown) => string) => {
    busy.current = true;
    setWork(name);
    try {
      await action();
    } catch (error) {
      setFailure(({ count }) => ({ text: failed(error), count: count + 1 }));
    } finally {
      busy.current = false;
      setWork('');
    }
  };
  const copy = () =>
    run(
      say.copying,
      async () => onCopied(await saving.copy()),
      (error) => (mayBeCreated(error) ? say.perhapsCopied : say.notCopied(causeOf(codeOf(error)))),
    );
  const giveUp = () =>
    run(choice === 'version' ? say.reading : '', onGiveUp, (error) =>
      // Said by the dialog itself, which no longer offers it.
      codeOf(error) === 'not-found' ? '' : say.notReverted(causeOf(codeOf(error))),
    );
  return (
    <Dialog
      title={isOnlyCopy ? say.keepTitle : choice === 'version' ? say.chooseTitle : say.takeOverTitle}
      isOpen
      onClose={unlessBusy(onClose)}
      actions={
        <>
          <Button onPress={unlessBusy(onClose)}>{say.cancel}</Button>
          {!isOnlyCopy && (
            <Button variant="danger" onPress={unlessBusy(() => void giveUp())}>
              {choice === 'version' ? say.revert : say.takeOverWithout}
            </Button>
          )}
          <Button variant="primary" onPress={unlessBusy(() => void copy())}>
            {say.copy}
          </Button>
        </>
      }
    >
      {isRefused && <p>{say.styleRefused}</p>}
      {choice === 'take-over' && <p>{say.takeOverText(count)}</p>}
      {/* It replaces the other one while the dialog is open: read then. */}
      <p role="status">{isOnlyCopy ? say.onlyCopy : say.copyMeans}</p>
      {choice === 'version' && !isOnlyCopy && count > 0 && <p>{say.revertMeans(count)}</p>}
      <p role="status">{work}</p>
      {failure.text && !work && (
        // A new element each time: the same one would not be read again.
        <Banner key={failure.count} tone="error">
          {failure.text}
        </Banner>
      )}
    </Dialog>
  );
}

function failureOf(code: FailureCode | null): { text: string; kind: 'retry' | 'reload' | 'home' } {
  if (code === 'not-found') return { text: say.failures.gone, kind: 'home' };
  if (code === 'too-recent') return { text: say.failures.recent, kind: 'reload' };
  if (code === 'unreadable') return { text: say.failures.unreadable, kind: 'home' };
  return { text: say.failures.other(causeOf(code)), kind: 'retry' };
}

/**
 * The state of the save, in words, with what it asks of the person. To keep mounted while `saving` changes: a
 * copy is announced once it is open. `onCopied` leads to the copy.
 */
export function SaveStatus({
  saving,
  view,
  onCopied,
  message = '',
  onMessageClosed,
}: {
  saving: Saving | null;
  view: SaveView | null;
  onCopied: (id: string) => void;
  /** Of the page that was replaced, until the person closes it. */
  message?: string;
  onMessageClosed?: () => void;
}): ReactNode {
  const line = useRef<HTMLParagraphElement>(null);
  const now = useNow();
  // Another content replaces the page, and the element that had the focus.
  const key = view?.content?.key;
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current && lastKey.current !== key) keepFocus(line);
    lastKey.current = key;
  }, [key]);
  // A copy that ends once the person is elsewhere must not bring them back.
  const shown = useRef<Saving | null>(null);
  useEffect(() => {
    shown.current = saving;
    return () => {
      shown.current = null;
    };
  }, [saving]);
  const holder = useHolder(saving, view);
  const [readAnyway, setReadAnyway] = useState(0);
  // A second press makes a second copy, before the next render as well.
  const isCopying = useRef(false);
  const [notCopied, setNotCopied] = useState({ text: '', count: 0 });
  const duplicate = async (saving: Saving, isWhole: boolean) => {
    if (isCopying.current) return;
    isCopying.current = true;
    try {
      // With what only this page has.
      const id = await (isWhole ? saving.duplicate() : saving.copy());
      if (shown.current === saving) onCopied(id);
    } catch (error) {
      const { perhapsCopied, notCopied, noRoom } = readerTexts;
      const code = codeOf(error);
      const cause = code === 'asset-quota' ? noRoom : causeOf(code);
      setNotCopied(({ count }) => ({
        ...{ text: mayBeCreated(error) ? perhapsCopied : notCopied(cause), count: count + 1 },
      }));
    } finally {
      isCopying.current = false;
    }
  };
  const [isChoosing, setIsChoosing] = useState(false);
  const [copied, setCopied] = useState('');
  const [closed, setClosed] = useState(0);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (view) setSaid((before) => announcementOf(before, view));
  }, [view]);

  /** The button pressed is often gone afterwards: the keyboard goes on from the state, which is then read. */
  const act = async (action: () => unknown) => {
    await action();
    keepFocus(line);
  };
  const button = (label: string, action: () => unknown) => (
    <Button onPress={() => void act(action)}>{label}</Button>
  );

  const alerts: ReactNode[] = [];
  const warnings: { key: string; text: string; action?: ReactNode }[] = [];
  let notice = '';
  let choice: Choice | null = null;
  if (saving && view) {
    const { phase, failure, content, state } = view;
    const { status, pending, unwritten } = state;
    choice = choiceOf(view);
    if (phase === 'failed') {
      const { text, kind } = failureOf(failure);
      const actions = {
        retry: button(say.retry, () => saving.open()),
        reload,
        home: <Link href="/">{say.home}</Link>,
      };
      alerts.push(
        <Banner key="failed" tone="error" action={actions[kind]}>
          {text}
        </Banner>,
      );
    }
    if (choice === 'version') {
      const gone = isGone(view);
      const text = gone ? say.deletedText : status === 'conflict' ? say.conflictText : say.rejectedText;
      const empty = gone ? say.deletedEmpty : status === 'conflict' ? say.conflictEmpty : say.rejectedEmpty;
      const kept = isAtRisk(state) ? say.notKept : say.kept;
      alerts.push(
        <Banner
          key="version"
          tone="error"
          action={<Button onPress={() => setIsChoosing(true)}>{gone ? say.keep : say.choose}</Button>}
        >
          {pending > 0 ? `${text} ${kept}` : empty}
        </Banner>,
      );
    }
    if (phase === 'open') {
      const takeOver = (label: string) =>
        choice ? (
          <Button onPress={() => setIsChoosing(true)}>{label}</Button>
        ) : (
          button(label, () => saving.open({ takeOver: true }))
        );
      // Undefined: the next render says which.
      if (status === 'locked' && holder && content && readAnyway !== content.key) {
        const { name, since, isTaken, mayTakeOver } = holder;
        const from = momentOf(since, now).replace(/^à /, '');
        const kept = pending - unwritten;
        warnings.push({
          key: 'held',
          text: [
            (isTaken ? readerTexts.taken : readerTexts.editing)(name, from),
            kept > 0 && readerTexts.kept(kept),
            choice && say.lockedUnwritten,
          ]
            .filter(Boolean)
            .join(' '),
          action: (
            <>
              {button(readerTexts.read, () => setReadAnyway(content.key))}
              <Button onPress={() => void duplicate(saving, pending === 0)}>{readerTexts.copy}</Button>
              {mayTakeOver && takeOver(readerTexts.takeOver)}
            </>
          ),
        });
      }
      if (status === 'locked' && holder === null)
        warnings.push({
          key: 'locked',
          text: [
            say.lockedText,
            pending > unwritten && say.lockedKept(pending - unwritten),
            choice && say.lockedUnwritten,
          ]
            .filter(Boolean)
            .join(' '),
          action: takeOver(say.takeOver),
        });
      if (status === 'outdated') warnings.push({ key: 'outdated', text: say.outdatedText, action: reload });
      for (const warning of state.warnings)
        warnings.push({
          key: warning,
          text: say.warnings[warning],
          action: warning === 'draft' && button(say.dropDraft, saving.dropUnreadable),
        });
    }
    if (copied === saving.id) notice = say.copied;
    else if (content && content.recovered > 0 && content.key !== closed)
      notice = say.recovered(content.recovered);
  }

  if (message) notice = [notice, message].filter(Boolean).join(' ');

  // Otherwise the dialog would open on its own at the next conflict.
  if (isChoosing && !choice) setIsChoosing(false);

  return (
    <div className={styles.save}>
      {/* Not a live region: it changes at each save. */}
      <p ref={line} tabIndex={-1} className={styles.line}>
        {holder && view?.state.pending === 0 ? readerTexts.line(holder.name) : stateText(view, now)}
      </p>
      {/* These three stay mounted: a region added with its text may not be announced. */}
      <p role="status" className={styles.hidden}>
        {said}
      </p>
      <div className={notice ? '' : styles.hidden}>
        <Banner
          tone="info"
          action={
            notice &&
            button(say.close, () => {
              setCopied('');
              onMessageClosed?.();
              setClosed(view?.content?.key ?? 0);
            })
          }
        >
          {notice}
        </Banner>
      </div>
      <div className={warnings.length > 0 ? '' : styles.hidden}>
        <Banner tone="warning">
          {warnings.map(({ key, text, action }) => (
            <div key={key} className={styles.warning}>
              {text}
              {action}
            </div>
          ))}
        </Banner>
      </div>
      {alerts}
      {notCopied.text && (
        <Banner key={notCopied.count} tone="error">
          {notCopied.text}
        </Banner>
      )}
      {isChoosing && saving && view && choice && (
        <ChoiceDialog
          choice={choice}
          isRefused={view.state.failure === 'style-refused'}
          isOnlyCopy={isGone(view)}
          count={choice === 'version' ? view.state.pending : view.state.unwritten}
          saving={saving}
          onCopied={(id) => {
            if (shown.current !== saving) return;
            void act(() => {
              setIsChoosing(false);
              setCopied(id);
              onCopied(id);
            });
          }}
          onGiveUp={() =>
            act(async () => {
              await (choice === 'version' ? saving.revert() : saving.open({ takeOver: true }));
              setIsChoosing(false);
            })
          }
          onClose={() => setIsChoosing(false)}
        />
      )}
    </div>
  );
}
