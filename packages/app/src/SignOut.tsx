import type { Auth } from '@mapstudio/auth';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { signOut } from './persistence/leave.ts';
import { texts } from './texts.ts';

export function SignOut({ auth }: { auth: Auth }): ReactNode {
  const [isLeaving, setIsLeaving] = useState(false);
  const leave = () => {
    setIsLeaving(true);
    void signOut(auth).finally(() => setIsLeaving(false));
  };
  return (
    <>
      {/* The last send may take a while. */}
      <span role="status">{isLeaving ? texts.session.leaving : ''}</span>
      <Button onPress={() => !isLeaving && leave()}>{texts.session.signOut}</Button>
    </>
  );
}
