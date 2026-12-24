// Definitions as the first version of the application wrote them. Never to be updated: they stay in databases and
// in drafts. Plain objects, since the types are those of the current version.
type Block = { id: string; type: string; placement: object } & Record<string, unknown>;
export type Version1 = {
  schemaVersion: 1;
  title: { mode: string; text: string };
  pages: [{ id: string; blocks: Block[] }];
} & Record<string, unknown>;

const grid = (slot: string, order: number) => ({ mode: 'grid', slot, order, span: null });
const free = (x: number, y: number, width: number, height: number, rotation = 0, z = 0) => ({
  ...{ mode: 'free', rect: { x, y, width, height } },
  ...{ rotation, z },
});
const paragraph = (text: string, kind = 'body') => ({ kind, align: 'left', runs: [{ text }] });
const REQUEST = { indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' };
const auto = (id: string) => ({ id, mode: 'auto', alt: null });
const locked = (id: string, alt: string | null = null) => ({ id, mode: 'locked', alt });

export const version1 = (...blocks: Block[]): Version1 => ({
  schemaVersion: 1,
  title: { mode: 'auto', text: 'Sans titre' },
  parameters: {
    ...{ theme: 'default@1', subject: null, entity: null },
    ...{ period: { kind: 'last-complete', unit: 'year' }, format: 'a4-portrait' },
  },
  template: { ref: 'grid@1', density: 'auto' },
  pages: [{ id: 'page-1', blocks }],
  refresh: { every: null },
  export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
});

const KINDS = ['bar', 'grouped-bar', 'stacked-bar-100', 'line', 'area', 'donut', 'histogram'];

export const VERSION_1: Record<'empty' | 'every-type' | 'editor' | 'charts' | 'settings', Version1> = {
  empty: version1(),
  'every-type': version1(
    {
      ...{ ...auto('text-1'), type: 'text', role: 'body', placement: grid('main', 0) },
      text: [
        {
          ...{ kind: 'bullet', align: 'justify' },
          runs: [{ text: 'CO' }, { text: '2', position: 'sub', bold: true, italic: false }],
        },
      ],
    },
    {
      ...{ ...auto('kpi-1'), type: 'kpi', label: 'Réparations', placement: grid('main', 1) },
      data: {
        ...{ indicator: 'repairs@1', groupBy: { kind: 'time', unit: 'month' }, compare: 'previous-year' },
        ...{ period: { kind: 'last-months', count: 12 }, entity: { level: 'zone', code: 'Z01' } },
      },
    },
    {
      ...{ ...auto('chart-1'), type: 'chart', kind: 'line', title: null, placement: grid('main', 2) },
      data: { ...REQUEST, groupBy: { kind: 'time', unit: 'month' }, entity: null },
    },
    {
      ...{ ...auto('map-1'), type: 'map', webmap: '0123456789abcdef0123456789abcdef', style: 'plain@1' },
      ...{ extent: { x: 1.5, y: -2, wkid: 3857, scale: 25_000 }, placement: grid('main', 3) },
    },
    {
      ...{ ...locked('table-1'), type: 'table', title: 'Prix', placement: grid('main', 4) },
      columns: [
        { name: 'Lot', kind: 'text' },
        { name: 'Prix', kind: 'number' },
      ],
      rows: [
        ['Amber', 29.5],
        [null, null],
      ],
      ...{ source: 'Saisie manuelle', date: '2026-01-15' },
    },
    { ...auto('pictogram-1'), type: 'pictogram', icon: 'wrench@2', placement: free(0, 0, 10, 10, -90, 1) },
    { ...auto('image-1'), type: 'image', asset: 'photo-1', placement: grid('side', 0) },
    { ...auto('shape-1'), type: 'shape', shape: 'rectangle', fill: '#1f5a96', placement: grid('side', 1) },
    { ...auto('shape-2'), type: 'shape', shape: 'line', fill: null, placement: grid('side', 2) },
  ),
  // The page of the browser tests of the editor.
  editor: version1(
    {
      ...{ ...locked('title'), type: 'text', role: 'title', placement: grid('banner', 0) },
      text: [paragraph('Bilan des ateliers')],
    },
    {
      ...{ ...locked('subtitle'), type: 'text', role: 'subtitle', placement: grid('banner', 1) },
      text: [paragraph('Une année de réparations', 'heading')],
    },
    {
      ...{ ...locked('visits', 'Visites : 240'), type: 'kpi', label: 'Visites', data: REQUEST },
      placement: grid('hero', 0),
    },
    {
      ...{ ...locked('repairs'), type: 'chart', kind: 'bar', title: 'Réparations' },
      ...{ data: REQUEST, placement: grid('main', 1) },
    },
    {
      ...{ ...auto('sources'), type: 'text', role: 'sources', text: [], placement: grid('footer', 0) },
    },
    {
      ...locked('badge'),
      type: 'shape',
      shape: 'rectangle',
      fill: '#b4470f',
      placement: free(160, 8, 30, 12),
    },
  ),
  charts: version1(
    ...KINDS.map((kind, order) => ({
      ...{ ...auto(kind), type: 'chart', kind, title: null, placement: grid('main', order) },
      data: { ...REQUEST, groupBy: { kind: 'dimension', dimension: 'zone', limit: 8 } },
    })),
  ),
  settings: {
    ...version1({
      ...{ ...locked('table-1'), type: 'table', title: null, placement: grid('main', 0) },
      ...{ columns: [{ name: 'Zone', kind: 'text' }], rows: [], source: 'Atelier', date: '2026-01-31' },
    }),
    title: { mode: 'locked', text: 'Bilan de l’année' },
    parameters: {
      ...{ theme: 'plain@3', subject: 'workshop', entity: { level: 'zone', code: 'Z01' } },
      ...{ period: { kind: 'between', from: '2025-01-01', to: '2025-06-30' }, format: 'a3-landscape' },
    },
    template: { ref: 'grid@1', density: 'dense' },
    refresh: { every: 'quarter' },
    export: { formats: ['svg', 'png'], profile: 'printer', bleed: 5 },
  },
};

/** Two tables, one of them with an empty title, and an icon whose version has two digits. */
export const TWO_TABLES = version1(
  ...['prices', 'delays'].map((id, order) => ({
    ...{ ...locked(id), type: 'table', title: order === 0 ? '' : 'Délais', placement: grid('main', order) },
    columns: [{ name: id, kind: 'text' }],
    ...{ rows: [[id]], source: 'Atelier', date: '2026-01-31' },
  })),
  { ...auto('icon'), type: 'pictogram', icon: 'wrench@12', placement: grid('side', 0) },
);
