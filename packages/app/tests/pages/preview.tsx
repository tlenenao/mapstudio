import { type Action, chartKindSchema, newDefinition, pageOf, prepareCharts } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Preview, useProposal } from '../../src/assistant/Preview.tsx';
import { dataBlock } from '../../src/blocks/data-blocks.ts';
import type { DataSession } from '../../src/data/open.ts';
import { type BlockData, useBlockData } from '../../src/data/useBlockData.ts';
import { SignedIn, useAnswer } from '../../src/SignedIn.tsx';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';
// Not its index, which reads the recordings from the disk.
import { REPAIRS } from '../../../data/src/testing/indicators.ts';

// What the assistant proposes on a page with a figure and a chart, without the assistant: `name` of each proposal.
const base = newDefinition('page-1');
base.title.text = 'Bilan des ateliers';
base.parameters.period = { kind: 'year', year: 2024 };
const chart = dataBlock('chart', 'chart', REPAIRS);
if (chart.data.from === 'catalogue')
  chart.data.request.groupBy = { kind: 'dimension', dimension: 'zone', limit: 10 };
pageOf(base).blocks = [dataBlock('kpi', 'kpi', REPAIRS), chart];

// `?page=1`: the same page, second of two.
const PAGE = Number(new URLSearchParams(location.search).get('page'));
if (PAGE) base.pages.unshift({ id: 'page-0', grid: null, blocks: [dataBlock('kpi', 'first', REPAIRS)] });

const metadata = { author: '', date: '2026-01-15T09:00:00.000Z', revision: 1 };
const PERIOD: Action = { do: 'set-period', target: 'page', period: { kind: 'year', year: 2023 } };
const PROPOSALS: Record<string, readonly Action[]> = {
  Forme: [{ do: 'set-chart', block: 'chart', kind: 'lollipop' }],
  Période: [PERIOD],
  'Trois actions': [PERIOD, { do: 'remove', blocks: ['gone'] }, { do: 'add-text', role: 'body' }],
  Page: [
    {
      ...{ do: 'create', subject: 'workshop', entity: null, format: 'square', angle: null },
      period: { kind: 'year', year: 2024 },
    },
  ],
  // Its last chart is only there when its data say something.
  'Page sans un bloc': [
    {
      ...{ do: 'create', subject: 'workshop', entity: null, format: 'square', angle: 'ranking' },
      period: { kind: 'year', year: 2024 },
    },
    { do: 'remove', blocks: ['new-0-3'] },
  ],
};

// Always the same, so that the next action can name them.
const idOf = (key: string) => `new-${key.replace(' ', '-')}`;

type Props = { session: DataSession; results: ReadonlyMap<string, BlockData>; actions: readonly Action[] };
function Proposal({ session, results, actions }: Props) {
  const { settings } = session;
  const [off, setOff] = useState(-1);
  const from = useMemo(() => ({ definition: base, results }), [results]);
  const tools = useMemo(
    () => ({ settings, entities: new Map(), facts: new Map(), page: PAGE, idOf }),
    [settings],
  );
  const proposed = useProposal(
    session,
    from,
    actions,
    useCallback((index) => index === off, [off]),
    tools,
  );
  return (
    <>
      <div style={{ height: '40rem' }}>
        <Preview
          session={session}
          page={PAGE}
          proposed={proposed}
          metadata={metadata}
          entityName={() => undefined}
        />
      </div>
      <Button onPress={() => setOff(actions.length - 1)}>Sans la dernière</Button>
      <ol>
        {proposed.steps.map((step) => (
          <li key={step.index}>{'refused' in step ? step.refused : step.label}</li>
        ))}
      </ol>
      <p data-testid="changes">
        {proposed.changes
          .map(({ block, value }) => `${block} ${value ? `${value.before} → ${value.after}` : 'protégé'}`)
          .join(' | ')}
      </p>
    </>
  );
}
function Page({ session }: { session: DataSession }) {
  const results = useBlockData(session, base);
  const [shown, setShown] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  useEffect(() => void prepareCharts(chartKindSchema.options).then(() => setIsReady(true)), []);
  return (
    <main>
      <h1>Aperçu</h1>
      <p data-testid="before">{[...results].map(([id, { status }]) => `${id} ${status}`).join(' | ')}</p>
      {Object.keys(PROPOSALS).map((name) => (
        <Button key={name} isDisabled={!isReady} onPress={() => setShown(name)}>
          {name}
        </Button>
      ))}
      <Button onPress={() => setShown(null)}>Annuler</Button>
      {shown && <Proposal key={shown} session={session} results={results} actions={PROPOSALS[shown] ?? []} />}
    </main>
  );
}
function Opening({ open }: { open: () => Promise<DataSession> }) {
  const opened = useAnswer(open);
  if (opened === 'waiting') return <main>…</main>;
  if (opened.failed) return <main>{String(opened.error)}</main>;
  return <Page session={opened.value} />;
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<SignedIn>{(session) => <Opening open={session.openData} />}</SignedIn>);
