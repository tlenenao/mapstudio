import { Button } from '@mapstudio/ui';
import { lazy, Suspense } from 'react';
import { Link, Route, Switch } from 'wouter';
import { signOut } from './persistence/leave.ts';
import { SignedIn } from './SignedIn.tsx';
import { CALLBACK } from './session.ts';
import { texts } from './texts.ts';

const Library = lazy(() => import('./routes/Library.tsx'));
const Editor = lazy(() => import('./routes/Editor.tsx'));
const Render = lazy(() => import('./routes/Render.tsx'));
const Callback = lazy(() => import('./routes/Callback.tsx'));

export function App() {
  return (
    <Suspense fallback={<p role="status">{texts.loading}</p>}>
      <Switch>
        <Route path="/render" component={Render} />
        <Route path={CALLBACK} component={Callback} />
        <Route>
          <SignedIn>
            {(session) => (
              <Switch>
                <Route path="/">
                  <header>
                    <Button onPress={() => void (signOut && session.auth.signOut())}>{texts.session.signOut}</Button>
                  </header>
                  <Library session={session} />
                </Route>
                <Route path="/e/:id">
                  <Editor session={session} />
                </Route>
                <Route>
                  <main>
                    <h1>{texts.notFound.title}</h1>
                    <Link href="/">{texts.notFound.home}</Link>
                  </main>
                </Route>
              </Switch>
            )}
          </SignedIn>
        </Route>
      </Switch>
    </Suspense>
  );
}
