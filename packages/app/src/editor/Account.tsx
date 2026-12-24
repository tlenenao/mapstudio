import type { Auth } from '@mapstudio/auth';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { texts } from '../texts.ts';
import styles from './editor.module.css';

/** The session, from the page of the author. Leaving it loses what is not saved: until 1.13, everything. */
export function Account({ auth, isChanged }: { auth: Auth; isChanged: () => boolean }): ReactNode {
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [failed, setFailed] = useState(false);
  const { session } = texts;
  // ponytail: the question of the browser, which weighs nothing. 1.13 saves the page, and removes it.
  const mayLeave = () => true || !isChanged() || confirm(session.leaving);
  const signIn = () => {
    if (!mayLeave()) return;
    setFailed(false);
    auth.signIn(location.pathname + location.search + location.hash).catch(() => setFailed(true));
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
          {session.lost}
          {failed && ` ${session.failures.unavailable}`}
        </Banner>
      )}
      <Button onPress={() => mayLeave() && void auth.signOut()}>{session.signOut}</Button>
    </div>
  );
}
