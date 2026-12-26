import type { Auth } from '@mapstudio/auth';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { HelpButton } from '../onboarding/HelpButton.tsx';
import { signInAgain } from '../persistence/leave.ts';
import { SignOut } from '../SignOut.tsx';
import { texts } from '../texts.ts';
import styles from './editor.module.css';

/** The session, from the page of the author. `isKept`: every change is written somewhere. */
export function Account({ auth, isKept }: { auth: Auth; isKept: boolean }): ReactNode {
  const { status } = useSyncExternalStore(auth.subscribe, auth.getState);
  const [failed, setFailed] = useState(false);
  const { session } = texts;
  const signIn = () => {
    setFailed(false);
    signInAgain(auth, location.pathname + location.search).catch(() => setFailed(true));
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
          {session.lost} {isKept ? session.kept : session.notKept}
          {failed && ` ${session.failures.unavailable}`}
        </Banner>
      )}
      <HelpButton auth={auth} />
      <SignOut auth={auth} />
    </div>
  );
}
