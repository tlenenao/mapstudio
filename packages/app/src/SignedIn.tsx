import { type Auth, AuthError } from '@mapstudio/auth';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { measureSession } from './measures.ts';
import { leaving } from './persistence/leave.ts';
import { openSession, type Session, type Started, startAuth } from './session.ts';
import { texts } from './texts.ts';

type Answer<T> = 'waiting' | { value: T; failed?: never } | { failed: true; error: unknown };
/** `ask` must stay the same function: another one asks again. */
export function useAnswer<T>(ask: () => Promise<T>): Answer<T> {
  const [answer, setAnswer] = useState<Answer<T>>('waiting');
  useEffect(() => {
    let mounted = true;
    ask().then(
      (value) => mounted && setAnswer({ value }),
      (error) => mounted && setAnswer({ failed: true, error }),
    );
    return () => {
      mounted = false;
    };
  }, [ask]);
  return answer;
}

// The keyboard and the screen readers follow: the button that had the focus may be gone.
const focus = (heading: HTMLElement | null) => heading?.focus();

export const Waiting = () => (
  <main>
    <h1>{texts.callback.title}</h1>
    <p role="status">{texts.loading}</p>
  </main>
);
/** Nothing is open yet: loading the page again loses no work, and goes on with a sign-in that was ending. */
export const Unavailable = ({ error }: { error: unknown }) => (
  <main>
    <h1>{texts.session.title}</h1>
    <p role="alert">
      {error instanceof AuthError ? texts.session.failures[error.code] : texts.session.unavailable}
    </p>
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
  const [failures, setFailures] = useState(0);
  const signIn = () => auth.signIn(returnTo).catch(() => setFailures((count) => count + 1));
  return (
    <main>
      <h1 ref={focus} tabIndex={-1}>
        {texts.session.title}
      </h1>
      {failures > 0 ? (
        // A new element each time: the same one would not be read again.
        <p key={failures} role="alert">
          {texts.session.failures.unavailable}
        </p>
      ) : (
        children
      )}
      <Button variant="primary" onPress={signIn}>
        {texts.session.signIn}
      </Button>
    </main>
  );
}

function Opened({ started, children }: { started: Started; children: (session: Session) => ReactNode }) {
  const open = useCallback(() => openSession(started), [started]);
  const session = useAnswer(open);
  useEffect(() => measureSession(started.auth), [started]);
  if (session === 'waiting') return <Waiting />;
  return session.failed ? <Unavailable error={session.error} /> : children(session.value);
}

function Gate({ started, children }: { started: Started; children: (session: Session) => ReactNode }) {
  const { auth } = started;
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [before] = useState(status);
  // `lost` keeps the page and its work.
  if (status !== 'signed-out') return <Opened started={started}>{children}</Opened>;
  return (
    <SignIn auth={auth} returnTo={location.pathname + location.search + location.hash}>
      {before !== 'signed-out' && (
        <p role="status">
          {texts.session.signedOut} {leaving.farewell}
        </p>
      )}
    </SignIn>
  );
}

/** What needs a session. Above the routes: going from one to the other keeps it, and its results. */
export function SignedIn({ children }: { children: (session: Session) => ReactNode }): ReactNode {
  const started = useAnswer(startAuth);
  if (started === 'waiting') return <Waiting />;
  if (started.failed) return <Unavailable error={started.error} />;
  return <Gate started={started.value}>{children}</Gate>;
}
