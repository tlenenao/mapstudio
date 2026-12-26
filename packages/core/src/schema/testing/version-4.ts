// As the application of version 4 stored it: nothing here comes from the current schema.
const placement = { mode: 'grid', slot: 'main', order: 0, span: null };
const base = (id: string) => ({ id, mode: 'locked', placement, alt: null });
const request = {
  ...{ indicator: 'repairs@1', groupBy: { kind: 'dimension', dimension: 'zone', limit: 8 } },
  ...{ compare: 'previous-year', period: { kind: 'last-months', count: 12 }, entity: null },
  ...{ splitBy: null, with: ['delay@2'], reference: null, normaliseBy: null, spread: false },
};
/** Every kind of block, on two pages. */
export const VERSION_4 = {
  schemaVersion: 4,
  title: { mode: 'locked', text: 'Bilan' },
  parameters: {
    ...{ theme: 'default@1', subject: 'workshop', entity: { level: 'zone', code: 'Z01' } },
    ...{ period: { kind: 'year', year: 2024 }, format: 'a4-portrait' },
  },
  mentions: { licence: 'default', note: 'Une mention' },
  template: { ref: 'grid@2', density: 'dense' },
  tables: [
    {
      ...{ id: 'typed', name: 'Prix', source: 'Atelier', date: '2024-02-03' },
      columns: [
        { name: 'Lot', kind: 'text' },
        { name: 'Prix', kind: 'number' },
      ],
      rows: [['A', 31]],
    },
  ],
  pages: [
    {
      id: 'page-1',
      blocks: [
        {
          ...{ ...base('text'), type: 'text', role: 'body' },
          text: [{ kind: 'body', align: 'left', runs: [{ text: 'Un paragraphe' }] }],
        },
        {
          ...{ ...base('figure'), type: 'kpi', kind: 'gauge', label: 'Objets' },
          ...{ target: { value: 500, label: 'Objectif' }, data: { from: 'catalogue', request } },
        },
        {
          ...{ ...base('chart'), type: 'chart', kind: 'bar', title: 'Zones' },
          data: { from: 'catalogue', request },
          options: {
            ...{ highlight: 'Z01', target: null, multiples: false, icon: 'wrench' },
            annotations: [{ kind: 'line', at: 'mean', label: 'Moyenne' }],
          },
        },
        {
          ...{ ...base('typed-chart'), type: 'chart', kind: 'donut', title: null },
          data: { from: 'table', table: 'typed', label: 0, value: 1, previous: null, with: [] },
          options: { highlight: null, annotations: [], target: null, multiples: false, icon: null },
        },
        {
          ...{ ...base('rows'), type: 'table', title: null, data: { from: 'catalogue', request } },
          decor: { bars: true, arrows: false, heat: false, sparkline: false },
        },
      ],
    },
    {
      id: 'page-2',
      blocks: [
        {
          ...{
            ...base('map'),
            type: 'map',
            webmap: null,
            extent: 'auto',
            rotation: 0,
            projection: 'web-map',
          },
          ...{ link: null, layers: [], basemap: { source: { from: 'default' }, opacity: 1, grey: false } },
          decor: { legend: 'below', scaleBar: true, north: false, locator: false },
        },
        { ...base('icon'), type: 'pictogram', icon: 'wrench', tint: 'text' },
        {
          ...{ ...base('image'), type: 'image', asset: 'photo', tone: 'original' },
          crop: { x: 0, y: 0, width: 1, height: 1 },
        },
        {
          ...{ ...base('shape'), type: 'shape', shape: 'line', paint: { kind: 'solid', color: null } },
          placement: { mode: 'free', rect: { x: 1, y: 2, width: 3, height: 4 }, rotation: 5, z: 6 },
        },
        { ...base('code'), type: 'qr', url: 'https://workshop.example/page' },
      ],
    },
  ],
  refresh: { every: 'year' },
  export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
};
