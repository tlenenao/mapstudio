import { ACTION_NAMES, type AssistContext } from '../actions/index.ts';

type Block = AssistContext['blocks'][number];
const block = (id: string, changes: Partial<Block>): Block => ({
  ...{
    id,
    type: 'chart',
    role: null,
    slot: 'main',
    kind: null,
    indicator: null,
    by: null,
    compare: null,
    period: null,
    room: 80,
  },
  ...changes,
});

/** What the assistant sees of a page of five blocks, in an imaginary repair workshop. A new object each time. */
export const sampleContext = (changes: Partial<AssistContext> = {}): AssistContext => ({
  can: [...ACTION_NAMES],
  page: {
    ...{ format: 'a4-portrait', template: 'grid@1', density: 'auto', theme: 'default@1' },
    ...{ subject: 'repairs', entity: null, period: { kind: 'last-complete', unit: 'year' } },
  },
  selection: ['main-1'],
  blocks: [
    block('title-1', { type: 'text', role: 'title', slot: 'banner' }),
    block('kpi-1', { type: 'kpi', slot: 'hero', indicator: 'repairs@1' }),
    block('main-1', { kind: 'bar', indicator: 'repairs@1' }),
    block('main-2', { kind: 'line', indicator: 'wait-time@2' }),
    // Its indicator has no date.
    block('side-1', { kind: 'donut', slot: 'side', indicator: 'parts@1' }),
  ],
  offer: {
    subjects: [
      { key: 'repairs', name: 'Réparations' },
      { key: 'stock', name: 'Pièces détachées' },
    ],
    indicators: [
      {
        ...{ key: 'repairs@1', name: 'Réparations', about: 'Objets réparés.', dated: true },
        dimensions: [
          { key: 'kind', name: 'Type d’objet' },
          { key: 'sector', name: 'Secteur' },
        ],
      },
      {
        ...{
          key: 'wait-time@2',
          name: 'Délai moyen',
          about: 'Jours entre le dépôt et le retour.',
          dated: true,
        },
        dimensions: [{ key: 'sector', name: 'Secteur' }],
      },
      {
        ...{ key: 'parts@1', name: 'Pièces en stock', about: 'Pièces sur les étagères.', dated: false },
        dimensions: [{ key: 'shelf', name: 'Rayon' }],
      },
    ],
    entities: [
      { key: 'e1', name: 'Secteur A' },
      { key: 'e2', name: 'Secteur B' },
    ],
    templates: [
      { key: 'grid@1', name: 'Grille' },
      { key: 'story@1', name: 'Récit' },
    ],
    themes: [
      { key: 'default@1', name: 'Par défaut' },
      { key: 'night@1', name: 'Nuit' },
    ],
    kinds: ['bar', 'line', 'donut', 'ranking'],
  },
  facts: [
    {
      id: 'f1',
      kind: 'change',
      indicator: 'repairs@1',
      holes: ['subject', 'direction', 'change', 'compared'],
    },
  ],
  ...changes,
});

/** The same page, with a map of two layers: the zones, drawn in classes, and the workshops, as in the web map. */
export const sampleMapContext = (changes: Partial<AssistContext> = {}): AssistContext => {
  const { blocks } = sampleContext();
  return sampleContext({
    blocks: [...blocks, block('map-1', { type: 'map', room: 0 })],
    layers: [
      {
        ...{ key: 'l1', block: 'map-1', name: 'Zones', geometry: 'polygon' },
        fields: [
          { key: 'rate', name: 'Taux de réparation', kind: 'number' },
          { key: 'people', name: 'Habitants', kind: 'number' },
          { key: 'kind', name: 'Type d’atelier', kind: 'text' },
        ],
        types: ['single', 'categories', 'classes', 'gradient'],
        palettes: ['sequential', 'diverging', 'series', 'blue', 'green'],
        ...{ labels: ['kind'], filters: ['rate', 'kind'] },
        style: {
          ...{ type: 'classes', field: 'rate', normalise: null, method: 'natural-breaks', classes: 4 },
          ...{ palette: 'sequential', reversed: false, opacity: 1 },
        },
        styles: [{ key: 'zones@1', name: 'Zones en bleu' }],
        values: [{ key: 'v1', name: 'Vélos', field: 'kind' }],
      },
      {
        ...{ key: 'l2', block: 'map-1', name: 'Ateliers', geometry: 'point' },
        fields: [
          { key: 'opened', name: 'Ouverture', kind: 'date' },
          { key: 'repairs', name: 'Réparations', kind: 'number' },
        ],
        ...{ types: ['single', 'size'], palettes: ['sequential'], labels: [], filters: ['opened'] },
        ...{ style: null, styles: [], values: [] },
      },
    ],
    ...changes,
  });
};
