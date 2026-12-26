import {
  type Block,
  type ComputedBlock,
  DEFAULT_THEME,
  type ExportRequest,
  neutralOptions,
  neutralRequest,
  newDefinition,
} from '@mapstudio/core';
import { Button, TextField } from '@mapstudio/ui';
import { lazy, StrictMode, Suspense, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { BlockProblem, Composition } from '../../src/page/compose.ts';
import { createApiClient } from '../../src/persistence/api.ts';
import type { SaveView } from '../../src/persistence/useSync.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';

const ExportDialog = lazy(() => import('../../src/export/ExportDialog.tsx'));

// The dialog as the editor will show it, on a page whose problems are given by the test.
const chart = (id: string, title: string): Block => ({
  ...{ id, type: 'chart', kind: 'bar', mode: 'locked', alt: null, group: null, title },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
  options: neutralOptions(),
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
});
// The same object until the page is edited, as in the store of the editor.
let definition: Composition['definition'] = {
  ...newDefinition('page-1'),
  pages: [
    { id: 'page-1', grid: null, blocks: [chart('repairs', 'Réparations'), chart('visits', 'Visites')] },
  ],
};
const compositionOf = (title: string, problems: readonly BlockProblem[]): Composition => ({
  definition,
  document: {
    ...{ version: 2, title, language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [] },
    pages: definition.pages.map((_, i) => ({
      ...{ title: `Page ${i + 1}`, format: 'a4-portrait' },
      blocks: i === 0 ? state.blocks : [],
    })),
    metadata: { author: 'demo', date: '2026-01-15T09:00:00.000Z', revision: 1, sources: [], dataDate: null },
  },
  pages: [],
  layouts: [],
  layout: {} as Composition['layout'],
  problems,
  facts: [],
  written: new Map(),
  isWaiting: false,
  ...{ extents: new Map(), wheres: new Map() },
});

const auth = {
  freshToken: async () => ({ token: 'access', username: 'demo', expiresAt: 0 }),
  refresh: async () => {
    throw Object.assign(new Error(), { code: 'session-lost' });
  },
};
const api = createApiClient({ auth, fetch, tab: '00000000-0000-4000-8000-0000000000aa' });

const state = {
  title: 'Bilan : ateliers / 2025',
  problems: [] as BlockProblem[],
  blocks: [] as ComputedBlock[],
  // That shown, from 0.
  page: 0,
  // Those of the page once it is settled, when it differs from the page shown.
  settled: null as BlockProblem[] | null,
  fails: false,
  // In milliseconds, before the page is settled.
  delay: 0,
  revision: 7,
  isSaved: true,
};
const viewOf = (): SaveView => ({
  ...{ phase: 'open', failure: null, content: null },
  state: {
    ...{ status: state.isSaved ? 'saved' : 'saving', failure: null, savedAt: null, revision: state.revision },
    ...{ pending: state.isSaved ? 0 : 1, unwritten: 0, readOnly: false, warnings: [] },
  },
});
let view = viewOf();
const listeners = new Set<() => void>();
const saving = {
  getView: () => view,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  flush: async () => {},
  exportFile: (request: ExportRequest, signal: AbortSignal) =>
    api.exportFile('00000000-0000-4000-8000-000000000001', request, signal),
};
const selected: string[] = [];
let redraw = () => {};
let close = () => {};
const kit = {
  selected,
  set(changes: Partial<typeof state>) {
    Object.assign(state, changes);
    view = viewOf();
    flushSync(() => {
      redraw();
      for (const listener of listeners) listener();
    });
  },
  /** Two pages, the visits on the second one. */
  split() {
    const [page] = definition.pages;
    const pages = (page?.blocks ?? []).map((block, i) => ({ id: `page-${i + 1}`, blocks: [block] }));
    definition = { ...definition, pages: pages as typeof definition.pages };
    flushSync(redraw);
  },
  edit() {
    definition = { ...definition };
    flushSync(redraw);
  },
  close: () => flushSync(close),
};
export type Kit = typeof kit;
Object.assign(window, { kit });

function Demo() {
  const [, setCount] = useState(0);
  redraw = () => setCount((count) => count + 1);
  const [isOpen, setIsOpen] = useState(false);
  close = () => setIsOpen(false);
  const [title, setTitle] = useState('');
  return (
    <main style={{ position: 'relative', minHeight: '100vh' }}>
      <h1>Export</h1>
      <Button onPress={() => setIsOpen(true)}>Exporter…</Button>
      <TextField label="Titre" value={title} onChange={setTitle} />
      {isOpen && (
        <Suspense>
          <ExportDialog
            composition={compositionOf(state.title, state.problems)}
            settled={async () => {
              if (state.delay) await new Promise((done) => setTimeout(done, state.delay));
              if (state.fails) throw new Error('no font');
              return compositionOf(state.title, state.settled ?? state.problems);
            }}
            page={state.page}
            saving={saving}
            renew={undefined}
            onSelect={(block) => selected.push(block)}
            onClose={() => setIsOpen(false)}
          />
        </Suspense>
      )}
    </main>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
