import { newDefinition } from '@mapstudio/core';
import { useState } from 'react';
import { EditorScreen } from '../editor/EditorScreen.tsx';
import { createEditorStore } from '../editor/store.ts';

const NO_RESULTS = new Map();

// An empty page that is not saved: its data come with 1.12, its content from the service with 1.13.
export default function Editor() {
  const [store] = useState(() =>
    createEditorStore(newDefinition('page-1'), {
      now: () => new Date().toISOString(),
      newId: () => crypto.randomUUID(),
      author: { kind: 'person', name: '' },
      onChange: () => {},
    }),
  );
  const [metadata] = useState(() => ({ author: '', date: new Date().toISOString(), revision: 1 }));
  return <EditorScreen store={store} results={NO_RESULTS} metadata={metadata} saved={null} />;
}
