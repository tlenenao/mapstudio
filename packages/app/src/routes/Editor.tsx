import { newDefinition } from '@mapstudio/core';
import { useState } from 'react';
import { useStore } from 'zustand';
import type { DataSession } from '../data/open.ts';
import { retryFailed, useBlockData } from '../data/useBlockData.ts';
import { Account } from '../editor/Account.tsx';
import { EditorScreen } from '../editor/EditorScreen.tsx';
import { createEditorStore } from '../editor/store.ts';
import { Unavailable, useAnswer } from '../SignedIn.tsx';
import type { Session } from '../session.ts';
import { texts } from '../texts.ts';

// An empty page that is not saved: its content comes from the service with 1.13.
function Page({ session: { auth }, data }: { session: Session; data: DataSession }) {
  const [store] = useState(() =>
    createEditorStore(newDefinition('page-1'), {
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      author: { kind: 'person', name: '' },
      onChange: () => {},
    }),
  );
  const [metadata] = useState(() => ({ author: '', date: new Date().toISOString(), revision: 1 }));
  const definition = useStore(store, ({ history }) => history.definition);
  // As it is: another Map composes the page again.
  const results = useBlockData(data, definition);
  return (
    <EditorScreen
      store={store}
      settings={data.settings}
      results={results}
      onRetry={() => void retryFailed(data)}
      metadata={metadata}
      saved={null}
      account={<Account auth={auth} isChanged={() => store.getState().history.past.length > 0} />}
    />
  );
}

export default function Editor({ session }: { session: Session }) {
  const data = useAnswer(session.openData);
  if (data !== 'waiting') {
    return data.failed ? <Unavailable error={data.error} /> : <Page session={session} data={data.value} />;
  }
  return (
    <main>
      <p role="status">{texts.loading}</p>
    </main>
  );
}
