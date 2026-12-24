import type { Auth } from '@mapstudio/auth';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { signInAgain, signOut } from '../persistence/leave.ts';
import { texts } from '../texts.ts';
import styles from './editor.module.css';

/** The session, from the page of the author. `isKept`: every change is written somewhere. */
export function Account({ auth, isKept }: { auth: Auth; isKept: boolean }): ReactNode {
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [failed, setFailed] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const { session } = texts;
  const signIn = () => {
    setFailed(false);
    signInAgain(auth, location.pathname + location.search).catch(() => setFailed(true));
  };
  const leave = () => {
    setIsLeaving(true);
    void Promise.resolve(signOut && auth.signOut()).finally(() => setIsLeaving(false));
  };
  return (
    <div className={styles.account}>
      {status === 'lost' && (
        <Banner
          tone="error"
          action={
            <Button variant="primary" onPress={signIn}>
              {session.signInAgain}
            </Button>
          }
        >
          {session.lost} {isKept ? session.kept : session.kept}
          {failed && ` ${session.failures.unavailable}`}
        </Banner>
      )}
      {/* The last send may take a while. */}
      <p role="status">{isLeaving ? session.leaving : ''}</p>
      <Button onPress={() => !isLeaving && leave()}>{session.signOut}</Button>
    </div>
  );
}
