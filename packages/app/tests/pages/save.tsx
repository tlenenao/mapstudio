import type { FrozenLayout } from '@mapstudio/core';
import { Button, TextField } from '@mapstudio/ui';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useStore } from 'zustand';
import { createEditorStore } from '../../src/editor/store.ts';
import { signInAgain, signOut } from '../../src/persistence/leave.ts';
import { type SaveView, type Saving, useSync } from '../../src/persistence/useSync.ts';
import { SignedIn } from '../../src/SignedIn.tsx';
import { SaveStatus } from '../../src/save/SaveStatus.tsx';
import type { Session } from '../../src/session.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

// The save, its state and its dialogs, around an editor that only writes the title: `?id=` the infographic.
const linesOf = (layout: FrozenLayout | null) =>
  (layout?.paragraphs ?? [])
    .flatMap(({ lines }) => lines.map(({ runs }) => runs.map(({ text }) => text).join('')))
    .join(' | ');

function Title({
  saving,
  content,
  readOnly,
}: {
  saving: Saving;
  content: NonNullable<SaveView['content']>;
  readOnly: boolean;
}) {
  const [store] = useState(() => {
    const created = createEditorStore(content.definition, {
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      author: { kind: 'person', name: 'demo' },
      onChange: (change) => void saving.add(change, created.getState().history.definition),
    });
    return created;
  });
  useEffect(() => store.getState().setReadOnly(readOnly), [store, readOnly]);
  const { text } = useStore(store, ({ history }) => history.definition.title);
  const change = (next: string) =>
    store.getState().change('modifier le titre', (draft) => {
      draft.title.text = next || ' ';
    });
  return (
    <>
      <TextField label="Titre" value={text} onChange={change} />
      <p data-testid="editable">{readOnly ? 'lecture seule' : 'modifiable'}</p>
      <p data-testid="lines">{linesOf(content.layout)}</p>
    </>
  );
}

function Page({ session: { auth } }: { session: Session }) {
  const [id, setId] = useState(() => new URLSearchParams(location.search).get('id') ?? '');
  const [hasLeft, setHasLeft] = useState(false);
  useEffect(() => {
    const leave = () => setHasLeft(true);
    addEventListener('popstate', leave);
    return () => removeEventListener('popstate', leave);
  }, []);
  return hasLeft ? <h1>Ailleurs</h1> : <Holder id={id} setId={setId} auth={auth} />;
}
function Holder({ id, setId, auth }: { id: string; setId: (id: string) => void; auth: Session['auth'] }) {
  const { saving, view } = useSync(id, auth);
  const open = (copy: string) => {
    history.pushState(null, '', `?id=${copy}`);
    setId(copy);
  };
  return (
    <main>
      <h1>Sauvegarde</h1>
      <SaveStatus saving={saving} view={view} onCopied={open} />
      {saving && view?.content && (
        <Title key={view.content.key} saving={saving} content={view.content} readOnly={view.state.readOnly} />
      )}
      <Button onPress={() => void signOut(auth)}>Se déconnecter</Button>
      <Button onPress={() => void signInAgain(auth, location.pathname + location.search)}>
        Se reconnecter
      </Button>
    </main>
  );
}

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <SignedIn>{(session) => <Page session={session} />}</SignedIn>
    </StrictMode>,
  );
