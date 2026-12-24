import type { Auth, AuthErrorCode } from '@mapstudio/auth';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { openSession, type Session, type Started, startAuth } from './session.ts';
import { texts } from './texts.ts';

/** `ask` must stay the same function: another one asks again. */
export function useAnswer<T>(ask: () => Promise<T>): 'waiting' | 'failed' | { value: T } {
  const [answer, setAnswer] = useState<'waiting' | 'failed' | { value: T }>('waiting');
  useEffect(() => {
    let mounted = true;
    ask().then(
      (value) => mounted && setAnswer({ value }),
      () => mounted && setAnswer('failed'),
    );
    return () => {
      mounted = false;
    };
  }, [ask]);
  return answer;
}

const Waiting = () => (
  <main>
    <p role="status">{texts.loading}</p>
  </main>
);
/** Nothing is open yet: loading the page again loses no work, and goes on with a sign-in that was ending. */
export const Unavailable = () => (
  <main>
    <h1>{texts.session.title}</h1>
    <p role="alert">{texts.session.unavailable}</p>
    <Button onPress={() => location.reload()}>{texts.session.retry}</Button>
  </main>
);

export function SignIn({
  auth,
  returnTo,
  children,
}: {
  auth: Auth;
  returnTo: string;
  children?: ReactNode;
}): ReactNode {
  const [failure, setFailure] = useState<AuthErrorCode | null>(null);
  const signIn = () => auth.signIn(returnTo).catch(() => setFailure('unavailable'));
  return (
    <main>
      <h1>{texts.session.title}</h1>
      {failure ? <p role="alert">{texts.session.failures[failure]}</p> : children}
      <Button variant="primary" onPress={signIn}>
        {texts.session.signIn}
      </Button>
    </main>
  );
}

function Opened({ started, children }: { started: Started; children: (session: Session) => ReactNode }) {
  const open = useCallback(() => openSession(started), [started]);
  const session = useAnswer(open);
  if (session === 'waiting') return <Waiting />;
  return session === 'failed' ? <Unavailable /> : children(session.value);
}

function Gate({ started, children }: { started: Started; children: (session: Session) => ReactNode }) {
  const { auth } = started;
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [before] = useState(status);
  // `lost` keeps the page and its work.
  if (status !== 'signed-out') return <Opened started={started}>{children}</Opened>;
  return (
    <SignIn auth={auth} returnTo={location.pathname + location.search + location.hash}>
      {before !== 'signed-out' && <p role="status">{texts.session.signedOut}</p>}
    </SignIn>
  );
}

/** What needs a session. Above the routes: going from one to the other keeps it, and its results. */
export function SignedIn({ children }: { children: (session: Session) => ReactNode }): ReactNode {
  const started = useAnswer(startAuth);
  if (started === 'waiting') return <Waiting />;
  return started === 'failed' ? <Unavailable /> : <Gate started={started.value}>{children}</Gate>;
}
