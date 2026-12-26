import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { keepFocus } from '../focus.ts';
import type { FailureCode } from '../persistence/api.ts';
import type { SaveView, Saving } from '../persistence/useSync.ts';
import { useHolder } from '../reader/holder.ts';
import { readerTexts } from '../texts/reader.ts';
import { texts } from '../texts.ts';
import type { Choice, ChoiceDialog } from './ChoiceDialog.tsx';
import { causeOf, isGone } from './cause.tsx';
import { copyFailure, makeOnce } from './making.ts';
import { momentOf, useNow } from './moment.ts';
import styles from './save.module.css';
import { announcementOf, isAtRisk, stateText } from './status.ts';

const say = texts.save;
const reload = <Button onPress={() => location.reload()}>{say.reload}</Button>;
// On demand: few saves need it, and it weighs more than all the rest here.
const loadDialog = () => import('./ChoiceDialog.tsx');

function choiceOf({ phase, state }: SaveView): Choice | null {
  if (phase !== 'open') return null;
  if (state.status === 'conflict' || state.status === 'rejected') return 'version';
  return state.status === 'locked' && state.unwritten > 0 ? 'take-over' : null;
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
  // The title of a page that opens takes the focus: when it replaces another one, the state says why.
  const speak = () => keepFocus(line, document.querySelector('h1'));
  // Another content replaces the page, and the element that had the focus.
  const key = view?.content?.key;
  const lastKey = useRef(key);
  useEffect(() => {
    if (lastKey.current && lastKey.current !== key) speak();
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
  const isCopying = useRef(false);
  const [notCopied, setNotCopied] = useState({ text: '', count: 0 });
  const duplicate = (saving: Saving, isWhole: boolean) =>
    makeOnce(
      isCopying,
      // With what only this page has.
      () => (isWhole ? saving.duplicate() : saving.copy()),
      (id) => shown.current === saving && onCopied(id),
      (error) => setNotCopied(({ count }) => ({ text: copyFailure(error), count: count + 1 })),
    );
  const [isChoosing, setIsChoosing] = useState(false);
  const [loading, setLoading] = useState<'waiting' | 'failed' | null>(null);
  const [Choosing, setChoosing] = useState<typeof ChoiceDialog | null>(null);
  const [copied, setCopied] = useState('');
  const [closed, setClosed] = useState(0);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (view) setSaid((before) => announcementOf(before, view));
  }, [view]);

  /** The same button tries again: it keeps the focus. */
  const choose = () => {
    setLoading('waiting');
    loadDialog().then(
      (loaded) => {
        setChoosing(() => loaded.ChoiceDialog);
        setLoading(null);
        setIsChoosing(true);
      },
      () => setLoading('failed'),
    );
  };

  /** The button pressed is often gone afterwards: the keyboard goes on from the state, which is then read. */
  const act = async (action: () => unknown) => {
    await action();
    speak();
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
      const refused = state.failure === 'style-refused' ? say.styleRefusedText : say.rejectedText;
      const text = gone ? say.deletedText : status === 'conflict' ? say.conflictText : refused;
      const empty = gone ? say.deletedEmpty : status === 'conflict' ? say.conflictEmpty : say.rejectedEmpty;
      const kept = isAtRisk(state) ? say.notKept : say.kept;
      alerts.push(
        <Banner
          key="version"
          tone="error"
          action={<Button onPress={choose}>{gone ? say.keep : say.choose}</Button>}
        >
          {pending > 0 ? `${text} ${kept}` : empty}
        </Banner>,
      );
    }
    if (phase === 'open') {
      const takeOver = (label: string) =>
        choice ? (
          <Button onPress={choose}>{label}</Button>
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
  if (loading === 'failed' && !choice) setLoading(null);
  // At once, not at the first conflict: a newer version of the application may have replaced this file by then, and the
  // changes that wait for the choice would be lost. A failure is said when the button is pressed.
  useEffect(() => {
    loadDialog().catch(() => {});
  }, []);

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
      <p role="status" className={loading === 'waiting' ? '' : styles.hidden}>
        {loading === 'waiting' && texts.loading}
      </p>
      {loading === 'failed' && <Banner tone="error">{say.notLoaded}</Banner>}
      {isChoosing && Choosing && saving && view && choice && (
        <Choosing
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
