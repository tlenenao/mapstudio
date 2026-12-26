import { expect, test } from 'vitest';
import { requestsIn, settle, variantsOf } from '../create/index.ts';
import { CATALOGUE, CHOICE, indicatorOf } from '../create/testing/index.ts';
import {
  type Block,
  type BlockOf,
  type Definition,
  neutralOptions,
  neutralRequest,
  pageOf,
  parseDefinition,
  type RichText,
} from '../schema/index.ts';
import { ownData } from '../schema/testing/own.ts';
import { neutralLayer, neutralSpec, newMapBlock } from '../style/index.ts';
import { type Answers, fromModel, type ModelAsk, missingIn, modelOf, updatedFrom } from './model.ts';

const ALL: ModelAsk[] = ['entity', 'period', 'layers'];
const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const words = (text: string): RichText => [{ kind: 'body', align: 'left', runs: [{ text }] }];
const base = (id: string) => ({ id, mode: 'locked', alt: 'Baisse à 86421', group: null, placement }) as const;
const ask = (indicator: string, changes = {}) => ({
  from: 'catalogue' as const,
  request: {
    ...{ indicator, groupBy: { kind: 'none' as const }, compare: 'none' as const },
    ...neutralRequest(),
    ...changes,
  },
});
const symbol = {
  ...{ type: 'esriSFS' as const, style: 'esriSFSSolid' as const },
  color: [1, 2, 3, 255] as [number, number, number, number],
};
const label = (expression: string) => ({
  text: { from: 'arcade' as const, expression },
  ...{ font: 'Noto Sans', bold: false, size: 9, color: '#112233', halo: null, placement: 'auto' as const },
  ...{ scales: { min: null, max: null }, once: true },
});
const layerUrl = 'https://portal.example/server/rest/services/repairs/FeatureServer/0';
const styled = (key: string, spec: object | null) => ({
  ...neutralLayer(key, layerUrl),
  style: {
    ...{ from: null, edited: true },
    spec: spec && { ...neutralSpec('classes'), field: 'delay', ...spec },
    renderer: {
      type: 'classBreaks' as const,
      field: 'delay',
      minValue: 86421,
      classBreakInfos: [{ classMaxValue: 97531, label: 'De 86421 à 97531', symbol }],
    },
  },
});

/** Every place where a page may hold a value of the data. */
function full(): Definition {
  const text = (id: string, role: 'title' | 'body' | 'sources', said: string): Block => ({
    ...{ ...base(id), type: 'text', role, text: words(said) },
  });
  const map: BlockOf<'map'> = {
    ...newMapBlock('map', placement),
    alt: '86421 réparations',
    layers: [
      styled('spec', { method: 'manual', classes: 2, limits: [86421], breaks: 'fixed', title: 'Délai' }),
      { ...styled('expert', null), labels: label('IIf($feature.delay > 86421, "Retard", "")') },
      {
        ...neutralLayer('filters', layerUrl),
        labels: label('$feature.name'),
        filters: [
          { field: 'kind', test: { is: 'one-of', values: ['secret-86421'] } },
          { field: 'delay', test: { is: 'between', from: 86421, to: null } },
          { field: 'zone', test: { is: 'entity' } },
          { field: 'day', test: { is: 'period', period: { kind: 'year', year: 2024 } } },
        ],
      },
    ],
  };
  const [variant] = variantsOf(CHOICE, CATALOGUE);
  const start = variant?.definition as Definition;
  return parseDefinition({
    ...start,
    title: { mode: 'auto', text: '86421 réparations en Zone A' },
    parameters: {
      ...start.parameters,
      entity: { level: 'zone', code: 'Z-86421' },
      period: { kind: 'year', year: 2024 },
    },
    tables: [
      {
        ...{ id: 'typed', name: 'Stock', source: 'Relevé 86421', date: '2024-06-30' },
        columns: [
          { name: 'Rayon', kind: 'text' },
          { name: 'Pièces', kind: 'number' },
        ],
        rows: [
          ['Freins 13579', 24680],
          ['Pneus', 86421],
        ],
      },
    ],
    pages: [
      {
        id: 'page-1',
        grid: null,
        blocks: [
          text('title', 'title', 'Déjà 86421 réparations'),
          text('sources', 'sources', 'Relevé 86421'),
          text('body', 'body', 'Comment lire la page'),
          {
            ...{ ...base('kpi'), type: 'kpi', kind: 'gauge', label: 'Sur 86421', data: ask('repairs@2') },
            target: { value: 97531, label: 'Objectif' },
          },
          {
            ...{ ...base('peers'), type: 'chart', kind: 'bar', title: 'Par zone' },
            data: ask('repairs@2', {
              ...{ groupBy: { kind: 'dimension', dimension: 'sector', limit: 10 }, entity: null },
              with: ['delay@2'],
            }),
            options: {
              ...neutralOptions(),
              highlight: 'Z-86421',
              target: { value: 97531, label: 'Objectif' },
              annotations: [
                { kind: 'line', at: 'mean', label: 'Moyenne : 86421' },
                { kind: 'line', at: 86421, label: 'Seuil' },
                { kind: 'band', at: 'previous', label: 'Avant' },
                { kind: 'band', at: { from: 86421, to: 97531 }, label: 'Norme' },
                { kind: 'event', key: '2024', label: 'Ouverture' },
                { kind: 'callout', key: 'Z-86421', label: 'Le plus haut' },
              ],
            },
          },
          {
            ...{ ...base('curve'), type: 'chart', kind: 'line', title: null, options: neutralOptions() },
            data: ask('repairs@2', {
              groupBy: { kind: 'time', unit: 'year' },
              period: { kind: 'between', from: '2020-01-01', to: '2024-12-31' },
            }),
          },
          {
            ...{ ...base('rows'), type: 'table', title: '86421 pièces' },
            data: { from: 'table', table: 'typed', columns: [0, 1] },
            decor: { bars: false, arrows: false, heat: false, sparkline: false },
          },
          map,
        ],
      },
    ],
  });
}
const blockOf = <T extends Block['type']>(definition: Definition, id: string) =>
  pageOf(definition).blocks.find((block) => block.id === id) as BlockOf<T>;
const answers = (changes: Partial<Answers> = {}): Answers => ({
  ...{ entity: { level: 'zone', code: 'Z-86421' }, period: { kind: 'year', year: 2024 }, layers: {} },
  ...changes,
});

test('no value of the page is left in its model, which is still a valid page', () => {
  const definition = full();
  const model = modelOf(definition, ALL);
  expect(parseDefinition(model)).toEqual(model);
  expect(JSON.stringify(model)).not.toMatch(/86421|97531|13579|24680|2024|Freins|Pneus|Relevé|Retard/);
  expect(model.parameters).toMatchObject({ entity: null, period: { kind: 'last-complete', unit: 'year' } });
  expect(model.tables).toMatchObject([
    { id: 'typed', columns: definition.tables[0]?.columns, rows: [], source: 'À compléter' },
  ]);
  // The page itself has not moved.
  expect(definition).toEqual(full());
});
test('what the author wrote stays, but for the texts that the data write', () => {
  const model = modelOf(full(), ALL);
  expect(blockOf<'text'>(model, 'title')).toMatchObject({ mode: 'auto', text: [], alt: null, group: null });
  expect(blockOf<'text'>(model, 'sources')).toMatchObject({ mode: 'auto', text: [] });
  expect(blockOf<'text'>(model, 'body')).toMatchObject({
    mode: 'locked',
    text: words('Comment lire la page'),
  });
  expect(blockOf<'chart'>(model, 'peers')).toMatchObject({
    title: 'Par zone',
    options: {
      annotations: [
        { kind: 'line', at: 'mean', label: '' },
        { kind: 'band', at: 'previous', label: 'Avant' },
      ],
    },
  });
  expect(blockOf<'kpi'>(model, 'kpi')).toMatchObject({ label: null, target: null });
});
test('the text of an image goes as any other when it has a figure, and a code to scan goes whole', () => {
  const definition = full();
  const crop = { x: 0, y: 0, width: 1, height: 1 };
  pageOf(definition).blocks.push(
    { ...base('image'), type: 'image', asset: null, crop, tone: 'original' },
    { ...base('icon'), type: 'pictogram', icon: 'wrench', tint: 'text' },
    {
      ...base('shape'),
      alt: 'Un cadre',
      type: 'shape',
      shape: 'frame',
      paint: { kind: 'solid', color: null },
    },
    { ...base('qr'), type: 'qr', url: 'https://portal.example/?zone=86421' },
  );
  const model = modelOf(definition, ALL);
  expect(JSON.stringify(model)).not.toMatch(/86421/);
  expect(['image', 'icon', 'shape'].map((id) => blockOf(model, id).alt)).toEqual([null, null, 'Un cadre']);
  // It leads to one content, and the schema has no code without an address.
  expect(blockOf(model, 'qr')).toBeUndefined();
});
test('a remark in a formula is not kept', () => {
  const definition = full();
  const [layer] = blockOf<'map'>(definition, 'map').layers.slice(-1);
  const said = (expression: string) => {
    Object.assign(layer as object, { labels: label(expression) });
    return blockOf<'map'>(modelOf(definition, ALL), 'map').layers.at(-1)?.labels;
  };
  expect(said('$feature.name // Atelier Cobalt')).toBeNull();
  expect(said('$feature.name /* Atelier Cobalt */')).toBeNull();
  expect(said('$feature.done / $feature.total')).toEqual(label('$feature.done / $feature.total'));
});
test('a title written by hand stays, unless it has a figure', () => {
  const titled = (text: string) => modelOf({ ...full(), title: { mode: 'locked', text } }, ALL).title;
  expect(titled('Fiche de zone')).toEqual({ mode: 'locked', text: 'Fiche de zone' });
  expect(titled('86421 réparations')).toEqual({ mode: 'auto', text: 'Sans titre' });
});
test('a style keeps what its author chose, never the limits read in the data', () => {
  const [spec, expert, filters] = blockOf<'map'>(modelOf(full(), ALL), 'map').layers;
  expect(spec?.style).toMatchObject({
    spec: { type: 'classes', field: 'delay', method: 'natural-breaks', limits: null, breaks: 'recompute' },
    renderer: { type: 'simple', symbol },
  });
  expect(spec?.style?.spec?.title).toBe('Délai');
  expect(expert).toMatchObject({ style: null, labels: null });
  expect(filters?.labels).toEqual(label('$feature.name'));
  // A filter by a value would name one; those of the page follow it.
  expect(filters?.filters).toEqual([
    { field: 'zone', test: { is: 'entity' } },
    { field: 'day', test: { is: 'period', period: null } },
  ]);
});
test('what is not asked stays as the author chose it', () => {
  const definition = full();
  const { entity, period } = modelOf(definition, []).parameters;
  expect({ entity, period }).toEqual({
    entity: definition.parameters.entity,
    period: definition.parameters.period,
  });
  expect(requestsIn(modelOf(definition, []))).toEqual(requestsIn(definition));
});

test('with the first answers, the same layout and the same requests', () => {
  const definition = full();
  const made = fromModel(modelOf(definition, ALL), answers());
  expect(parseDefinition(made)).toEqual(made);
  expect(requestsIn(made)).toEqual(requestsIn(definition));
  expect(made.parameters).toEqual(definition.parameters);
  expect(made.template).toEqual(definition.template);
  expect(pageOf(made).blocks.map(({ id, placement }) => [id, placement])).toEqual(
    pageOf(definition).blocks.map(({ id, placement }) => [id, placement]),
  );
  // Among its peers, the entity stands out again.
  expect(blockOf<'chart'>(made, 'peers').options.highlight).toBe('Z-86421');
  expect(blockOf<'chart'>(made, 'curve').options.highlight).toBeNull();
});
test('the pages that the application makes give the same requests too', () => {
  for (const period of [
    { kind: 'last-complete', unit: 'month' },
    { kind: 'last-complete', unit: 'year' },
    { kind: 'year', year: 2024 },
    { kind: 'last-months', count: 12 },
  ] as const)
    for (const entity of [null, { level: 'zone', code: 'a' }])
      for (const variant of variantsOf({ ...CHOICE, period, entity }, CATALOGUE)) {
        const definition = settle(variant, new Map());
        const made = fromModel(modelOf(definition, ALL), answers({ entity, period }));
        expect(requestsIn(made)).toEqual(requestsIn(definition));
      }
});
test('a curve follows another year', () => {
  const made = fromModel(modelOf(full(), ALL), answers({ period: { kind: 'year', year: 2026 } }));
  expect(blockOf<'chart'>(made, 'curve').data).toMatchObject({
    request: { period: { kind: 'between', from: '2022-01-01', to: '2026-12-31' } },
  });
});
test('another indicator takes the place of one, and its blocks go when nothing does', () => {
  const model = modelOf(full(), ALL);
  const other = fromModel(model, answers({ layers: { 'repairs@2': 'visits@2' } }));
  expect(new Set(requestsIn(other).map(({ indicator }) => indicator))).toEqual(new Set(['visits@2']));
  expect(blockOf<'chart'>(other, 'peers').data).toMatchObject({ request: { with: ['delay@2'] } });
  const less = fromModel(model, answers({ layers: { 'delay@2': null } }));
  expect(blockOf<'chart'>(less, 'peers').data).toMatchObject({ request: { with: [] } });
  const none = fromModel(model, answers({ layers: { 'repairs@2': null } }));
  expect(pageOf(none).blocks.map(({ id }) => id)).toEqual(['title', 'sources', 'body', 'rows', 'map']);
  // A name of every object is no answer.
  expect(requestsIn(fromModel(model, answers()))[0]?.indicator).toBe('repairs@2');
});

test('an indicator that is gone is named, with those that can answer the same', () => {
  const [kept, unit] = [indicatorOf('kept'), indicatorOf('unit', { unit: '%' })];
  const gone = indicatorOf('repairs');
  const definition = modelOf(full(), ALL);
  const sector = { id: 'sector', name: 'sector', field: 'sector', zoning: 'sector' };
  const date = { field: 'day', precision: 'day', finest: 'month' } as const;
  const twin = indicatorOf('twin', { dimensions: [sector], date });
  const elsewhere = indicatorOf('elsewhere', { dimensions: [sector], date, subject: 'stock' });
  const delay = CATALOGUE.indicators.filter(({ id }) => id === 'delay');
  const catalogue = { ...CATALOGUE, indicators: [kept, unit, twin, elsewhere, ...delay] };
  const known = new Map([['repairs@2', gone]]);
  // Neither grouped nor dated as the blocks ask, in another unit, or of another subject.
  expect(missingIn(definition, catalogue, { known })).toEqual([
    { ref: 'repairs@2', blocks: ['kpi', 'peers', 'curve'], candidates: ['twin@2'] },
  ]);
  // Without a word on it, its unit is not known.
  expect(missingIn(definition, catalogue)[0]?.candidates).toEqual(['twin@2', 'delay@2']);
  expect(missingIn(definition, CATALOGUE)).toEqual([]);
  // Offered, but on a layer that this person cannot read; a candidate must not be either.
  const refused = new Set(['repairs@2', 'visits@2']);
  const [missing] = missingIn(definition, CATALOGUE, { refused });
  expect(missing?.ref).toBe('repairs@2');
  expect(missing?.candidates).toEqual(['parts@2', 'returns@2']);
});
test('an older version of an indicator is still there', () => {
  const newer = CATALOGUE.indicators.map((one) => ({ ...one, version: 3 }));
  expect(missingIn(modelOf(full(), ALL), { ...CATALOGUE, indicators: newer })).toEqual([]);
});

/** The page as its model made it, before the person did anything. */
const madeFrom = (definition: Definition) => fromModel(modelOf(definition, ALL), answers());
const note = (id: string, said: string): Block => ({
  ...{ ...base(id), type: 'text', role: 'body', alt: null, group: null, text: words(said) },
});
const without = (definition: Definition, id: string): Definition => ({
  ...definition,
  pages: definition.pages.map((page) => ({ ...page, blocks: page.blocks.filter((one) => one.id !== id) })),
});

test('a new version keeps what the person changed, and the rows that were typed', () => {
  const mine = full();
  Object.assign(blockOf(mine, 'body') as Block, { alt: null, group: null });
  const next = without(madeFrom(mine), 'body');
  const updated = updatedFrom(mine, next, madeFrom(mine));
  expect(parseDefinition(updated)).toEqual(updated);
  expect(blockOf<'kpi'>(updated, 'kpi')).toEqual(blockOf<'kpi'>(mine, 'kpi'));
  // Nobody touched it, and the model has it no more.
  expect(blockOf(updated, 'body')).toBeUndefined();
  expect(updated.tables).toEqual(mine.tables);
  // Changed, though it is not locked.
  const free = structuredClone(mine);
  Object.assign(blockOf<'kpi'>(free, 'kpi'), { mode: 'auto' });
  expect(blockOf<'kpi'>(updatedFrom(free, next, madeFrom(mine)), 'kpi').target?.value).toBe(97531);
});
test('a new version keeps what the person added, moved or removed', () => {
  const was = madeFrom(full());
  const next = structuredClone(was);
  Object.assign(blockOf<'text'>(next, 'body'), { text: words('Autrement') });
  pageOf(next).blocks.push(note('more', 'Un ajout du modèle'));
  const free = {
    mode: 'free',
    slot: null,
    density: null,
    rect: { x: 15, y: 200, width: 80, height: 40 },
    rotation: 0,
    z: 0,
  } as const;
  const mine = structuredClone(without(was, 'curve'));
  Object.assign(blockOf(mine, 'peers') as Block, { placement: free });
  const added: Block[] = [
    note('own', 'Mon paragraphe'),
    { ...base('code'), type: 'qr', url: 'https://x.example/' },
    { ...structuredClone(blockOf<'kpi'>(was, 'kpi')), id: 'mine' },
  ];
  pageOf(mine).blocks.push(...added);
  mine.pages.push({ id: 'page-own', grid: null, blocks: [note('there', 'Ma page')] });
  mine.parameters.theme = 'other@1';
  const updated = updatedFrom(mine, next, was);
  expect(parseDefinition(updated)).toEqual(updated);
  for (const one of added) expect(blockOf(updated, one.id)).toEqual(one);
  expect(updated.pages[1]).toEqual(mine.pages[1]);
  expect(updated.parameters.theme).toBe('other@1');
  expect(blockOf(updated, 'peers')).toEqual({ ...blockOf(next, 'peers'), placement: free });
  // What the model wrote changes with it, though a text is locked from the start.
  expect(blockOf<'text'>(updated, 'body').text).toEqual(words('Autrement'));
  expect(blockOf(updated, 'more')).toBeDefined();
  expect(blockOf(updated, 'curve')).toBeUndefined();
  // Gone from the model, but moved by the person.
  expect(blockOf(updatedFrom(mine, without(next, 'peers'), was), 'peers')).toEqual(blockOf(mine, 'peers'));
});
test('what the application writes by itself is not a change of the person', () => {
  const was = madeFrom(full());
  const next = structuredClone(was);
  const mine = structuredClone(was);
  // Read again from the service: the order of the keys is another one.
  mine.parameters = Object.fromEntries(Object.entries(mine.parameters).reverse()) as Definition['parameters'];
  mine.title.text = '12 réparations';
  const [now, computed] = [next, mine].map((page) => blockOf<'map'>(page, 'map').layers[0]?.style);
  Object.assign(computed ?? {}, { renderer: styled('spec', null).style.renderer });
  Object.assign(now?.spec ?? {}, { title: 'Attente' });
  next.title = { mode: 'locked', text: 'Les réparations' };
  const updated = updatedFrom(mine, next, was);
  expect(updated.title).toEqual(next.title);
  expect(blockOf<'map'>(updated, 'map')).toEqual(blockOf<'map'>(next, 'map'));
});
test('a page that the person removed does not come back, and no map follows one that is gone', () => {
  const was = madeFrom(full());
  was.pages.push({ id: 'page-2', grid: null, blocks: [note('second', 'Deux')] });
  const mine = { ...was, pages: was.pages.slice(0, 1) };
  expect(updatedFrom(mine, was, was).pages.map(({ id }) => id)).toEqual(['page-1']);
  const linked = structuredClone(was);
  const link = { block: 'map', as: 'same' } as const;
  pageOf(linked).blocks.push({ ...newMapBlock('own', placement), link });
  expect(blockOf<'map'>(updatedFrom(linked, was, was), 'own').link).toEqual(link);
  expect(blockOf<'map'>(updatedFrom(linked, without(was, 'map'), was), 'own').link).toBeNull();
});
test('the pages keep the order of the person, and a new one comes beside its neighbour', () => {
  const [first] = madeFrom(full()).pages;
  const pagesOf = (said: string, ...ids: string[]) =>
    ids.map((id) => ({ id, grid: null, blocks: [note(`in-${id}`, said)] }));
  const version = (said: string, ...ids: string[]) =>
    ({ ...madeFrom(full()), pages: [first, ...pagesOf(said, ...ids)] }) as Definition;
  const [one, two, three] = [
    version('Un', 'b', 'c'),
    version('Deux', 'b', 'new', 'c'),
    version('Trois', 'b', 'new', 'c'),
  ];
  const order = ({ pages }: Definition) => pages.map(({ id }) => id).join();
  const twice = (mine: Definition) => {
    const once = updatedFrom(mine, two, one);
    const again = updatedFrom(once, three, two);
    expect(JSON.stringify(again)).not.toMatch(/Un"|Deux/);
    return [order(once), order(again)];
  };
  const moved = { ...one, pages: one.pages.toReversed() };
  expect(twice(moved)).toEqual(Array(2).fill('c,b,new,page-1'));
  const own = { ...one, pages: [...pagesOf('Ma page', 'own'), ...one.pages] };
  expect(twice(own)).toEqual(Array(2).fill('own,page-1,b,new,c'));
  // The model has another order, and the person kept the first one.
  const turned = { ...two, pages: two.pages.toReversed() };
  expect(order(updatedFrom(own, turned, one))).toBe('own,c,new,b,page-1');
  expect(order(updatedFrom(moved, turned, one))).toBe('c,new,b,page-1');
});
test('a group and a grid of the person stay, as a place does', () => {
  const was = madeFrom(full());
  const mine = structuredClone(was);
  Object.assign(blockOf(mine, 'kpi'), { group: 'mine' });
  pageOf(mine).grid = { margin: 20, gutter: 2 };
  const next = structuredClone(was);
  Object.assign(blockOf<'kpi'>(next, 'kpi'), { label: 'Autre' });
  Object.assign(blockOf(next, 'curve'), { group: 'theirs' });
  pageOf(next).grid = { margin: 8, gutter: 4 };
  const after = updatedFrom(mine, next, was);
  expect(blockOf<'kpi'>(after, 'kpi')).toMatchObject({ label: 'Autre', group: 'mine' });
  expect(blockOf(after, 'curve').group).toBe('theirs');
  expect(pageOf(after).grid).toEqual({ margin: 20, gutter: 2 });
  expect(pageOf(updatedFrom(was, next, was)).grid).toEqual({ margin: 8, gutter: 4 });
});
test('a model keeps the title of an axis, not its limits, nor a filter, nor a statistic of the author', () => {
  const mine = full();
  const curve = blockOf<'chart'>(mine, 'curve');
  curve.options = { ...curve.options, axis: { from: 0, to: 97531, title: 'Réparations' }, labels: 'all' };
  if (curve.data.from === 'catalogue')
    curve.data.request.filter = {
      match: 'all',
      groups: [{ match: 'any', conditions: [{ op: 'in', dimension: 'sector', values: ['Z-86421'] }] }],
    };
  blockOf<'kpi'>(mine, 'kpi').data = ownData('kpi', { name: 'Relevé 86421' });
  const model = modelOf(mine, ALL);
  expect(JSON.stringify(model)).not.toMatch(/86421|97531/);
  expect(blockOf<'chart'>(model, 'curve')).toMatchObject({
    options: { axis: { from: null, to: null, title: 'Réparations' }, labels: 'all' },
    data: { request: { filter: null } },
  });
  expect(blockOf(model, 'kpi')).toBeUndefined();
  curve.options.axis.title = 'Sur 86421';
  expect(blockOf<'chart'>(modelOf(mine, ALL), 'curve').options.axis.title).toBeNull();
});
test('a block of the person keeps its table when the new version has it no more, or another one', () => {
  const mine = full();
  const was = madeFrom(mine);
  expect(updatedFrom(mine, { ...was, tables: [] }, was).tables).toEqual(mine.tables);
  const [table] = was.tables;
  const other = { ...was, tables: [{ ...table, columns: [{ name: 'Seule', kind: 'text' }] }] } as Definition;
  expect(parseDefinition(updatedFrom(mine, other, was)).tables).toEqual(mine.tables);
});
