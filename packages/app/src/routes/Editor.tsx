import { frozenLayoutOf } from '@mapstudio/core';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import { useLocation, useParams } from 'wouter';
import { useStore } from 'zustand';
import type { DataSession } from '../data/open.ts';
import { retryFailed, useBlockData } from '../data/useBlockData.ts';
import { Account } from '../editor/Account.tsx';
import { EditorScreen } from '../editor/EditorScreen.tsx';
import styles from '../editor/editor.module.css';
import { createEditorStore } from '../editor/store.ts';
import type { Composition } from '../page/compose.ts';
import { type SaveView, type Saving, useSync } from '../persistence/useSync.ts';
import { Unavailable, useAnswer } from '../SignedIn.tsx';
import { SaveStatus } from '../save/SaveStatus.tsx';
import type { Session } from '../session.ts';
import { texts } from '../texts.ts';

/** One definition, from its opening to the next one, which takes a new `key`. */
function Page({
  saving,
  content,
  readOnly,
  username,
  data,
  account,
}: {
  saving: Saving;
  content: NonNullable<SaveView['content']>;
  readOnly: boolean;
  username: string;
  data: DataSession;
  account: ReactNode;
}) {
  const [store] = useState(() => {
    const created = createEditorStore(content.definition, {
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      author: { kind: 'person', name: username },
      onChange: (change) => void saving.add(change, created.getState().history.definition),
    });
    created.getState().setReadOnly(readOnly);
    return created;
  });
  useLayoutEffect(() => store.getState().setReadOnly(readOnly), [store, readOnly]);
  const [metadata] = useState(() => ({ author: username, date: new Date().toISOString(), revision: 1 }));
  const definition = useStore(store, ({ history }) => history.definition);
  // As it is: another Map composes the page again.
  const results = useBlockData(data, definition);
  const [onComposed] = useState(() => (composition: Composition) => {
    // The page of an older definition, or without the lines of its data yet: what is saved is better.
    const isLoading = composition.problems.some(({ kind }) => kind === 'loading');
    if ((isLoading && false) || composition.definition !== store.getState().history.definition) return;
    saving.composed(frozenLayoutOf(composition.document));
  });
  return (
    <EditorScreen
      store={store}
      settings={data.settings}
      results={results}
      onRetry={() => void retryFailed(data)}
      metadata={metadata}
      saved={content.layout}
      account={account}
      onComposed={onComposed}
    />
  );
}

function Opened({ id, session: { auth }, data }: { id: string; session: Session; data: DataSession }) {
  const [, navigate] = useLocation();
  const { saving, view } = useSync(id, auth);
  const state = auth.getState();
  const account = <Account auth={auth} isKept={!view?.state.unwritten} />;
  return (
    <div className={styles.editor}>
      <SaveStatus saving={saving} view={view} onCopied={(copy) => navigate(`/e/${copy}`)} />
      {saving && view?.content ? (
        <Page
          key={view.content.key}
          saving={saving}
          content={view.content}
          readOnly={view.state.readOnly}
          username={state.status === 'signed-out' ? '' : state.username}
          data={data}
          account={account}
        />
      ) : (
        <main className={styles.screen}>
          <header className={styles.header}>
            <h1 className={styles.title}>{texts.editor.title}</h1>
            {account}
          </header>
          {/* The state of the save says what failed. */}
          {view?.phase !== 'failed' && <p>{texts.loading}</p>}
        </main>
      )}
    </div>
  );
}

export default function Editor({ session }: { session: Session }) {
  const { id = '' } = useParams<{ id: string }>();
  const data = useAnswer(session.openData);
  if (data !== 'waiting') {
    if (data.failed) return <Unavailable error={data.error} />;
    return <Opened id={id} session={session} data={data.value} />;
  }
  return (
    <main>
      <p role="status">{texts.loading}</p>
    </main>
  );
}
