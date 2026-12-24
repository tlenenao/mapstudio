import { SignIn, Unavailable, useAnswer, Waiting } from '../SignedIn.tsx';
import { startAuth } from '../session.ts';
import { texts } from '../texts.ts';

/** `startAuth` replaces the address, which leads to the page that asked for the sign-in. */
export default function Callback() {
  const started = useAnswer(startAuth);
  if (started === 'waiting') return <Waiting />;
  if (started.failed) return <Unavailable error={started.error} />;
  const { auth, failure } = started.value;
  if (!failure) return <Waiting />;
  return (
    <SignIn auth={auth} returnTo={failure.returnTo ?? '/'}>
      <p role="alert">{texts.session.failures[failure.code]}</p>
    </SignIn>
  );
}
