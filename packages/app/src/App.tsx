import { lazy, Suspense } from 'react';
import { Route, Switch } from 'wouter';
import { texts } from './texts.ts';

const Library = lazy(() => import('./routes/Library.tsx'));
const Editor = lazy(() => import('./routes/Editor.tsx'));
const Render = lazy(() => import('./routes/Render.tsx'));
const Callback = lazy(() => import('./routes/Callback.tsx'));

export function App() {
  return (
    <Suspense fallback={<p role="status">{texts.loading}</p>}>
      <Switch>
        <Route path="/" component={Library} />
        <Route path="/e/:id" component={Editor} />
        <Route path="/render" component={Render} />
        <Route path="/auth/callback" component={Callback} />
      </Switch>
    </Suspense>
  );
}
