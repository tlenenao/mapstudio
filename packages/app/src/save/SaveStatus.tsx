import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { type FailureCode, mayBeCreated } from '../persistence/api.ts';
import type { SaveView, Saving } from '../persistence/useSync.ts';
import { texts } from '../texts.ts';
import styles from './save.module.css';
import { announcementOf, isAtRisk, stateText } from './status.ts';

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
  count,
  saving,
  onCopied,
  onGiveUp,
  onClose,
}: {
  choice: Choice;
  count: number;
  saving: Saving;
  onCopied: (id: string) => void;
  onGiveUp: () => void;
  onClose: () => void;
}): ReactNode {
  // A second press makes a second copy, before the next render as well.
  const busy = useRef(false);
  const [isCopying, setIsCopying] = useState(false);
  const [failure, setFailure] = useState({ text: '', count: 0 });
  const unlessBusy = (action: () => void) => () => {
    if (busy) action();
  };
  const copy = async () => {
    busy.current = true;
    setIsCopying(true);
    try {
      onCopied(await saving.copy());
    } catch (error) {
      const text = mayBeCreated(error) ? say.perhapsCopied : say.notCopied;
      setFailure((before) => ({ text, count: before.count + 1 }));
    } finally {
      busy.current = false;
      setIsCopying(false);
    }
  };
  return (
    <Dialog
      title={choice === 'version' ? say.chooseTitle : say.takeOverTitle}
      isOpen
      onClose={unlessBusy(onClose)}
      actions={
        <>
          <Button onPress={unlessBusy(onClose)}>{say.cancel}</Button>
          <Button variant="danger" onPress={unlessBusy(onGiveUp)}>
            {choice === 'version' ? say.revert : say.takeOverWithout}
          </Button>
          <Button variant="primary" onPress={unlessBusy(() => void copy())}>
            {say.copy}
          </Button>
        </>
      }
    >
      {choice === 'take-over' && <p>{say.takeOverText(count)}</p>}
      <p>{say.copyMeans}</p>
      {choice === 'version' && count > 0 && <p>{say.revertMeans(count)}</p>}
      <p role="status">{isCopying ? say.copying : ''}</p>
      {failure.text && !isCopying && (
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
  if (code === 'unauthenticated') return { text: say.failures.session, kind: 'retry' };
  return { text: say.failures.silent, kind: 'retry' };
}

/**
 * The state of the save, in words, with what it asks of the person. To keep mounted while `saving` changes: a
 * copy is announced once it is open. `onCopied` leads to the copy.
 */
export function SaveStatus({
  saving,
  view,
  onCopied,
}: {
  saving: Saving | null;
  view: SaveView | null;
  onCopied: (id: string) => void;
}): ReactNode {
  const line = useRef<HTMLParagraphElement>(null);
  const [isChoosing, setIsChoosing] = useState(false);
  const [copied, setCopied] = useState('');
  const [closed, setClosed] = useState(0);
  const [said, setSaid] = useState('');
  useEffect(() => {
    if (view) setSaid((before) => announcementOf(before, view) && stateText(view, new Date()));
  }, [view]);

  /** The button pressed is often gone afterwards: the keyboard goes on from the state, which is then read. */
  const act = async (action: () => unknown) => {
    await action();
    // After the dialog has given the focus back.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) line.current?.click();
      }),
    );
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
    const { status, pending } = state;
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
      const text = status === 'conflict' ? say.conflictText : say.rejectedText;
      const kept = isAtRisk(state) ? say.notKept : say.kept;
      alerts.push(
        <Banner
          key="version"
          tone="error"
          action={<Button onPress={() => setIsChoosing(true)}>{say.choose}</Button>}
        >
          {pending > 0 ? `${text} ${kept}` : say.rejectedEmpty}
        </Banner>,
      );
    }
    if (phase === 'open') {
      if (status === 'locked')
        warnings.push({
          key: 'locked',
          text: choice ? `${say.lockedText} ${say.lockedUnwritten}` : say.lockedText,
          action: choice ? (
            <Button onPress={() => setIsChoosing(true)}>{say.takeOver}</Button>
          ) : (
            button(say.takeOver, () => saving.open({ takeOver: true }))
          ),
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

  // Otherwise the dialog would open on its own at the next conflict.
  if (isChoosing && !choice) setIsChoosing(false);

  return (
    <div className={styles.save}>
      {/* Not a live region: it changes at each save. */}
      <p ref={line} tabIndex={-1} className={styles.line}>
        {stateText(view, new Date())}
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
      {isChoosing && saving && view && choice && (
        <ChoiceDialog
          choice={choice}
          count={choice === 'version' ? view.state.pending : view.state.unwritten}
          saving={saving}
          onCopied={(id) =>
            void act(() => {
              setIsChoosing(false);
              setCopied(id);
              onCopied(id);
            })
          }
          onGiveUp={() =>
            void act(() => {
              setIsChoosing(false);
              return choice === 'version' ? saving.revert() : saving.open({ takeOver: true });
            })
          }
          onClose={() => setIsChoosing(false)}
        />
      )}
    </div>
  );
}
