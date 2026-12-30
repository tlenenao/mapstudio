import {
  type Block,
  type BlockOf,
  type Change,
  DEFAULT_THEME,
  type FrozenLayout,
  frozenLayoutOf,
  neutralOptions,
  neutralRequest,
  newDefinition,
  type SlotId,
} from '@mapstudio/core';
import { Button, Dialog, TextField } from '@mapstudio/ui';
import { createRef, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { DataSession } from '../../src/data/open.ts';
import { EditorScreen } from '../../src/editor/EditorScreen.tsx';
import { createEditorStore } from '../../src/editor/store.ts';
import { type BlockData, type Composer, type Composition, compose } from '../../src/page/compose.ts';
import { createMeasurer, type Measurer } from '../../src/text/freeze.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';
// Not its index, which reads the recordings from the disk.
import { REPAIRS } from '../../../data/src/testing/indicators.ts';

const base = (id: string) => ({ id, mode: 'locked', alt: null, group: null }) as const;
const grid = (slot: SlotId, order: number) => ({ mode: 'grid', slot, order, span: null }) as const;
const text = (id: string, slot: SlotId, order: number, words: string): Block => ({
  ...base(id),
  type: 'text',
  role: 'body',
  text: [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
  placement: grid(slot, order),
});
const data = {
  from: 'catalogue',
  request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
} satisfies BlockOf<'kpi'>['data'];
const kpi = (id: string, order: number, label: string): Block => ({
  ...base(id),
  alt: `${label} : 240`,
  type: 'kpi',
  kind: 'figure',
  target: null,
  data,
  label,
  placement: grid('hero', order),
});
const free = (id: string, x: number, y: number, alt: string | null): Block => ({
  ...base(id),
  alt,
  type: 'shape',
  shape: 'rectangle',
  paint: { kind: 'solid', color: '#b4470f' },
  placement: {
    mode: 'free',
    slot: null,
    density: null,
    rect: { x, y, width: 30, height: 12 },
    rotation: 0,
    z: 0,
  },
});
const LONG =
  'Les ateliers ont rendu les objets réparés dans la semaine, sauf ceux qui attendaient une pièce. ';

const query = new URLSearchParams(location.search);
const blocks: Block[] = [
  text('title', 'banner', 0, 'Bilan des ateliers'),
  kpi('visits', 0, 'Visites'),
  kpi('parts', 1, 'Pièces posées'),
  kpi('delay', 2, 'Délai moyen'),
  text('intro', 'main', 0, LONG.repeat(3)),
  {
    ...base('repairs'),
    alt: 'Réparations par zone',
    type: 'chart',
    kind: 'bar',
    data,
    options: neutralOptions(),
    title: 'Réparations',
    placement: grid('main', 1),
  },
  text('comment', 'main', 2, `Commentaire. ${LONG}`),
  text('note', 'side', 0, `À noter. ${LONG}`),
  text('method', 'side', 1, `Méthode. ${LONG}`),
  text('sources', 'footer', 0, 'Source : atelier'),
  free('badge', 160, 8, null),
  free('band', 20, 8, 'Bande'),
];
// `?blocks=30`: a heavier page, for the frames.
for (let i = blocks.length; i < Number(query.get('blocks')); i++)
  blocks.push(text(`more-${i}`, i % 3 === 0 ? 'side' : 'main', i, `Ajout ${i}. ${LONG}`));

const changes: Change[] = [];
const store = createEditorStore(
  {
    ...newDefinition('page-1'),
    // The cells of the first grid are written in the tests.
    template: { ref: 'grid@1', density: 'auto' },
    pages: [{ id: 'page-1', grid: null, blocks: query.has('empty') ? [] : blocks }],
  },
  {
    now: () => new Date().toISOString(),
    newId: () => crypto.randomUUID(),
    author: { kind: 'person', name: '' },
    onChange: (change) => changes.push(change),
  },
);
// What a test can do to the measure of the texts: `delay` in milliseconds, for each of them.
const measure = { delay: 0, fails: false };
let real: Measurer;
const measurer: typeof createMeasurer = async (...from) => {
  real = await createMeasurer(...from);
  return {
    ...real,
    async freeze(input) {
      if (measure.delay) await new Promise((done) => setTimeout(done, measure.delay));
      if (measure.fails) throw new Error('no font');
      return real.freeze(input);
    },
  };
};
const results = new Map<string, BlockData>();
const settings = {
  ...{ indicators: [REPAIRS], timeZone: 'Europe/Berlin', zonings: [] },
  ...{ subjects: [], licences: [], defaultLicence: null },
};
// `?layers`: a layer without a threshold, whose fields can be read. Nothing else of a session is used.
const session = {
  settings: { ...settings, thresholds: [], assistant: false, projection: null },
  data: {
    describe: async () => ({
      fields: new Map([
        ['price', 'esriFieldTypeDouble'],
        ['parts', 'esriFieldTypeInteger'],
        ['wait_min', 'esriFieldTypeDouble'],
        ['outcome', 'esriFieldTypeString'],
      ]),
    }),
  },
} as unknown as DataSession;
const entities = async () => [];
// Every indicator of the page is offered.
const versions = new Map<string, never>();
const composer = createRef<Composer>();
const metadata = { author: '', date: new Date().toISOString(), revision: 1 };
// The page as it is now, composed after `previous`.
const composeNow = (previous: Composition | null) => {
  const { definition } = store.getState().history;
  const { timeZone } = settings;
  return compose({ definition, theme: DEFAULT_THEME, results, metadata, timeZone }, real, previous);
};
Object.assign(window, {
  editor: { store, changes, measure, composeNow, frozenLayoutOf, composer, results, versions },
});
// Set by a test before the page opens.
const { saved = null } = window as { saved?: FrozenLayout };

function Demo() {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <>
      <EditorScreen
        store={store}
        settings={settings}
        {...(query.has('layers') && { session })}
        entities={entities}
        versions={versions}
        results={results}
        onRetry={() => {}}
        metadata={metadata}
        saved={saved}
        composerRef={composer}
        measurer={measurer}
      />
      <aside>
        <TextField label="Nom" value={name} onChange={setName} />
        <Button onPress={() => setIsOpen(true)}>Ouvrir</Button>
        <Dialog
          title="Renommer"
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          actions={<Button onPress={() => setIsOpen(false)}>Fermer</Button>}
        >
          La page reste derrière.
        </Dialog>
      </aside>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('No #root element');
createRoot(root).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
