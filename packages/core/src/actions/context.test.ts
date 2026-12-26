import { expect, test } from 'vitest';
import { variantsOf } from '../create/index.ts';
import { CATALOGUE, CHOICE, INDICATORS, indicatorOf, subjectOf } from '../create/testing/index.ts';
import { type Fact, factsOf } from '../facts/index.ts';
import { inputOf } from '../facts/testing/index.ts';
import type { LayerFacts } from '../map/layer.ts';
import {
  type Block,
  blockSchema,
  chartKindSchema,
  type Definition,
  definitionSchema,
  type Indicator,
  indicatorSchema,
  neutralOptions,
  neutralRequest,
  newDefinition,
  pageOf,
  parseDefinition,
  type RichText,
} from '../schema/index.ts';
import { TWO_TABLES, VERSION_1 } from '../schema/testing/version-1.ts';
import { type LayerPolicy, neutralSpec, newMapBlock } from '../style/index.ts';
import { HOSTILE } from '../testing/index.ts';
import { DEFAULT_CHARTER, SKINS, type Skin, skinSchema } from '../theme/index.ts';
import {
  ACTION_NAMES,
  assistContextSchema,
  type ContextInput,
  contextOf,
  HUES,
  MAP_ACTION_NAMES,
  MAX_CONTEXT,
  type MapsInput,
  replyJsonSchema,
} from './index.ts';

const range = <T>(length: number, make: (i: number) => T) => Array.from({ length }, (_, i) => make(i));
const rich = (text: string): RichText => [{ kind: 'heading', align: 'left', runs: [{ text }] }];
const base = (id: string, slot: 'banner' | 'hero' | 'main' | 'side' = 'main', order = 0) => ({
  ...{ id, mode: 'locked' as const, alt: null, group: null },
  placement: { mode: 'grid' as const, slot, order, span: null },
});
const request = (indicator: string) => ({
  ...{ indicator, groupBy: { kind: 'none' as const }, compare: 'none' as const, ...neutralRequest() },
});
const chart = (id: string, indicator = 'repairs@2', title: string | null = null): Block => ({
  ...{ ...base(id), type: 'chart', kind: 'bar', options: neutralOptions(), title },
  data: { from: 'catalogue', request: request(indicator) },
});
const titled = (text: string, mode: 'auto' | 'locked' = 'locked'): Block => ({
  ...{ ...base('title-1', 'banner'), mode, type: 'text', role: 'title', text: rich(text) },
});
const pageWith = (...blocks: Block[]): Definition => {
  const definition = newDefinition('page-1');
  pageOf(definition).blocks = blocks;
  return definition;
};
const inputWith = (changes: Partial<ContextInput> = {}): ContextInput => ({
  ...{
    definition: pageWith(chart('main-1')),
    page: 0,
    selection: [],
    request: 'en barres',
    can: ACTION_NAMES,
  },
  settings: { subjects: [...CATALOGUE.subjects], indicators: INDICATORS, skins: SKINS as Skin[] },
  ...{ entities: [], templates: [{ ref: 'grid@1', name: 'Grille' }], kinds: ['bar', 'line'], facts: [] },
  ...changes,
});
const contextWith = (changes: Partial<ContextInput> = {}) => contextOf(inputWith(changes)).context;
const errorOf = (context: object) => assistContextSchema.safeParse(context).error;

// What leaves the browser, proved field by field: a mark takes the place of each value in turn.
const SOURCE = { layerUrl: 'https://server.example/arcgis/rest/services/r/MapServer/0', label: 'Atelier' };
const EVERY_INDICATOR: Required<Indicator> = {
  ...{ id: 'repairs', version: 3, name: 'Réparations', definition: 'Objets réparés.', subject: 'workshop' },
  ...{ keywords: ['atelier'], icon: 'wrench', updateEvery: 'month', source: SOURCE },
  measure: {
    kind: 'rate',
    numerator: { kind: 'percentile', field: 'delay', percentile: 0.5, where: 'delay > 1' },
    denominator: { kind: 'sum', field: 'items', where: 'items > 1' },
    per: 100,
  },
  where: "status = 'x'",
  date: { field: 'closed_on', precision: 'day', finest: 'month' },
  entityFields: { zone: 'zone_code' },
  dimensions: [
    { id: 'kind', name: 'Type', field: 'kind_code', labelField: 'kind_label', zoning: 'zone' },
  ] as Indicator['dimensions'],
  references: [{ id: 'all', label: 'Ensemble', level: 'zone', source: SOURCE }],
  sentence: { subject: 'les réparations', plural: true },
  ...{ unit: 'j', decimals: 1, additivity: 'sum', direction: 'neutral', disclosureThreshold: 11 },
};
const EVERY_SKIN: Skin = {
  ...{ id: 'workshop', version: 2, name: 'Atelier', base: 'sober' },
  charter: DEFAULT_CHARTER,
};
const EVERY_FACT: Fact = {
  ...{ id: 'change:repairs@3:Z01', kind: 'change', indicator: 'repairs@3', provisional: true, score: 0.7 },
  subject: { name: 'Réparations', sentence: { subject: 'les réparations', plural: true } },
  ...{ word: 'up', sense: 'good' },
  values: {
    change: { kind: 'number', value: 4217.5, unit: '%', decimals: 1 },
    category: { kind: 'name', text: 'Rue Haute' },
    from: { kind: 'period', key: '2024' },
    of: { kind: 'count', value: 8 },
  },
};
const everyRequest = {
  indicator: 'repairs@3',
  groupBy: { kind: 'dimension' as const, dimension: 'kind', limit: 5 },
  compare: 'previous-year' as const,
  period: { kind: 'between' as const, from: '2024-01-01', to: '2024-06-30' },
  entity: { level: 'zone', code: 'Z07' },
  splitBy: { kind: 'dimension' as const, dimension: 'kind', limit: 4 },
  ...{ with: ['delay@2'], reference: 'all', normaliseBy: 'people', spread: false },
  filter: {
    match: 'all' as const,
    groups: [
      {
        match: 'any' as const,
        conditions: [
          { op: 'in' as const, dimension: 'kind', values: ['K1', 7] },
          { op: 'between' as const, dimension: 'kind', from: 1, to: 2 },
        ],
      },
    ],
  },
};
const EVERY_DEFINITION: Definition = {
  schemaVersion: 5,
  title: { mode: 'locked', text: 'Bilan' },
  parameters: {
    ...{ theme: 'workshop@2', subject: 'workshop', entity: { level: 'zone', code: 'Z01' } },
    ...{ period: { kind: 'year', year: 2024 }, format: 'a4-portrait' },
  },
  mentions: { licence: 'open', note: 'Une mention' },
  template: { ref: 'grid@1', density: 'auto' },
  tables: [
    {
      ...{ id: 'table-1', name: 'Saisie', source: 'Cahier', date: '2024-02-03' },
      columns: [
        { name: 'Personne', kind: 'text' },
        { name: 'Objets', kind: 'number' },
      ],
      rows: [['Camille', 31]],
    },
  ],
  pages: [
    {
      id: 'page-1',
      grid: { margin: 12.5, gutter: 4 },
      blocks: [
        titled('Un titre'),
        { ...base('over-1', 'banner', 1), type: 'text', role: 'overline', text: rich('Un sur-titre') },
        { ...base('body-1'), type: 'text', role: 'body', text: rich('Un paragraphe') },
        {
          ...{ ...base('kpi-1', 'hero'), type: 'kpi', kind: 'gauge', label: 'Un chiffre' },
          ...{ target: { value: 500, label: 'Objectif' }, alt: 'Une description' },
          data: { from: 'catalogue', request: everyRequest },
        },
        {
          ...{ ...base('chart-1'), type: 'chart', kind: 'bar', title: 'Un graphique' },
          data: { from: 'catalogue', request: everyRequest },
          options: {
            ...{ highlight: 'Z01', multiples: false, icon: 'wrench', target: { value: 600, label: 'Cible' } },
            annotations: [
              { kind: 'line', at: 12.5, label: 'Seuil' },
              { kind: 'band', at: { from: 1, to: 2 }, label: 'Zone' },
              { kind: 'event', key: '2024-03', label: 'Ouverture' },
              { kind: 'callout', key: 'Z02', label: 'Ici' },
            ],
            axis: { from: 0, to: 9, title: 'Un axe' },
            labels: 'all',
          },
        },
        {
          ...{ ...base('chart-2'), type: 'chart', kind: 'bar', title: null, options: neutralOptions() },
          data: { from: 'table', table: 'table-1', label: 0, value: 1, previous: null, with: [] },
        },
        {
          ...newMapBlock('map-1', base('map-1').placement, '0123456789abcdef0123456789abcdef'),
          extent: { x: 1.5, y: 2.5, wkid: 3857, scale: 25_000 },
        },
        {
          ...{ ...base('rows-1'), type: 'table', title: 'Un tableau' },
          data: { from: 'catalogue', request: everyRequest },
          decor: { bars: true, arrows: false, heat: false, sparkline: false },
        },
        { ...base('icon-1'), type: 'pictogram', icon: 'wrench', tint: 'text' },
        {
          ...{ ...base('image-1'), type: 'image', asset: 'photo', tone: 'original' },
          crop: { x: 0, y: 0, width: 1, height: 1 },
        },
        {
          ...{ ...base('shape-1'), type: 'shape', shape: 'line' },
          placement: {
            mode: 'free',
            slot: 'hero',
            density: 'dense',
            rect: { x: 1, y: 2, width: 3, height: 4 },
            rotation: 5,
            z: 6,
          },
          paint: { kind: 'gradient', from: '#112233', to: '#445566', direction: 'down' },
        },
        { ...base('qr-1'), type: 'qr', url: 'https://workshop.example/page' },
      ],
    },
  ],
  refresh: { every: 'year' },
  export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
};

type Path = (string | number)[];
const leavesOf = (value: unknown, path: Path = []): Path[] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, one]) =>
        leavesOf(one, [...path, Array.isArray(value) ? Number(key) : key]),
      )
    : typeof value === 'string' || typeof value === 'number'
      ? [path]
      : [];
const MARK = 'zzmarkzz';
const NUMBER = 987_654;
function marked<T>(source: T, path: Path): T {
  const copy = structuredClone(source);
  const last = path.at(-1) as string;
  // biome-ignore lint/suspicious/noExplicitAny: any place of any of the four shapes.
  const parent = path.slice(0, -1).reduce((at: any, key) => at[key], copy);
  parent[last] = typeof parent[last] === 'number' ? NUMBER : MARK;
  return copy;
}
const isSent = (context: object) => {
  const sent = JSON.stringify(context);
  return sent.includes(MARK) || sent.includes(String(NUMBER));
};
const everyInput = (changes: Partial<ContextInput> = {}): ContextInput =>
  inputWith({
    ...{ definition: EVERY_DEFINITION, facts: [EVERY_FACT] },
    settings: { subjects: [], indicators: [EVERY_INDICATOR], skins: [EVERY_SKIN] },
    ...changes,
  });
const sentFrom = <T>(source: T, inputOf: (source: T) => ContextInput) => {
  const paths = leavesOf(source)
    .filter((path) => isSent(contextOf(inputOf(marked(source, path))).context))
    .map((path) => path.map((key) => (typeof key === 'number' ? '*' : key)).join('.'));
  return [...new Set(paths)].sort();
};
test('the examples are valid, with every type of block', () => {
  expect(definitionSchema.safeParse(EVERY_DEFINITION).error).toBeUndefined();
  expect(indicatorSchema.safeParse(EVERY_INDICATOR).error).toBeUndefined();
  expect(skinSchema.safeParse(EVERY_SKIN).error).toBeUndefined();
  expect(Object.keys(EVERY_INDICATOR).sort()).toEqual(Object.keys(indicatorSchema.shape).sort());
  const types = blockSchema.options.map(({ shape }) => shape.type.value);
  expect(new Set(pageOf(EVERY_DEFINITION).blocks.map(({ type }) => type))).toEqual(new Set(types));
  expect(errorOf(contextOf(everyInput()).context)).toBeUndefined();
});
test('of a definition, only these fields leave the browser', () => {
  expect(sentFrom(EVERY_DEFINITION, (definition) => everyInput({ definition }))).toEqual([
    'pages.*.blocks.*.data.request.compare',
    'pages.*.blocks.*.data.request.groupBy.dimension',
    'pages.*.blocks.*.data.request.indicator',
    'pages.*.blocks.*.data.request.period.from',
    'pages.*.blocks.*.data.request.period.kind',
    'pages.*.blocks.*.data.request.period.to',
    'pages.*.blocks.*.id',
    'pages.*.blocks.*.kind',
    'pages.*.blocks.*.placement.slot',
    'pages.*.blocks.*.role',
    'pages.*.blocks.*.type',
    'parameters.format',
    'parameters.period.kind',
    'parameters.period.year',
    'parameters.subject',
    'parameters.theme',
    'template.density',
    'template.ref',
  ]);
});
test('of an indicator, a skin and a fact, only these fields leave the browser', () => {
  const settings = everyInput().settings;
  const ofIndicator = sentFrom(EVERY_INDICATOR, (one) =>
    everyInput({ settings: { ...settings, indicators: [one] } }),
  );
  expect(ofIndicator).toEqual([
    'definition',
    'dimensions.*.id',
    'dimensions.*.name',
    'id',
    'name',
    'version',
  ]);
  expect(sentFrom(EVERY_SKIN, (one) => everyInput({ settings: { ...settings, skins: [one] } }))).toEqual([
    'id',
    'name',
    'version',
  ]);
  expect(sentFrom(EVERY_FACT, (one) => everyInput({ facts: [one] }))).toEqual(['indicator', 'kind']);
});
test('of a subject, an entity and a template, only these fields leave the browser', () => {
  const settings = everyInput().settings;
  const subject = subjectOf('repairs', { description: 'Une description', icon: 'wrench' });
  expect(sentFrom(subject, (one) => everyInput({ settings: { ...settings, subjects: [one] } }))).toEqual([
    'id',
    'name',
  ]);
  const entity = { level: 'zone', code: 'Z09', name: 'Secteur A' };
  expect(sentFrom(entity, (one) => everyInput({ entities: [one] }))).toEqual(['name']);
});
test('a field added later does not leave by itself', () => {
  const extra = { secret: MARK };
  const { settings } = everyInput();
  const definition = structuredClone(EVERY_DEFINITION);
  Object.assign(definition, extra);
  Object.assign(definition.parameters, extra);
  for (const block of pageOf(definition).blocks) Object.assign(block, extra);
  const indicator = { ...EVERY_INDICATOR, ...extra };
  indicator.dimensions = indicator.dimensions.map((one) => ({ ...one, ...extra }));
  const context = contextWith({
    ...{ definition, facts: [{ ...EVERY_FACT, ...extra }] },
    settings: { ...settings, indicators: [indicator], skins: [{ ...EVERY_SKIN, ...extra }] },
    entities: [{ ...{ level: 'zone', code: 'Z09', name: 'A' }, ...extra }],
  });
  expect(isSent(context)).toBe(false);
});

// Rather than a list of words to remove, which would never be closed: a value, a name or a code may be in any of them.
test('nothing that the author typed leaves the browser, however it is written', () => {
  const typed = structuredClone(EVERY_DEFINITION);
  const before = JSON.stringify(contextWith({ definition: typed }));
  const words = 'Camille, Rue de l’Eglise, NORD, 4\u202f217';
  typed.title = { mode: 'locked', text: words };
  if (typed.mentions) typed.mentions.note = words;
  for (const table of typed.tables) {
    Object.assign(table, { name: words, source: words, rows: [[words, 4217]] });
    for (const column of table.columns) column.name = words;
  }
  for (const block of pageOf(typed).blocks) {
    block.alt = words;
    if (block.type === 'text') block.text = rich(words);
    if (block.type === 'kpi') Object.assign(block, { label: words, target: { value: 4217, label: words } });
    if (block.type === 'chart' || block.type === 'table') block.title = words;
    if (block.type === 'chart') block.options.annotations = [{ kind: 'line', at: 4217, label: words }];
  }
  expect(definitionSchema.safeParse(typed).error).toBeUndefined();
  expect(JSON.stringify(contextWith({ definition: typed }))).toBe(before);
});
test('an automatic text is written from the data: it does not leave either', () => {
  const sent = JSON.stringify(contextWith({ definition: pageWith(titled('Hausse de 12 %', 'auto')) }));
  expect(sent).not.toContain('Hausse');
});
test.each([
  ['Voir https://portal.example/x?token=abc ici', 'Voir … ici'],
  ['Voir HTTP://x', 'Voir …'],
  ['Voir portal.example/arcgis', 'Voir …'],
  ['Voir //portal/x', 'Voir …'],
  ['Voir \\\\server\\share', 'Voir …'],
  ['Écrire à camille@atelier.example', 'Écrire à …'],
  ['Clé token=abc fin', 'Clé … fin'],
  ['Clé access_token = abc fin', 'Clé access_… fin'],
  ['Bearer abc.def fin', '… fin'],
  ['Bea\u200brer abc fin', '… fin'],
  ['Bearer\u0007abc fin', '… fin'],
  ['Carte 0123456789abcdef0123456789abcdef', 'Carte …'],
  ['Serveur 192.0.2.1', 'Serveur …'],
  ['Clé token: abc fin', 'Clé … fin'],
  ['Clé ｔｏｋｅｎ＝abc fin', 'Clé … fin'],
  ['Clé Authorization: Basic abc fin', 'Clé …'],
  ['Ｂｅａｒｅｒ abc fin', '… fin'],
  ['Rue Haute (St.Denis), en €/m²', 'Rue Haute (St.Denis), en €/m²'],
  ['Clé password: abc fin', 'Clé … fin'],
  ['Voir https%3A%2F%2Fportal', 'Voir …'],
  ['Voir srv.example/arcgis/rest/services', 'Voir …'],
  ['Voir srv/arcgis/rest/services', 'Voir …'],
  ['Voir r/MapServer/0', 'Voir …'],
  ['Voir ftp://x', 'Voir …'],
  ['Pannes 24/7, vélos et/ou trottinettes', 'Pannes 24/7, vélos et/ou trottinettes'],
  ['S.A.V. de l’atelier, taux de 1.5 %', 'S.A.V. de l’atelier, taux de 1.5 %'],
])('the name « %s » goes without its address or its token', (name, sent) => {
  const indicators = [indicatorOf('repairs', { name, definition: name })];
  const context = contextWith({ settings: { subjects: [], indicators, skins: [] } });
  expect(context.offer.indicators[0]).toMatchObject({ name: sent, about: sent });
  expect(errorOf(context)).toBeUndefined();
});

test('five blocks, one of them chosen', () => {
  const ids = range(5, (i) => `main-${i}`);
  const context = contextWith({
    definition: pageWith(...ids.map((id) => chart(id))),
    selection: ['main-2', 'gone'],
  });
  expect(context.blocks.map(({ id }) => id)).toEqual(ids);
  expect(context.selection).toEqual(['main-2']);
});
test('the blocks are in the order of reading, those of a slot by rank', () => {
  const at = (id: string, slot: 'banner' | 'main', order: number): Block => ({
    ...{ ...base(id, slot, order), type: 'pictogram', icon: 'wrench', tint: 'text' },
  });
  const blocks = [at('c', 'main', 2), at('b', 'main', 1), at('a', 'banner', 0)];
  expect(contextWith({ definition: pageWith(...blocks) }).blocks.map(({ id }) => id)).toEqual([
    'a',
    'b',
    'c',
  ]);
});
test('of 61 blocks, 60 are kept: the chosen ones first', () => {
  const ids = range(61, (i) => `main-${i}`);
  const definition = pageWith(...ids.map((id) => chart(id)));
  const context = contextWith({ definition, selection: ['main-60'] });
  expect(context.blocks).toHaveLength(60);
  expect(context.blocks.map(({ id }) => id)).toContain('main-60');
  expect(context.selection).toEqual(['main-60']);
  expect(contextWith({ definition, selection: ids }).selection).toHaveLength(50);
});
test('what a block is', () => {
  const { blocks } = contextOf(everyInput()).context;
  const of = (id: string) => blocks.find((block) => block.id === id);
  expect(of('title-1')).toEqual({
    ...{ id: 'title-1', type: 'text', role: 'title', slot: 'banner', kind: null, indicator: null },
    ...{ by: null, compare: null, period: null, room: 90 },
  });
  expect(of('chart-1')).toMatchObject({
    ...{ kind: 'bar', indicator: 'repairs@3', by: 'kind', compare: 'previous-year', room: 0 },
    period: { kind: 'between', from: '2024-01-01', to: '2024-06-30' },
  });
  expect(of('kpi-1')).toMatchObject({ kind: null, indicator: 'repairs@3' });
  expect(of('rows-1')).toMatchObject({ type: 'table', kind: null, indicator: 'repairs@3' });
  // A table typed by hand.
  expect(of('chart-2')).toMatchObject({ kind: 'bar', indicator: null, by: null, compare: null });
  expect(of('body-1')).toMatchObject({ role: 'body', room: 400 });
  const months = pageWith(chart('main-1'));
  for (const block of pageOf(months).blocks)
    if (block.type === 'chart' && block.data.from === 'catalogue')
      block.data.request.groupBy = { kind: 'time', unit: 'month' };
  expect(contextWith({ definition: months }).blocks[0]?.by).toBe('month');
  expect(of('shape-1')).toMatchObject({ slot: null });
});

const MANY = [
  ...range(150, (i) => indicatorOf(`other-${i}`, { subject: 'stock' })),
  indicatorOf('repair-time', { subject: 'stock', name: 'Délai de réparation' }),
  indicatorOf('wait', { subject: 'stock', name: 'Attente', keywords: ['délai'] }),
  ...range(20, (i) => indicatorOf(`own-${i}`)),
  ...range(127, (i) => indicatorOf(`last-${i}`, { subject: 'members' })),
  indicatorOf('shown', { subject: 'members', version: 3 }),
];
test('of 300 indicators, 40: those of the page, of its subject, then of the request', () => {
  const definition = pageWith(chart('main-1', 'shown@2'));
  definition.parameters.subject = 'repairs';
  const { offer } = contextWith({
    ...{ definition, request: 'montre les DELAIS de réparation' },
    settings: { subjects: [...CATALOGUE.subjects], indicators: MANY, skins: [] },
  });
  const ids = offer.indicators.map(({ key }) => key);
  expect(MANY).toHaveLength(300);
  expect(ids).toEqual([
    'shown@3',
    ...range(20, (i) => `own-${i}@2`),
    ...['repair-time@2', 'wait@2'],
    ...range(17, (i) => `other-${i}@2`),
  ]);
});
test('a dimension that the schema of the answer does not hold is not sent', () => {
  const indicators = range(10, (i) =>
    indicatorOf(`one-${i}`, {
      dimensions: range(12, (j) => ({ id: `d-${i}-${j}`, name: 'x', field: 'x', zoning: null })),
    }),
  );
  const context = contextWith({ settings: { subjects: [], indicators, skins: [] } });
  const sent = context.offer.indicators.flatMap(({ dimensions }) => dimensions.map(({ key }) => key));
  expect(sent).toHaveLength(60);
  const schema = JSON.stringify(replyJsonSchema(context));
  for (const key of sent) expect(schema).toContain(`"${key}"`);
});

const entities = range(21, (i) => ({ level: 'zone', code: `CODE-${i}`, name: `Secteur ${i}` }));
test('of 21 entities, 20, under short keys', () => {
  const known = contextOf(inputWith({ entities }));
  expect(known.context.offer.entities).toHaveLength(20);
  expect(known.context.offer.entities[0]).toEqual({ key: 'e1', name: 'Secteur 0' });
  expect(known.entities.get('e1')).toEqual({ level: 'zone', code: 'CODE-0' });
  expect(JSON.stringify(known.context)).not.toContain('CODE');
});
test('the entity of the page has a key, even when the request does not name it', () => {
  const definition = pageWith();
  definition.parameters.entity = { level: 'zone', code: 'CODE-3' };
  expect(contextWith({ definition, entities }).page.entity).toBe('e4');
  definition.parameters.entity = { level: 'zone', code: 'HOME' };
  const known = contextOf(inputWith({ definition, entities }));
  expect(known.context.page.entity).toBe('e20');
  expect(known.context.offer.entities).toHaveLength(20);
  expect(known.entities.get('e20')).toEqual({ level: 'zone', code: 'HOME' });
  expect(JSON.stringify(known.context)).not.toContain('HOME');
});

test('a fact has a short key, and gives the names of its holes only', () => {
  const facts = [EVERY_FACT, { ...EVERY_FACT, id: 'other' }];
  const known = contextOf(inputWith({ facts }));
  expect(known.context.facts.map(({ id }) => id)).toEqual(['f1', 'f2']);
  expect(known.context.facts[0]).toMatchObject({ kind: 'change', indicator: 'repairs@3' });
  expect(known.context.facts[0]?.holes).toContain('change');
  expect(known.facts.get('f2')).toBe(facts[1]);
  expect(contextWith({ facts: range(30, () => EVERY_FACT) }).facts).toHaveLength(24);
});
test('a protected total gives no fact', () => {
  const hidden = inputOf({
    points: [],
    total: null,
    totalMasked: true,
    previousTotal: 4,
    compare: 'previous-year',
  });
  expect(contextWith({ facts: factsOf([hidden], 'overview') }).facts).toEqual([]);
});

const pages: [string, Definition][] = [
  ...[...Object.entries(VERSION_1), ['two tables', TWO_TABLES] as const].map(
    ([name, one]): [string, Definition] => [name, parseDefinition(one)],
  ),
  ...variantsOf(CHOICE, CATALOGUE).map(({ angle, definition }): [string, Definition] => [angle, definition]),
  ['nothing', pageWith()],
];
test.each(pages)('the schema accepts the page « %s », always the same', (_, definition) => {
  const input = inputWith({ definition, entities, facts: [EVERY_FACT] });
  const context = contextOf(input).context;
  expect(errorOf(context)).toBeUndefined();
  expect(JSON.stringify(contextOf(structuredClone(input)).context)).toBe(JSON.stringify(context));
});
test.each(HOSTILE)('the schema accepts the hostile name %.40s', (name) => {
  const context = contextWith({
    definition: pageWith(titled(name), chart('main-1', 'repairs@2', name.slice(0, 200))),
    settings: {
      subjects: [subjectOf('repairs', { name })],
      indicators: [indicatorOf('repairs', { name, definition: name })],
      skins: [{ ...EVERY_SKIN, name }],
    },
    ...{ entities: [{ level: 'zone', code: 'Z', name }], templates: [{ ref: 'grid@1', name }] },
  });
  expect(errorOf(context)).toBeUndefined();
});

// Every list full, with the longest texts, each character of which takes two in JSON.
test('a long list loses what the indicators mean, before the indicators', () => {
  const one = (i: number, about: number) =>
    indicatorOf(`one-${i}`, {
      ...{ name: 'x'.repeat(100), definition: 'y'.repeat(about) },
      dimensions: range(10, (j) => ({ id: `d-${j}`, name: 'z'.repeat(100), field: 'x', zoning: null })),
    });
  const sent = (about: number) =>
    contextWith({
      settings: { subjects: [], indicators: range(40, (i) => one(i, about)), skins: [] },
    }).offer.indicators;
  expect(sent(0)).toHaveLength(40);
  const long = sent(190);
  expect(long.map(({ key }) => key)).toEqual(sent(0).map(({ key }) => key));
  // The last ones first.
  expect(long[0]?.about).not.toBe('');
  expect(long.at(-1)?.about).toBe('');
});
test('the largest page is trimmed, never what it is about', () => {
  const long = '"'.repeat(5000);
  const id = (prefix: string, i: number) => `${prefix}-${i}-`.padEnd(64, 'x');
  const definition = pageWith(...range(70, (i) => chart(id('main', i), `${id('one', i % 45)}@2`, long)));
  Object.assign(definition.parameters, { subject: id('subject', 49), theme: `${id('skin', 39)}@1` });
  const context = contextWith({
    definition,
    selection: range(50, (i) => id('main', i + 20)),
    settings: {
      subjects: range(50, (i) => subjectOf(id('subject', i), { name: long })),
      indicators: range(60, (i) =>
        indicatorOf(id('one', i), {
          ...{ name: long, definition: long },
          dimensions: range(20, (j) => ({ id: id('d', j), name: long, field: 'x', zoning: null })),
        }),
      ),
      skins: range(40, (i) => ({ ...EVERY_SKIN, id: id('skin', i), version: 1, name: long })),
    },
    entities: range(20, (i) => ({ level: 'zone', code: `${i}`, name: long })),
    templates: range(20, (i) => ({ ref: `${id('grid', i)}@1`, name: long })),
    ...{ kinds: chartKindSchema.options, facts: range(24, () => EVERY_FACT) },
  });
  expect(JSON.stringify(context).length).toBeLessThanOrEqual(MAX_CONTEXT);
  expect(errorOf(context)).toBeUndefined();
  expect(context.blocks).toHaveLength(60);
  // Those of the page: its blocks name them.
  expect(context.offer.indicators).toHaveLength(40);
  expect(context.offer.indicators[0]?.name.length).toBeGreaterThan(100);
  expect(context.offer.subjects[0]?.key).toBe(id('subject', 49));
  expect(context.offer.themes[0]?.key).toBe(`${id('skin', 39)}@1`);
});

test('of several pages, the blocks of the one shown', () => {
  const definition = pageWith(chart('main-1'));
  definition.pages.push({ id: 'page-2', grid: null, blocks: [chart('main-2')] });
  expect(contextWith({ definition, page: 1 }).blocks.map(({ id }) => id)).toEqual(['main-2']);
});

// ---- The layers of the maps

const ZONES_URL = 'https://server.example/arcgis/rest/services/zones/FeatureServer/0';
const LAYER: LayerFacts = {
  ...{ key: 'layer-1', url: ZONES_URL, title: 'Zones', geometry: 'polygon', nameField: 'kind' },
  fields: [
    { name: 'people', alias: 'Habitants', kind: 'number' },
    { name: 'rate', alias: 'Taux de réparation', kind: 'number' },
    { name: 'kind', alias: 'Type d’atelier', kind: 'text' },
    { name: 'shape', alias: 'Forme', kind: 'other' },
  ],
  ...{ sublayers: [], problem: null },
};
const POLICY: LayerPolicy = {
  ...{ id: 'zones', version: 1, layer: ZONES_URL, types: null, palettes: null, size: null },
  ...{ labelFields: null, filterFields: null, expert: true, showsProtected: [] },
};
const DOMAIN = {
  ...{ block: 'map-1', layer: 'layer-1', field: 'kind' },
  values: [
    { code: 'CODE-1', name: 'Vélos' },
    { code: 'CODE-2', name: 'Petit matériel' },
    { code: 'CODE-3', name: 'à' },
  ],
};
const STYLE = {
  ...{ block: 'map-1', layer: 'layer-1' },
  style: { id: 'zones', version: 4, name: 'Zones en bleu', layer: ZONES_URL },
};
const maps = (changes: Partial<MapsInput> = {}): MapsInput => ({
  ...{ facts: new Map([['map-1', [LAYER]]]), policies: [], protectedLayers: [], freeColors: true },
  ...{ labelFonts: ['Atelier Sans'], styles: [], domains: [], ...changes },
});
const mapPage = () => pageWith(chart('main-1'), newMapBlock('map-1', base('map-1').placement));
const mapsWith = (changes: Partial<MapsInput> = {}, request = 'montre à vélo', definition = mapPage()) =>
  contextOf(inputWith({ definition, request, maps: maps(changes) }));
const layersWith = (...given: Parameters<typeof mapsWith>) => mapsWith(...given).context.layers ?? [];
const withFacts = (...layers: Partial<LayerFacts>[]) => ({
  facts: new Map([['map-1', layers.map((one) => ({ ...LAYER, ...one }))]]),
});

test('a layer of a map, under a short key', () => {
  const known = mapsWith({ styles: [STYLE] });
  expect(errorOf(known.context)).toBeUndefined();
  expect(known.context.layers).toEqual([
    {
      ...{ key: 'l1', block: 'map-1', name: 'Zones', geometry: 'polygon' },
      fields: [
        { key: 'people', name: 'Habitants', kind: 'number' },
        { key: 'rate', name: 'Taux de réparation', kind: 'number' },
        { key: 'kind', name: 'Type d’atelier', kind: 'text' },
      ],
      types: ['single', 'categories', 'classes', 'gradient', 'size', 'color-size', 'dot-density'],
      palettes: ['sequential', 'diverging', 'series', ...HUES],
      ...{ labels: ['people', 'rate', 'kind'], filters: ['people', 'rate', 'kind'], style: null },
      ...{ styles: [{ key: 'zones@4', name: 'Zones en bleu' }], values: [] },
    },
  ]);
  expect(known.layers?.get('l1')).toEqual({ block: 'map-1', layer: 'layer-1' });
});
test('a page without a map, or whose maps are not known: nothing more than before', () => {
  const others = ACTION_NAMES.filter((name) => !(MAP_ACTION_NAMES as readonly string[]).includes(name));
  const before = contextWith({ can: others });
  for (const context of [contextWith(), contextWith({ maps: maps() })]) {
    expect(context).toEqual(before);
    expect(context).not.toHaveProperty('layers');
    expect(replyJsonSchema(context)).toEqual(replyJsonSchema(before));
  }
  expect(contextWith({ definition: mapPage() }).can).toEqual(others);
});
test('of a layer, a style, a policy and a domain, only these fields leave the browser', () => {
  const sentBy = <T>(source: T, given: (one: T) => Partial<MapsInput>, request = 'montre') =>
    sentFrom(source, (one) => inputWith({ definition: mapPage(), request, maps: maps(given(one)) }));
  const whole = { ...LAYER, visible: true, opacity: 0.5, scales: { min: 10, max: 5000 } };
  expect(sentBy<LayerFacts>(whole, (one) => withFacts(one))).toEqual([
    'fields.*.alias',
    'fields.*.kind',
    'fields.*.name',
    'geometry',
    'title',
  ]);
  expect(sentBy(STYLE, (one) => ({ styles: [one] }))).toEqual(['style.id', 'style.name', 'style.version']);
  expect(sentBy(POLICY, (one) => ({ policies: [one] }))).toEqual([]);
  // Even if the request holds the mark: a value has a name, and a code that stays here.
  expect(sentBy(DOMAIN, (one) => ({ domains: [one] }))).toEqual([]);
  expect(sentBy(DOMAIN, (one) => ({ domains: [one] }), `montre ${MARK}`)).toEqual(['values.*.name']);
});
test('of the setting of a layer, the style without its colours, its limits nor its words', () => {
  const definition = mapPage();
  const spec = {
    ...{ ...neutralSpec('classes'), field: 'rate', normalise: { by: 'field' as const, field: 'people' } },
    ...{ method: 'manual' as const, classes: 3, limits: [4217, 5217], title: MARK, unit: MARK },
    palette: { kind: 'custom' as const, colors: ['#112233'] },
  };
  const block = pageOf(definition).blocks[1] as Extract<Block, { type: 'map' }>;
  const symbol = { type: 'esriSFS' as const, style: 'esriSFSSolid' as const, color: null };
  block.layers = [
    {
      ...{ key: 'layer-1', url: ZONES_URL, added: false, visible: null, opacity: null, labels: null },
      filters: [{ field: 'kind', test: { is: 'one-of', values: [MARK] } }],
      style: { from: null, spec, renderer: { type: 'simple', symbol }, edited: false },
    },
  ];
  const { context } = mapsWith({}, 'montre', definition);
  expect(context.layers?.[0]?.style).toEqual({
    ...{ type: 'classes', field: 'rate', normalise: 'people', method: 'manual', classes: 3 },
    ...{ palette: 'custom', reversed: false, opacity: 1 },
  });
  // Those of the style first.
  expect(context.layers?.[0]?.fields.map(({ key }) => key)).toEqual(['people', 'rate', 'kind']);
  expect(isSent(context)).toBe(false);
  for (const wrong of ['112233', '4217', '5217']) expect(JSON.stringify(context)).not.toContain(wrong);
});
test('a value is found by the words of the request, whole', () => {
  const found = (request: string) => {
    const known = mapsWith({ domains: [DOMAIN] }, request);
    return known.context.layers?.[0]?.values.map(({ key, name }) => [key, name, known.values?.get(key)]);
  };
  expect(found('seulement les VELOS et le petit matériel')).toEqual([
    ['v1', 'Vélos', 'CODE-1'],
    ['v2', 'Petit matériel', 'CODE-2'],
  ]);
  expect(found('vélosolex, à petit prix')).toEqual([]);
  expect(found("vélo'); DROP TABLE")).toEqual([]);
  expect(layersWith({ domains: [{ ...DOMAIN, layer: 'layer-9' }] }, 'vélos')[0]?.values).toEqual([]);
});
test('a layer that an indicator protects is not there, even signed for its map', () => {
  const protectedLayers = [{ url: ZONES_URL, indicator: 'repairs', name: 'Réparations', threshold: 11 }];
  const signed = { ...POLICY, showsProtected: [{ indicator: 'repairs', threshold: 11 }] };
  for (const policies of [[], [signed]]) {
    const { context } = mapsWith({ protectedLayers, policies });
    expect(context.layers).toEqual([]);
    expect(errorOf(context)).toBeUndefined();
  }
  // The same layer by its other door.
  const url = ZONES_URL.replace('FeatureServer', 'MapServer');
  expect(layersWith({ protectedLayers, ...withFacts({ url }) })).toEqual([]);
});
test.each<[string, Partial<LayerFacts>]>([
  ['that could not be read', { problem: 'forbidden' }],
  ['without an address', { url: null }],
  ['that draws others', { sublayers: null }],
])('a layer %s is not there', (_, facts) => {
  expect(layersWith(withFacts(facts))).toEqual([]);
});
test('the policy of a layer: what it closes is not there', () => {
  const [layer] = layersWith({
    policies: [
      {
        ...{ ...POLICY, types: ['classes', 'size'], palettes: ['sequential'] },
        ...{ labelFields: ['kind'], filterFields: ['rate'] },
      },
    ],
  });
  expect(layer).toMatchObject({ types: ['classes', 'size'], labels: ['kind'], filters: ['rate'] });
  // « people » is in neither list.
  expect(layer?.fields.map(({ key }) => key)).toEqual(['rate', 'kind']);
  expect(layer?.palettes).toEqual(['sequential', ...HUES]);
  expect(layersWith({ labelFonts: [] })[0]?.labels).toEqual([]);
  // A closed filter has no value either.
  const policies = [{ ...POLICY, filterFields: ['rate'] }];
  expect(layersWith({ policies, domains: [DOMAIN] }, 'vélos')[0]?.values).toEqual([]);
});
test('twenty styles and twenty values at most, for all the layers together', () => {
  const layers = [{}, { key: 'layer-2', url: ZONES_URL.replace('/0', '/2') }];
  const each = <T>(make: (layer: string, i: number) => T) =>
    ['layer-1', 'layer-2'].flatMap((layer) => range(15, (i) => make(layer, i)));
  const styles = each((layer, i) => ({ ...STYLE, layer, style: { ...STYLE.style, id: `style-${i}` } }));
  const domains = ['layer-1', 'layer-2'].map((layer) => ({
    ...{ ...DOMAIN, layer },
    values: range(15, (i) => ({ code: `${layer}-${i}`, name: `vélo ${i}` })),
  }));
  const request = range(15, (i) => `vélo ${i}`).join(', ');
  const found = layersWith({ ...withFacts(...layers), styles, domains }, request);
  expect(found.map((one) => one.styles.length)).toEqual([15, 5]);
  expect(found.map((one) => one.values.length)).toEqual([15, 5]);
});
test('beside a map, 36 blocks: the chosen ones first, then the maps', () => {
  const ids = range(50, (i) => `main-${i}`);
  const map = newMapBlock('map-1', base('map-1', 'side').placement);
  const definition = pageWith(...ids.map((id) => chart(id)), map);
  const input = inputWith({ definition, selection: ['main-49'], maps: maps() });
  const { context } = contextOf(input);
  expect(errorOf(context)).toBeUndefined();
  expect(context.blocks.map(({ id }) => id).sort()).toEqual([...ids.slice(0, 34), 'main-49', 'map-1'].sort());
});
test('the fields that the request names come first, on a page that has too many', () => {
  const fields = range(60, (i) => ({ name: `f_${i}`, alias: `Champ ${i}`, kind: 'number' as const }));
  const layers = range(12, (i) => ({
    ...{ key: `layer-${i}`, url: ZONES_URL.replace('/0', `/${i}`) },
    fields: fields.map((field) => ({ ...field, name: `${field.name}_${i % 3}` })),
  }));
  const { context } = mapsWith(withFacts(...layers), 'colore selon le champ 42');
  expect(context.layers).toHaveLength(10);
  expect(context.layers?.[0]?.fields[0]?.key).toBe('f_42_0');
  expect(new Set(context.layers?.flatMap((one) => one.fields.map(({ key }) => key))).size).toBe(20);
  expect(errorOf(context)).toBeUndefined();
});
test.each(HOSTILE)('the schema accepts the hostile name of a layer %.40s', (name) => {
  const { context } = mapsWith(
    {
      ...withFacts({ title: name, fields: LAYER.fields.map((field) => ({ ...field, alias: name })) }),
      styles: [{ ...STYLE, style: { ...STYLE.style, name } }],
      domains: [{ ...DOMAIN, values: [{ code: 'x', name }] }],
    },
    name.slice(0, 1000),
  );
  expect(errorOf(context)).toBeUndefined();
});
