import type { Auth } from '@mapstudio/auth';
import { Button } from '@mapstudio/ui';
import { lazy, type ReactNode, Suspense, useRef, useState } from 'react';
import { texts } from '../texts.ts';
import type { HelpProps } from './Help.tsx';
import { goTo, isSeen, useTour } from './tour.ts';

const Help = lazy(() =>
  import('./Help.tsx').catch(() => ({
    default: (_: HelpProps) => <span role="alert">{texts.help.notLoaded}</span>,
  })),
);

/** `isOffering`: with the tour beside it, for who has not seen it. It never starts by itself. */
export function HelpButton({ auth, isOffering }: { auth: Auth; isOffering?: boolean }): ReactNode {
  const trigger = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const step = useTour();
  const state = auth.getState();
  const username = state.status === 'signed-out' ? '' : state.username;
  return (
    <>
      <Button ref={trigger} aria-expanded={isOpen} onPress={() => setIsOpen(!isOpen)}>
        {texts.help.open}
      </Button>
      {isOffering && step === null && !isSeen(username) && (
        <>
          {' '}
          <Button onPress={() => goTo(0, true)}>{texts.help.tour}</Button>
        </>
      )}
      {(isOpen || step !== null) && (
        <Suspense>
          <Help {...{ trigger, isOpen, username }} onClose={() => setIsOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
