import { type Definition, neutralRequest, newDefinition, pageOf } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { useEffect, useReducer, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DataSession } from '../../src/data/open.ts';
import { type BlockData, retryFailed, useBlockData } from '../../src/data/useBlockData.ts';
import { SignedIn, useAnswer } from '../../src/SignedIn.tsx';
import type { Session } from '../../src/session.ts';
import '../../../ui/src/tokens.css';

// A session and the data of a page, without the editor.
const kpi = (id: string): Definition['pages'][number]['blocks'][number] => ({
  id,
  type: 'kpi',
  mode: 'auto',
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
  alt: null,
  group: null,
  label: null,
  ...{ kind: 'figure', target: null },
  data: {
    from: 'catalogue',
    request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
  },
});
function withBlock(definition: Definition, id: string): Definition {
  const page = pageOf(definition);
  return { ...definition, pages: [{ ...page, blocks: [...page.blocks, kpi(id)] }] };
}
const first = withBlock(newDefinition('page-1'), 'a');
const during = (definition: Definition, year: number): Definition => ({
  ...definition,
  parameters: { ...definition.parameters, period: { kind: 'year', year } },
});
function write(data: BlockData): string {
  if (data.status === 'ready') return `${data.loaded.result.total}`;
  if (data.status === 'error') return data.message;
  return data.previous ? `(${data.previous.result.total})` : '…';
}

let maps = 0;
function Data({ session, opened }: { session: Session; opened: DataSession }) {
  const [definition, setDefinition] = useState(() => during(first, 2024));
  const [renders, render] = useReducer((count: number) => count + 1, 0);
  const [renewed, setRenewed] = useState('');
  const [seen, setSeen] = useState(0);
  const results = useBlockData(opened, definition);
  useEffect(() => {
    if (results) setSeen(++maps);
  }, [results]);
  const renew = () =>
    session.auth.refresh().then(
      () => setRenewed('renouvelée'),
      () => setRenewed('perdue'),
    );
  return (
    <main>
      <h1>Session</h1>
      <p data-testid="values">{[...results].map(([id, data]) => `${id} ${write(data)}`).join(' | ')}</p>
      <p data-testid="maps">{seen}</p>
      <p data-testid="renders">{renders}</p>
      <p data-testid="session">{renewed}</p>
      {[2022, 2023, 2024].map((year) => (
        <Button key={year} onPress={() => setDefinition((definition) => during(definition, year))}>
          {year}
        </Button>
      ))}
      <Button onPress={() => setDefinition((definition) => withBlock(definition, 'b'))}>Ajouter</Button>
      <Button onPress={render}>Dessiner</Button>
      <Button onPress={() => void retryFailed(opened)}>Réessayer</Button>
      <Button onPress={() => void renew()}>Renouveler</Button>
      <Button onPress={() => void session.auth.signOut()}>Se déconnecter</Button>
    </main>
  );
}

function Opening({ session }: { session: Session }) {
  const opened = useAnswer(session.openData);
  if (opened === 'waiting') return <main>…</main>;
  if (opened.failed) return <main>{String(opened.error)}</main>;
  return <Data session={session} opened={opened.value} />;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<SignedIn>{(session) => <Opening session={session} />}</SignedIn>);
