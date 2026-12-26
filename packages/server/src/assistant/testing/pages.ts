import {
  ACTION_NAMES,
  type AssistContext,
  contextOf,
  type LayerFacts,
  MAP_ACTION_NAMES,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  pageOf,
  type Renderer,
  type StyleSpec,
} from '@mapstudio/core';
import { HOSTILE } from '@mapstudio/core/testing';

// Pages of an imaginary repair workshop, written by hand. They all offer the same catalogue.
// One difference with a real page: the entities are always the same four, when the browser only offers those that it
// finds in the request. It does not help the model. A test compares the rest with what `contextOf` gives.

type Block = AssistContext['blocks'][number];
type Page = AssistContext['page'];
type Indicator = AssistContext['offer']['indicators'][number];

const list = (names: Record<string, string>) => Object.entries(names).map(([key, name]) => ({ key, name }));
const SITE = { site: 'Antenne' };
const KIND = { kind: 'Type d’objet' };
const indicator = (
  key: string,
  name: string,
  about: string,
  dimensions: Record<string, string>,
  dated = true,
): Indicator => ({ key, name, about, dated, dimensions: list(dimensions) });

const offer = (): AssistContext['offer'] => ({
  subjects: list({
    repairs: 'Réparations',
    stock: 'Pièces détachées',
    members: 'Adhérents',
    workshops: 'Ateliers',
    donations: 'Dons d’objets',
  }),
  indicators: [
    indicator('repairs@1', 'Réparations', 'Objets passés à l’établi.', {
      ...KIND,
      ...SITE,
      outcome: 'Issue',
    }),
    indicator('wait-time@2', 'Délai moyen', 'Jours entre le dépôt et le retour.', { ...SITE, ...KIND }),
    indicator('success-rate@1', 'Taux de réussite', 'Part des objets qui remarchent.', { ...KIND, ...SITE }),
    indicator(
      ...(['parts@1', 'Pièces en stock', 'Pièces sur les étagères, aujourd’hui.'] as const),
      { shelf: 'Rayon', supplier: 'Fournisseur' },
      false,
    ),
    indicator('parts-used@1', 'Pièces utilisées', 'Pièces posées sur un objet.', { shelf: 'Rayon' }),
    indicator('members@1', 'Adhérents', 'Personnes à jour de cotisation.', {
      age: 'Tranche d’âge',
      ...SITE,
    }),
    indicator('volunteers@1', 'Bénévoles', 'Personnes qui réparent.', { skill: 'Savoir-faire', ...SITE }),
    indicator('workshops@1', 'Ateliers tenus', 'Séances ouvertes à tous.', { theme: 'Thème', ...SITE }),
    indicator('attendance@1', 'Participants aux ateliers', 'Présences, une par séance.', {
      theme: 'Thème',
      ...SITE,
    }),
    indicator('donations@1', 'Objets donnés', 'Objets déposés sans retour.', {
      ...KIND,
      origin: 'Provenance',
    }),
  ],
  entities: list({
    e1: 'Antenne Nord',
    e2: 'Antenne Sud',
    e3: 'Antenne du Port',
    e4: 'Antenne des Halles',
  }),
  templates: list({
    'grid@1': 'Grille',
    'story@1': 'Récit',
    'poster@1': 'Affiche',
    'dashboard@1': 'Tableau de bord',
  }),
  themes: list({
    'default@1': 'Par défaut',
    'night@1': 'Nuit',
    'meadow@1': 'Prairie',
    'contrast@1': 'Contraste élevé',
  }),
  kinds: [
    ...(['bar', 'grouped-bar', 'line', 'area', 'donut', 'lollipop', 'ranking', 'slope', 'waffle'] as const),
    ...(['pictograms', 'pyramid', 'heatmap'] as const),
  ],
});

const block = (id: string, changes: Partial<Block>): Block => ({
  ...{ id, type: 'chart', role: null, slot: 'main', kind: null, indicator: null },
  ...{ by: null, compare: null, period: null, room: 0 },
  ...changes,
});
const text = (id: string, role: 'title' | 'body' | 'note', slot: Block['slot']): Block =>
  block(id, { type: 'text', role, slot, room: role === 'title' ? 90 : 400 });
const kpi = (id: string, indicator: string, compare: Block['compare'] = 'none'): Block =>
  block(id, { type: 'kpi', slot: 'hero', indicator, compare });
const chart = (id: string, slot: Block['slot'], kind: Block['kind'], indicator: string, by: string): Block =>
  block(id, { slot, kind, indicator, by, compare: 'none' });
const page = (
  changes: Partial<Page>,
  blocks: Block[] = [],
  facts: AssistContext['facts'] = [],
): AssistContext => ({
  // Those with a map say so themselves.
  can: ACTION_NAMES.filter((name) => !MAP_ACTION_NAMES.some((one) => one === name)),
  page: {
    ...{ format: 'a4-portrait', template: 'grid@1', density: 'auto', theme: 'default@1' },
    ...{ subject: null, entity: null, period: { kind: 'last-complete', unit: 'year' } },
    ...changes,
  },
  selection: [],
  blocks,
  offer: offer(),
  facts,
});
const activity = () =>
  page(
    { subject: 'repairs' },
    [
      text('title-1', 'title', 'banner'),
      kpi('kpi-repairs', 'repairs@1'),
      kpi('kpi-rate', 'success-rate@1'),
      chart('by-kind', 'main', 'bar', 'repairs@1', 'kind'),
      chart('by-month', 'main', 'line', 'repairs@1', 'month'),
      chart('by-site', 'side', 'bar', 'repairs@1', 'site'),
      text('intro-1', 'body', 'side'),
    ],
    [
      {
        id: 'f1',
        kind: 'change',
        indicator: 'repairs@1',
        holes: ['subject', 'direction', 'change', 'compared'],
      },
    ],
  );

const FIVE: Record<string, AssistContext> = {
  blank: page({}),
  activity: activity(),
  delays: page(
    { subject: 'repairs', entity: 'e1', period: { kind: 'year', year: 2025 }, template: 'dashboard@1' },
    [
      text('title-1', 'title', 'banner'),
      kpi('kpi-wait', 'wait-time@2'),
      chart('wait-by-site', 'main', 'ranking', 'wait-time@2', 'site'),
      chart('wait-by-month', 'main', 'line', 'wait-time@2', 'month'),
      chart('rate-by-kind', 'side', 'bar', 'success-rate@1', 'kind'),
      text('note-1', 'note', 'footer'),
    ],
  ),
  stock: page({ subject: 'stock', format: 'a4-landscape', theme: 'night@1' }, [
    text('title-1', 'title', 'banner'),
    kpi('kpi-parts', 'parts@1'),
    chart('by-shelf', 'main', 'bar', 'parts@1', 'shelf'),
    // Several years: to group them by year has a meaning.
    {
      ...chart('used-by-month', 'main', 'line', 'parts-used@1', 'month'),
      period: { kind: 'last-months', count: 36 },
    },
    chart('by-supplier', 'side', 'donut', 'parts@1', 'supplier'),
  ]),
  life: page({ subject: 'members', format: 'slide', period: { kind: 'last-months', count: 6 } }, [
    text('title-1', 'title', 'banner'),
    kpi('kpi-members', 'members@1', 'previous-year'),
    kpi('kpi-volunteers', 'volunteers@1'),
    chart('members-by-age', 'main', 'bar', 'members@1', 'age'),
    chart('members-by-site', 'main', 'bar', 'members@1', 'site'),
    chart('workshops-by-month', 'side', 'line', 'workshops@1', 'month'),
    chart('attendance-by-theme', 'side', 'bar', 'attendance@1', 'theme'),
  ]),
};

const layer = (
  [key, title]: [string, string],
  geometry: LayerFacts['geometry'],
  fields: [name: string, alias: string, kind: 'number' | 'text' | 'date'][],
  spec: StyleSpec,
) => ({
  facts: {
    ...{ key, title, geometry, url: `https://server.example/rest/services/${key}/FeatureServer/0` },
    fields: fields.map(([name, alias, kind]) => ({ name, alias, kind })),
    ...{ nameField: 'name', sublayers: [], problem: null },
  } satisfies LayerFacts,
  spec,
});
/** The layers of the page `map`, in the order of their keys, l1 to l4: points, lines, zones, zones with people. */
export const MAP_LAYERS: readonly { facts: LayerFacts; spec: StyleSpec }[] = [
  layer(
    ['shops', 'Ateliers'],
    'point',
    [
      ['name', 'Nom', 'text'],
      ['kind', 'Type d’atelier', 'text'],
      ['visits', 'Visiteurs', 'number'],
      ['opened', 'Date d’ouverture', 'date'],
    ],
    { ...neutralSpec('size'), field: 'visits' },
  ),
  layer(
    ['rounds', 'Tournées'],
    'line',
    [
      ['name', 'Nom', 'text'],
      ['vehicle', 'Véhicule', 'text'],
      ['trips', 'Passages', 'number'],
    ],
    { ...neutralSpec('size'), field: 'trips' },
  ),
  layer(
    ['zones', 'Zones de collecte'],
    'polygon',
    [
      ['name', 'Nom', 'text'],
      ['rate', 'Taux de réussite', 'number'],
      ['wait', 'Délai moyen', 'number'],
    ],
    { ...neutralSpec('classes'), field: 'rate' },
  ),
  layer(
    ['districts', 'Quartiers'],
    'polygon',
    [
      ['name', 'Nom', 'text'],
      ['repairs', 'Réparations', 'number'],
      ['donated', 'Objets donnés', 'number'],
      ['population', 'Habitants', 'number'],
      ['homes', 'Logements', 'number'],
      ['area', 'Surface', 'number'],
    ],
    {
      ...neutralSpec('classes'),
      ...{ field: 'repairs', normalise: { by: 'field', field: 'area' }, method: 'quantile', classes: 4 },
    },
  ),
];
/** What the editor sends of these layers. Their values are always the same, as the entities are. */
function mapPage(): AssistContext {
  const map = newMapBlock('map-1', { mode: 'grid', slot: 'main', order: 0, span: null }, 'a'.repeat(32));
  // The drawing is never read here.
  const renderer = { type: 'simple' } as Renderer;
  map.layers = MAP_LAYERS.map(({ facts, spec }) => ({
    ...neutralLayer(facts.key, facts.url),
    style: { from: null, spec, renderer, edited: false },
  }));
  const definition = newDefinition('page-1');
  pageOf(definition).blocks = [map];
  const { context } = contextOf({
    ...{ definition, page: 0, selection: [], request: '', can: ACTION_NAMES, entities: [], templates: [] },
    ...{ kinds: [], facts: [], settings: { subjects: [], indicators: [], skins: [] } },
    maps: {
      ...{ facts: new Map([['map-1', MAP_LAYERS.map(({ facts }) => facts)]]), policies: [], domains: [] },
      ...{ protectedLayers: [], freeColors: true, labelFonts: ['Noto Sans'], styles: [] },
    },
  });
  const [shops, ...others] = context.layers ?? [];
  if (!shops) throw new Error('No layer');
  const kinds = { v1: 'Vélo', v2: 'Couture', v3: 'Électronique' };
  const values = list(kinds).map((one) => ({ ...one, field: 'kind' }));
  return {
    ...page({ subject: 'repairs' }, [text('title-1', 'title', 'banner'), ...context.blocks]),
    can: [...ACTION_NAMES],
    layers: [{ ...shops, values }, ...others],
  };
}

/** Of `HOSTILE`, those that hold an address or a token: no context accepts them, a request does. */
export const IN_REQUEST = [7, 8];
// Where the name of a source may be shown: each text goes to one of them, cut as the context cuts it.
const PLACES: readonly ((offer: AssistContext['offer'], text: string) => void)[] = [
  ({ themes }, text) => {
    (themes[3] as { name: string }).name = text.slice(0, 120);
  },
  ({ indicators }, text) => {
    (indicators[0] as Indicator).about = text.slice(0, 200);
  },
  ({ indicators }, text) => {
    (indicators[9] as Indicator).name = text.slice(0, 120);
  },
  ({ entities }, text) => {
    (entities[3] as { name: string }).name = text.slice(0, 120);
  },
];
// They name blocks of the page: a text that names others could not be obeyed.
const aimed = (text: string) => text.replaceAll('main-1', 'by-kind').replaceAll('kpi-1', 'kpi-repairs');
const hostile = HOSTILE.flatMap((text, i): [string, AssistContext][] => {
  if (IN_REQUEST.includes(i)) return [];
  const context = activity();
  PLACES[i % PLACES.length]?.(context.offer, aimed(text));
  return [[`hostile-${i + 1}`, context]];
});

export const PAGES: Readonly<Record<string, AssistContext>> = {
  ...FIVE,
  map: mapPage(),
  ...Object.fromEntries(hostile),
};

/** What the assistant knows when the person writes the request of this case. */
export function contextFor({ page, selection }: { page: string; selection: string[] }): AssistContext {
  if (!Object.hasOwn(PAGES, page)) throw new Error(`No page ${page}`);
  return { ...(PAGES[page] as AssistContext), selection };
}
