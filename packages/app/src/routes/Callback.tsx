import { SignIn, Unavailable, useAnswer } from '../SignedIn.tsx';
import { startAuth } from '../session.ts';
import { texts } from '../texts.ts';

/** `startAuth` replaces the address, which leads to the page that asked for the sign-in. */
export default function Callback() {
  const started = useAnswer(startAuth);
  if (started === 'failed') return <Unavailable />;
  if (started !== 'waiting' && started.value.failure)
    return (
      <SignIn auth={started.value.auth} returnTo="/">
        <p role="alert">{texts.session.failures[started.value.failure]}</p>
      </SignIn>
    );
  return (
    <main>
      <h1>{texts.callback.title}</h1>
      <p role="status">{texts.loading}</p>
    </main>
  );
}
