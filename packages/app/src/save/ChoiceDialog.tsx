import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useRef, useState } from 'react';
import { codeOf, mayBeCreated } from '../persistence/api.ts';
import type { Saving } from '../persistence/useSync.ts';
import { texts } from '../texts.ts';
import { causeOf } from './cause.tsx';

const say = texts.save;

/**
 * `version`: the service has another one, or refuses this one. `take-over`: changes of this tab are written
 * nowhere, and taking over forgets them.
 */
export type Choice = 'version' | 'take-over';

export function ChoiceDialog({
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
