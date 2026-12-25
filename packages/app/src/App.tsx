import { lazy, Suspense } from 'react';
import { Link, Route, Switch } from 'wouter';
import { SignedIn } from './SignedIn.tsx';
import { SignOut } from './SignOut.tsx';
import { CALLBACK } from './session.ts';
import { texts } from './texts.ts';

const Library = lazy(() => import('./routes/Library.tsx'));
const Editor = lazy(() => import('./routes/Editor.tsx'));
const Create = lazy(() => import('./create/Create.tsx'));
const Admin = lazy(() => import('./admin/Admin.tsx'));
const Render = lazy(() => import('./routes/Render.tsx'));
const Callback = lazy(() => import('./routes/Callback.tsx'));
const About = lazy(() => import('./about/About.tsx'));

export function App() {
  return (
    <Suspense fallback={<p role="status">{texts.loading}</p>}>
      <Switch>
        <Route path="/render" component={Render} />
        <Route path={CALLBACK} component={Callback} />
        <Route path="/a-propos" component={About} />
        <Route>
          <SignedIn>
            {(session) => (
              <Switch>
                <Route path="/">
                  <header>
                    <Link href="/a-propos">{texts.about}</Link> <SignOut auth={session.auth} />
                  </header>
                  <Library session={session} />
                </Route>
                <Route path="/new">
                  <Create session={session} />
                </Route>
                <Route path="/e/:id">
                  <Editor session={session} />
                </Route>
                <Route path="/admin">
                  <Admin session={session} />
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
