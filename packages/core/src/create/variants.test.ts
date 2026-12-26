import { beforeAll, expect, test } from 'vitest';
import { availableCharts, type ChartInput, chartRefusal, inputOf, prepareCharts } from '../charts/index.ts';
import { byMonth, groups, missing, resultOf } from '../charts/testing/index.ts';
import { layoutPage, type Template } from '../layout/index.ts';
import {
  type Block,
  chartKindSchema,
  type Definition,
  definitionSchema,
  FORMATS,
  type FormatId,
  type Indicator,
  pageOf,
} from '../schema/index.ts';
import { DOSSIER_TEMPLATE, MAP_TEMPLATES, TEMPLATES } from '../templates/index.ts';
import {
  asksFor,
  type Catalogue,
  type Choice,
  defaultsFor,
  requestsIn,
  settle,
  type Variant,
  variantsOf,
} from './index.ts';
import { CATALOGUE, CHOICE, dimensionOf, indicatorOf, templateOf, want } from './testing/index.ts';

beforeAll(() => prepareCharts(chartKindSchema.options));

const blocksOf = (definition: Definition) => pageOf(definition).blocks;
const anglesIn = (choice: Partial<Choice>, catalogue: Partial<Catalogue> = {}) =>
  variantsOf({ ...CHOICE, ...choice }, { ...CATALOGUE, ...catalogue }).map(({ angle }) => angle);
const indicatorsIn = (definition: Definition) =>
  new Set(requestsIn(definition).map(({ indicator }) => indicator));
const SECTOR = { level: 'sector', code: 'S1' };
const CHOICES: Choice[] = ['repairs', 'stock', 'members'].flatMap((subject) =>
  [null, SECTOR, { level: 'zone', code: 'Z1' }].map((entity) => ({ ...CHOICE, subject, entity })),
);

const WITH_DOSSIER: Catalogue = { ...CATALOGUE, templates: [...CATALOGUE.templates, DOSSIER_TEMPLATE] };
const dossierOf = (choice: Partial<Choice>, catalogue: Partial<Catalogue> = {}) =>
  variantsOf({ ...CHOICE, ...choice }, { ...WITH_DOSSIER, ...catalogue }).find(
    ({ template }) => template === DOSSIER_TEMPLATE.ref,
  )?.definition;
const partsOf = (definition: Definition) =>
  definition.pages.map(({ blocks }) =>
    blocks.map((block) => (block.type === 'text' ? block.role : block.type)),
  );

test('the document of several pages comes last, on A4 only, and changes nothing to the others', () => {
  for (const format of Object.keys(FORMATS) as FormatId[]) {
    const choice = { ...CHOICE, format };
    const usual = variantsOf(choice, CATALOGUE);
    const all = variantsOf(choice, WITH_DOSSIER);
    expect(all.slice(0, usual.length)).toEqual(usual);
    expect(all.slice(usual.length).map(({ template }) => template)).toEqual(
      format.startsWith('a4') ? ['dossier@1'] : [],
    );
  }
});
test('three pages: what matters, the detail, then the values and the method', () => {
  for (const [subjects, isTold] of [
    [CATALOGUE.subjects, false],
    [CATALOGUE.subjects.map((one) => ({ ...one, description: 'Ce que fait l’atelier.' })), true],
  ] as const) {
    const definition = dossierOf({}, { subjects: [...subjects] }) as Definition;
    expect(definitionSchema.safeParse(definition).error).toBeUndefined();
    const [first, second, third] = partsOf(definition);
    expect(first).toEqual([
      ...['title', 'subtitle', ...(isTold ? ['standfirst'] : []), 'kpi', 'kpi', 'kpi'],
      ...['chart', 'takeaways', 'summary'],
    ]);
    expect(second?.slice(0, 3)).toEqual(['title', 'subtitle', 'chart']);
    expect(second?.length).toBeGreaterThan(3);
    expect(third).toEqual(['title', 'subtitle', 'table', 'table', 'method', 'sources']);
    // Its heading is in the definition: the lists made before have none.
    const list = definition.pages[0]?.blocks.find(
      (block) => block.type === 'text' && block.role === 'summary',
    );
    expect(list).toMatchObject({
      mode: 'auto',
      text: [{ kind: 'heading', runs: [{ text: 'Dans ce document' }] }],
    });
  }
});
test('one indicator: still three pages, and a chart on the second one', () => {
  const indicators = [indicatorOf('repairs', { dimensions: [dimensionOf('kind')] })];
  const definition = dossierOf({}, { indicators }) as Definition;
  expect(partsOf(definition).map((parts) => parts.filter((one) => one === 'chart').length)).toEqual([
    0, 1, 0,
  ]);
  expect(partsOf(definition)[2]).toContain('table');
});
test('sixteen requests in all, the values of the last page being those of the charts', () => {
  for (const choice of CHOICES) {
    const { format: _, ...rest } = choice;
    expect(asksFor(rest, WITH_DOSSIER).length).toBeLessThanOrEqual(16);
  }
  const definition = dossierOf({}) as Definition;
  const withData = definition.pages.flatMap(({ blocks }) => blocks).filter((block) => 'data' in block);
  expect(withData.length - requestsIn(definition).length).toBe(2);
});
test('it is settled on every page', () => {
  const variant = variantsOf(CHOICE, WITH_DOSSIER).at(-1) as Variant;
  // No answer: what is optional goes away, on the other pages too.
  const settled = partsOf(settle(variant, new Map()));
  expect(settled).toEqual([
    ['title', 'subtitle', 'kpi', 'takeaways', 'summary'],
    ['title', 'subtitle', 'chart'],
    ['title', 'subtitle', 'table', 'method', 'sources'],
  ]);
});

test('the three variants tell three different things', () => {
  const variants = variantsOf(CHOICE, CATALOGUE);
  expect(variants).toHaveLength(3);
  expect(new Set(variants.map(({ angle }) => angle)).size).toBe(3);
  for (const { definition } of variants) expect(definitionSchema.safeParse(definition).success).toBe(true);
});
test('the format does not change what is asked', () => {
  const { format: _, ...rest } = CHOICE;
  const asked = new Set(asksFor(rest, CATALOGUE).map((request) => JSON.stringify(request)));
  for (const format of Object.keys(FORMATS) as FormatId[])
    for (const { definition } of variantsOf({ ...rest, format }, CATALOGUE))
      for (const request of requestsIn(definition)) expect(asked).toContain(JSON.stringify(request));
});

test('every variant of every choice is whole', () => {
  for (const choice of CHOICES) {
    const variants = variantsOf(choice, CATALOGUE);
    expect(variants.length).toBeGreaterThan(0);
    for (const { definition, wants, template } of variants) {
      expect(definitionSchema.safeParse(definition).success).toBe(true);
      const { subject, entity, period, format } = definition.parameters;
      expect({ subject, entity, period, format }).toEqual(choice);
      expect(definition.template.ref).toBe(template);
      const blocks = blocksOf(definition);
      expect(blocks.every(({ mode }) => mode === 'auto')).toBe(true);
      expect(blocks.filter((block) => block.type === 'text' && block.role === 'sources')).toHaveLength(1);
      const inHero = ({ type, placement }: Block) =>
        type === 'kpi' && placement.mode === 'grid' && placement.slot === 'hero';
      expect(blocks.filter(inHero)).toHaveLength(1);
      expect(blocks.filter((block) => 'data' in block).map(({ id }) => id)).toEqual(Object.keys(wants));
    }
  }
});

test('the first indicator is the hero, with its version', () => {
  for (const { definition } of variantsOf(CHOICE, CATALOGUE))
    expect(requestsIn(definition)[0]?.indicator).toBe('repairs@2');
});

test('identifiers come from the slot and the rank', () => {
  const ids = blocksOf((variantsOf(CHOICE, CATALOGUE)[0] as Variant).definition).map(({ id }) => id);
  expect(ids).toEqual(['banner-1', 'banner-2', 'hero-1', 'main-1', 'main-2', 'side-1', 'side-2', 'footer-1']);
});

test('without a date, no change', () => {
  const angles = anglesIn({ subject: 'stock' });
  expect(angles).not.toContain('change');
  expect(angles.length).toBeGreaterThan(0);
});
test('one indicator without a dimension: one figure', () => {
  expect(anglesIn({ subject: 'members' })).toEqual(['figure']);
  // Without a direction, no angle but the overview: it is shown even if its chart cannot be.
  const members = indicatorOf('members', { subject: 'members' });
  expect(anglesIn({ subject: 'members' }, { indicators: [members] })).toEqual(['overview']);
});
test('nothing to show', () => {
  expect(anglesIn({ subject: 'unknown' })).toEqual([]);
  expect(anglesIn({}, { indicators: [] })).toEqual([]);
  expect(anglesIn({}, { templates: [] })).toEqual([]);
  // Its subject was retired.
  expect(anglesIn({}, { subjects: [] })).toEqual([]);
});

test('fifteen indicators: a bounded number of requests', () => {
  const indicators = Array.from({ length: 15 }, (_, i) => ({
    ...(CATALOGUE.indicators[i % 7] as Indicator),
    id: `i${i}`,
  }));
  // Each with a question of its own, and as many blocks as it is given.
  const questions = {
    overview: 'what-share',
    change: 'over-time',
    comparison: 'against',
    portrait: 'who-leads',
  } as const;
  const templates = (['overview', 'change', 'comparison', 'portrait'] as const).map((angle) =>
    templateOf(angle, [
      ...[want('hero', 'figure'), want('side', 'figure', { count: 20 })],
      ...(['how-spread', questions[angle]] as const).map((question) =>
        want('main', 'chart', { question, count: 9 }),
      ),
    ]),
  );
  for (const entity of [null, SECTOR]) {
    const variants = variantsOf({ ...CHOICE, entity }, { ...CATALOGUE, indicators, templates });
    expect(variants).toHaveLength(3);
    for (const { definition } of variants) {
      expect(requestsIn(definition).length).toBeLessThanOrEqual(8);
      expect(indicatorsIn(definition).size).toBeLessThanOrEqual(6);
      // The required ones go before the many optional ones.
      expect(blocksOf(definition).filter(({ type }) => type === 'chart').length).toBeGreaterThanOrEqual(2);
    }
    expect(
      asksFor({ ...CHOICE, entity }, { ...CATALOGUE, indicators, templates }).length,
    ).toBeLessThanOrEqual(16);
  }
});

test('the figures are asked first, and nothing twice', () => {
  const asks = asksFor(CHOICE, CATALOGUE);
  const figures = asks.map(({ groupBy }) => groupBy.kind === 'none');
  expect(figures.lastIndexOf(true)).toBeLessThan(figures.indexOf(false));
  expect(new Set(asks.map((ask) => JSON.stringify(ask))).size).toBe(asks.length);
});

test('the same inputs give the same bytes, and the inputs stay as they are', () => {
  const { templates, ...rest } = CATALOGUE;
  const before = JSON.stringify([CHOICE, rest]);
  const variants = variantsOf(CHOICE, CATALOGUE);
  expect(JSON.stringify(variantsOf(structuredClone(CHOICE), { ...structuredClone(rest), templates }))).toBe(
    JSON.stringify(variants),
  );
  expect(JSON.stringify([CHOICE, rest])).toBe(before);
  // Recipes change a definition in place.
  expect(variants[0]?.definition.parameters.period).not.toBe(CHOICE.period);
});

test('eight formats, the same indicators', () => {
  const of = (format: FormatId) =>
    variantsOf({ ...CHOICE, format }, CATALOGUE).map(({ definition }) => [...indicatorsIn(definition)]);
  for (const format of Object.keys(FORMATS) as FormatId[]) expect(of(format)).toEqual(of('a4-portrait'));
});
test('a slot that the format does not have gets nothing, but the sources stay', () => {
  const none = { col: 0, row: 0, cols: 0, rows: 0 };
  const short = (template: Template): Template => ({
    ...template,
    slots: (format) => ({
      ...template.slots(format),
      ...(format === 'story' ? { side: none, footer: none } : {}),
    }),
  });
  const templates = CATALOGUE.templates.map(short);
  const catalogue = { ...CATALOGUE, templates };
  const asked = asksFor(CHOICE, catalogue).map((request) => JSON.stringify(request));
  for (const { definition, wants } of variantsOf({ ...CHOICE, format: 'story' }, catalogue)) {
    const blocks = blocksOf(definition);
    const slots = blocks.map(({ placement }) => placement.mode === 'grid' && placement.slot);
    expect(slots).not.toContain('side');
    expect(slots).not.toContain('footer');
    expect(blocks.at(-1)).toMatchObject({ role: 'sources', placement: { slot: 'main' } });
    expect(Object.keys(wants).filter((id) => id.startsWith('side'))).toEqual([]);
    for (const request of requestsIn(definition)) expect(asked).toContain(JSON.stringify(request));
  }
});

test('a retired indicator is not in the catalogue, and never offered', () => {
  const indicators = CATALOGUE.indicators.filter(({ id }) => id !== 'delay');
  expect(JSON.stringify(variantsOf(CHOICE, CATALOGUE))).toContain('delay@2');
  expect(JSON.stringify(variantsOf(CHOICE, { ...CATALOGUE, indicators }))).not.toContain('delay@');
});

test('the entity stands out among its peers', () => {
  const variants = variantsOf({ ...CHOICE, entity: SECTOR }, CATALOGUE);
  const charts = variants
    .flatMap(({ definition }) => blocksOf(definition))
    .filter((block) => block.type === 'chart');
  const peers = charts.filter(({ data }) => data.from === 'catalogue' && data.request.entity === null);
  expect(peers.length).toBeGreaterThan(0);
  for (const { options } of peers) expect(options.highlight).toBe('S1');
  for (const chart of charts.filter((one) => !peers.includes(one)))
    expect(chart.options.highlight).toBeNull();
});

const only = (wants: Template['wants'], choice: Partial<Choice> = {}, changes = {}) =>
  variantsOf(
    { ...CHOICE, ...choice },
    { ...CATALOGUE, templates: [templateOf('overview', [...wants])], ...changes },
  );
const first = (...args: Parameters<typeof only>) => only(...args)[0] as Variant;
const dataOf = (definition: Definition) => blocksOf(definition).filter((block) => 'data' in block);

test('the content of each want', () => {
  const variant = first([
    ...[want('side', 'pictogram'), want('side', 'image'), want('side', 'image', { optional: true })],
    ...[want('side', 'note'), want('main', 'table'), want('hero', 'figure', { count: 4 })],
  ]);
  expect(definitionSchema.safeParse(variant.definition).success).toBe(true);
  const [pictogram, image, note] = blocksOf(variant.definition).slice(2);
  expect(pictogram).toMatchObject({ icon: 'wrench', alt: 'Indicateur repairs' });
  expect(image).toMatchObject({ type: 'image', asset: null });
  expect(JSON.stringify(note)).toContain('Ce que compte repairs.');
  // One figure in the hero, whatever is asked.
  expect(dataOf(variant.definition).map(({ type }) => type)).toEqual(['table', 'kpi']);
});
test('the icon of the subject, or none', () => {
  const pictogram = want('side', 'pictogram', { optional: true });
  const [subject] = CATALOGUE.subjects;
  const indicators = [indicatorOf('a')];
  const icons = (icon: string | null) =>
    blocksOf(
      first([want('hero', 'figure'), pictogram], {}, { indicators, subjects: [{ ...subject, icon }] })
        .definition,
    ).filter(({ type }) => type === 'pictogram');
  expect(icons('tools')).toMatchObject([{ icon: 'tools', alt: 'Réparations' }]);
  expect(icons(null)).toEqual([]);
});
test('a required chart that cannot be asked for is a figure; a map is sorted bars', () => {
  const stock = first([want('hero', 'figure'), want('main', 'chart', { question: 'over-time' })], {
    subject: 'stock',
  });
  expect(dataOf(stock.definition).map(({ type }) => type)).toEqual(['kpi', 'kpi']);
  const indicators = CATALOGUE.indicators.filter(({ id }) => id === 'items');
  const map = first([want('main', 'map')], { subject: 'stock' }, { indicators });
  expect(dataOf(map.definition)).toMatchObject([{ kind: 'bar' }]);
});
test('sources are added to a template without them', () => {
  const [template] = CATALOGUE.templates as [Template];
  const wants = template.wants.filter(({ block }) => block !== 'sources');
  const [variant] = variantsOf(CHOICE, { ...CATALOGUE, templates: [{ ...template, wants }] });
  expect(blocksOf((variant as Variant).definition).at(-1)).toMatchObject({ id: 'footer-1', role: 'sources' });
});

const share = (optional: boolean) => first([want('main', 'chart', { question: 'what-share', optional })]);
const settled = (variant: Variant, input: ChartInput | null) =>
  dataOf(settle(variant, new Map(input ? [['main-1', input]] : [])));

test('nine categories: never a donut', () => {
  for (const count of [6, 9]) {
    const values = Array.from({ length: count }, (_, i) => 20 - i);
    const input = inputOf(resultOf({ points: groups(...values), total: values.reduce((a, b) => a + b) }));
    const [block] = settled(share(false), input);
    expect(block).toMatchObject({ type: 'chart' });
    expect(['donut', 'waffle', 'pictograms']).not.toContain(block?.type === 'chart' && block.kind);
    expect(block?.type === 'chart' && chartRefusal(block.kind, input)).toBeNull();
  }
  expect(settled(share(false), inputOf(resultOf({ points: groups(60, 40), total: 100 })))).toMatchObject([
    { kind: 'donut' },
  ]);
});
test('wholly masked: gone if optional, else a protected figure', () => {
  const input = inputOf(resultOf({ points: [], total: null, totalMasked: true }));
  expect(settled(share(true), input)).toEqual([]);
  expect(settled(share(false), input)).toMatchObject([{ id: 'main-1', type: 'kpi', kind: 'figure' }]);
});
test('without an answer, or with a single group', () => {
  expect(settled(share(true), null)).toEqual([]);
  expect(settled(share(false), null)).toMatchObject([{ type: 'chart' }]);
  const alone = inputOf(resultOf({ points: groups(12), total: 12 }));
  expect(settled(share(true), alone)).toEqual([]);
  expect(settled(share(false), alone)).toMatchObject([{ type: 'kpi' }]);
});
test('figures, tables and curves', () => {
  const variant = first([
    ...[want('main', 'figure'), want('main', 'figure', { optional: true })],
    ...[
      want('main', 'table'),
      want('main', 'table', { optional: true }),
      want('main', 'chart', { question: 'over-time' }),
    ],
  ]);
  const empty = inputOf(resultOf({ points: [], total: null }));
  const full = inputOf(resultOf());
  const all = (input: ChartInput) => new Map([1, 2, 3, 4, 5].map((i) => [`main-${i}`, input]));
  const typesOf = (input: ChartInput) =>
    dataOf(settle(variant, all(input))).map(({ id, type }) => `${id} ${type}`);
  // The first figure is not written twice, and the curve has a period of its own.
  expect(typesOf(empty)).toEqual(['main-1 kpi', 'main-3 table', 'main-5 chart']);
  expect(typesOf(full)).toEqual(['main-1 kpi', 'main-2 kpi', 'main-3 table', 'main-4 table', 'main-5 chart']);
  const curve = dataOf(settle(variant, all(inputOf(byMonth([3, 4, 5]))))).at(-1);
  expect(curve).toMatchObject({ kind: 'line' });
});
test('a single place among others is drawn in a form that its data allow', () => {
  const variant = first([want('hero', 'figure'), want('main', 'chart', { question: 'against' })], {
    entity: SECTOR,
  });
  const input = inputOf(resultOf({ points: groups(240), total: 240 }));
  // As when the forms were not loaded yet: this one needs a comparison.
  for (const block of blocksOf(variant.definition)) if (block.type === 'chart') block.kind = 'grouped-bar';
  expect(chartRefusal('grouped-bar', input)).not.toBeNull();
  const chart = settled(variant, input).at(-1);
  expect(chart).toMatchObject({ type: 'chart' });
  expect(chart?.type === 'chart' && chartRefusal(chart.kind, input)).toBeNull();
});
test('a map without contours does not repeat the bars beside it', () => {
  const variant = first([
    want('hero', 'figure'),
    want('main', 'chart', { question: 'against' }),
    want('side', 'map', { question: 'where', optional: true }),
  ]);
  const input = inputOf(resultOf());
  expect(dataOf(variant.definition).map(({ id }) => id)).toEqual(['hero-1', 'main-1', 'side-1']);
  const definition = settle(variant, new Map(['hero-1', 'main-1', 'side-1'].map((id) => [id, input])));
  expect(dataOf(definition).map(({ id }) => id)).toEqual(['hero-1', 'main-1']);
  // Alone, it stays.
  const alone = first([want('hero', 'figure'), want('side', 'map', { question: 'where', optional: true })]);
  expect(dataOf(settle(alone, new Map([['side-1', input]]))).at(-1)).toMatchObject({ id: 'side-1' });
});
test('settling changes neither the variant nor its requests, and the page stays valid', () => {
  for (const choice of CHOICES)
    for (const variant of variantsOf(choice, CATALOGUE)) {
      const before = JSON.stringify(variant);
      const asked = requestsIn(variant.definition).map((request) => JSON.stringify(request));
      for (const result of [resultOf(), resultOf({ points: [], total: null }), byMonth([1, 2])]) {
        const results = new Map(Object.keys(variant.wants).map((id) => [id, inputOf(result)]));
        const definition = settle(variant, results);
        expect(definitionSchema.safeParse(definition).success).toBe(true);
        for (const request of requestsIn(definition)) expect(asked).toContain(JSON.stringify(request));
        for (const block of blocksOf(definition)) {
          if (block.type !== 'chart' || block.data.from !== 'catalogue') continue;
          if (chartRefusal(block.kind, inputOf(result)) === null) continue;
          // Only a required one, whose total would be that of another place or period, or is already there.
          const { entity, period, indicator } = block.data.request;
          const isThere = blocksOf(definition).some(
            (one) =>
              one.type === 'kpi' && one.data.from === 'catalogue' && one.data.request.indicator === indicator,
          );
          expect(variant.wants[block.id]?.optional).toBe(false);
          expect(entity === null || period !== undefined || isThere).toBe(true);
        }
      }
      expect(JSON.stringify(variant)).toBe(before);
    }
});
test('only forms that are loaded', () => {
  for (const { definition } of variantsOf(CHOICE, CATALOGUE))
    for (const block of blocksOf(definition))
      if (block.type === 'chart') expect(availableCharts()).toContain(block.kind);
});

test('the last whole period of the first indicator', () => {
  const finest = (unit: 'day' | 'month' | 'quarter' | 'year') =>
    defaultsFor(
      'repairs',
      {
        ...CATALOGUE,
        indicators: [indicatorOf('a', { date: { field: 'day', precision: 'day', finest: unit } })],
      },
      '2026-03-10',
    ).period;
  expect(finest('day')).toEqual({ kind: 'last-complete', unit: 'month' });
  expect(finest('month')).toEqual({ kind: 'last-complete', unit: 'month' });
  expect(finest('quarter')).toEqual({ kind: 'last-complete', unit: 'quarter' });
  expect(finest('year')).toEqual({ kind: 'last-complete', unit: 'year' });
  expect(defaultsFor('members', CATALOGUE, '2026-03-10')).toEqual({
    subject: 'members',
    entity: null,
    period: { kind: 'last-complete', unit: 'year' },
  });
  for (const { id } of CATALOGUE.subjects)
    expect(
      variantsOf({ ...defaultsFor(id, CATALOGUE, '2026-03-10'), format: 'square' }, CATALOGUE),
    ).not.toEqual([]);
});

test.each([
  ['of all the places', 'who-leads', { entity: SECTOR }, 'entity'],
  ['of another period', 'over-time', {}, 'period'],
] as const)('a chart does not become a figure %s', (_, question, choice, own) => {
  const variant = first([want('hero', 'figure'), want('main', 'chart', { question })], choice);
  expect(requestsIn(variant.definition)[1]).toHaveProperty(own);
  for (const result of [
    resultOf({ points: groups(240), total: 240 }),
    resultOf({ points: [missing('a'), missing('b')], total: 240 }),
  ])
    expect(settled(variant, inputOf(result)).at(-1)).toMatchObject({ id: 'main-1', type: 'chart' });
});

test('a masked result has no map, not even that of a place', () => {
  const variant = first([want('main', 'map', { optional: true })], { entity: SECTOR });
  const rings: [number, number][][] = [
    [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ],
  ];
  const zones = ['S1', 'S2'].map((code) => ({ code, name: code, rings }));
  const options = { ...inputOf(resultOf()).options, highlight: 'S1' };
  const input = inputOf(resultOf({ points: [], total: null, totalMasked: true }), {
    ...{ shapes: { zoning: 'sector', zones }, options },
  });
  expect(settled(variant, input)).toEqual([]);
});

test('a locked block stays as it is', () => {
  const variant = share(true);
  for (const block of blocksOf(variant.definition)) block.mode = 'locked';
  expect(settled(variant, null)).toHaveLength(1);
  const input = inputOf(resultOf({ points: groups(60, 40), total: 100 }));
  expect(settled(variant, input)).toEqual(dataOf(variant.definition));
});

const anglesWith = (
  wants: Partial<Record<'change' | 'comparison' | 'overview' | 'figure', Template['wants']>>,
) =>
  anglesIn(
    {},
    { templates: Object.entries(wants).map(([angle, own]) => templateOf(angle as 'change', [...own])) },
  );
test('never two pages with the same data, nor one inside another', () => {
  const hero = want('hero', 'figure');
  const curve = want('main', 'chart', { question: 'over-time' });
  const parts = want('main', 'chart', { question: 'what-share' });
  expect(anglesWith({ change: [hero, curve], comparison: [curve, hero] })).toEqual(['change']);
  expect(anglesWith({ change: [hero, curve, parts], comparison: [hero, parts] })).toEqual(['change']);
  expect(anglesWith({ change: [hero, curve], comparison: [hero, curve, parts] })).toEqual([
    'change',
    'comparison',
  ]);
  // A single figure is another page, but not twice.
  expect(anglesWith({ change: [hero, curve], figure: [hero] })).toEqual(['change', 'figure']);
  expect(anglesWith({ change: [hero], figure: [hero] })).toEqual(['change']);
});

test('with a threshold, a document has one grouping, two conditions, and nothing of its own', () => {
  const protectedOnes = CATALOGUE.indicators.map((one, i) => ({
    ...{ ...one, disclosureThreshold: 5 },
    ...(i % 2 === 0 && { where: `kind = ${i}` }),
  }));
  const layerOf = new Map(
    protectedOnes.map(({ id, version, source }) => [`${id}@${version}`, source.layerUrl]),
  );
  const year = { kind: 'last-complete', unit: 'year' } as const;
  let charts = 0;
  let dossiers = 0;
  for (const choice of CHOICES.flatMap((one) => [one, { ...one, period: year }]))
    for (const { definition } of variantsOf(choice, { ...WITH_DOSSIER, indicators: protectedOnes })) {
      dossiers += Number(definition.pages.length > 1);
      const groups = new Map<string, Set<string>>();
      const conditions = new Map<string, Set<string>>();
      for (const request of requestsIn(definition)) {
        expect(request).toMatchObject({ splitBy: null, reference: null });
        expect(request).not.toHaveProperty('period');
        expect(request).not.toHaveProperty('entity');
        const layer = layerOf.get(request.indicator) as string;
        const { measure, where } =
          protectedOnes.find(({ id }) => request.indicator.startsWith(`${id}@`)) ?? {};
        const field = measure && 'field' in measure ? measure.field : '';
        const add = (all: Map<string, Set<string>>, one: string) =>
          all.set(layer, new Set([...(all.get(layer) ?? []), one]));
        if (where || field) add(conditions, `${where} ${field}`);
        if (request.groupBy.kind === 'none') continue;
        charts++;
        add(groups, JSON.stringify({ ...request.groupBy, limit: 0 }));
      }
      for (const { size } of groups.values()) expect(size).toBe(1);
      for (const { size } of conditions.values()) expect(size).toBeLessThanOrEqual(2);
    }
  expect(charts).toBeGreaterThan(0);
  expect(dossiers).toBeGreaterThan(0);
});
test('a chart that has nothing to draw does not repeat the figure beside it', () => {
  const variant = first([want('hero', 'figure'), want('main', 'chart', { question: 'what-share' })]);
  const hidden = inputOf(resultOf({ points: [missing('a'), missing('b')], total: 12 }));
  expect(settled(variant, hidden).map(({ type }) => type)).toEqual(['kpi', 'chart']);
});
test('a page about change always has its curve, which a threshold refuses over a single month', () => {
  const month = { kind: 'last-complete', unit: 'month' } as const;
  const curves = [null, 5].flatMap((disclosureThreshold) => {
    const indicators = CATALOGUE.indicators.map((one) => ({ ...one, disclosureThreshold }));
    return CHOICES.flatMap((choice) =>
      variantsOf({ ...choice, period: month }, { ...CATALOGUE, indicators })
        .filter(({ angle }) => angle === 'change')
        .map(({ definition }) => requestsIn(definition).some(({ groupBy }) => groupBy.kind === 'time')),
    );
  });
  expect(new Set(curves)).toEqual(new Set([true]));
});

const WEBMAP = 'a'.repeat(32);
const WITH_MAPS = { ...CATALOGUE, templates: [...TEMPLATES, ...MAP_TEMPLATES] };
test('without a web map, the pages are those of before: no map of the Portal, no new template', () => {
  const before = { ...CATALOGUE, templates: TEMPLATES };
  for (const choice of CHOICES) {
    const variants = variantsOf({ ...choice, webmap: null }, before);
    expect(variants).toEqual(variantsOf(choice, before));
    for (const { definition } of variants) {
      expect(definition.template.ref).toMatch(/@1$/);
      expect(blocksOf(definition).filter(({ type }) => type === 'map')).toEqual([]);
    }
  }
});
test('with a web map, it takes the place of the map, on the entity, with 60 mm each way', () => {
  const least = { width: Infinity, height: Infinity };
  const shown = new Set<string>();
  // The other way round, the first one has a reference: it is compared.
  const all = [WITH_MAPS, { ...WITH_MAPS, indicators: CATALOGUE.indicators.toReversed() }];
  for (const [choice, catalogue] of CHOICES.flatMap((choice) => all.map((one) => [choice, one] as const)))
    for (const format of Object.keys(FORMATS) as FormatId[]) {
      const variants = variantsOf({ ...choice, format, webmap: WEBMAP }, catalogue);
      expect(variants[0]?.angle).toBe('place');
      expect(variants.length).toBeLessThanOrEqual(3);
      for (const { definition, template: ref } of variants) {
        expect(definitionSchema.safeParse(definition).success).toBe(true);
        const maps = blocksOf(definition).filter(({ type }) => type === 'map');
        const template = WITH_MAPS.templates.find((one) => one.ref === ref) as Template;
        if (!template.wants.some(({ block }) => block === 'map')) {
          expect(maps).toEqual([]);
          continue;
        }
        expect(maps).toMatchObject([{ webmap: WEBMAP, extent: 'auto' }]);
        shown.add(ref);
        for (const density of ['auto', 'airy', 'standard', 'dense'] as const)
          for (const words of [0, 12, 40]) {
            const need = ({ type }: Block) => (type === 'text' ? words : 0);
            const { rects } = layoutPage(pageOf(definition), template, format, density, need);
            const { width, height } = rects[maps[0]?.id ?? ''] ?? { width: 0, height: 0 };
            least.width = Math.min(least.width, width);
            least.height = Math.min(least.height, height);
          }
      }
    }
  expect([...shown].toSorted()).toEqual(['comparison@2', 'map@1', 'overview@2', 'portrait@1', 'ranking@2']);
  expect(least.width).toBeGreaterThanOrEqual(60);
  expect(least.height).toBeGreaterThanOrEqual(60);
});
