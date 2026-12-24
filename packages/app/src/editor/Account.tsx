import type { Auth } from '@mapstudio/auth';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { texts } from '../texts.ts';
import styles from './editor.module.css';

/** The session, from the page of the author. Leaving it loses what is not saved: until 1.13, everything. */
export function Account({ auth, isChanged }: { auth: Auth; isChanged: () => boolean }): ReactNode {
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [leaving, setLeaving] = useState<'signIn' | 'signOut' | null>(null);
  const [failed, setFailed] = useState(false);
  const { session } = texts;
  const leave = (by: 'signIn' | 'signOut') => {
    setLeaving(null);
    if (by === 'signOut') void auth.signOut();
    else
      auth
        .signIn(location.pathname + location.search + location.hash)
        .catch(() => setFailed(true));
  };
  const ask = (by: 'signIn' | 'signOut') => (isChanged() ? setLeaving(by) : leave(by));
  return (
    <div className={styles.account}>
      {status === 'lost' && (
        <Banner
          tone="error"
          action={
            <Button variant="primary" onPress={() => ask('signIn')}>
              {session.signInAgain}
            </Button>
          }
        >
          {session.lost}
          {failed && ` ${session.failures.unavailable}`}
        </Banner>
      )}
      <Button onPress={() => ask('signOut')}>{session.signOut}</Button>
      <Dialog
        title={session.leaving.title}
        isOpen={leaving !== null}
        onClose={() => setLeaving(null)}
        actions={
          <>
            <Button onPress={() => setLeaving(null)}>{session.leaving.stay}</Button>
            <Button variant="danger" onPress={() => leaving && leave(leaving)}>
              {session.leaving[leaving ?? 'signOut']}
            </Button>
          </>
        }
      >
        {session.leaving.warning}
      </Dialog>
    </div>
  );
}
