import {
  type BlockOf,
  type DataResult,
  type Definition,
  formatNumber,
  type Indicator,
  neutralOptions,
  neutralRequest,
  phraseOf,
  type RichText,
} from '@mapstudio/core';
import { expect, test } from 'vitest';
import { byMonth, groups, missing, resultOf } from '../../../core/src/charts/testing/index.ts';
import type { BlockData, DataBlock } from '../data/bindings.ts';
import { definitionOf, textBlock } from '../editor/testing.ts';
import { autoTexts } from './auto-text.ts';
import { ready } from './testing.ts';

type Request = Extract<DataBlock['data'], { from: 'catalogue' }>['request'];
const common = { mode: 'auto', alt: null, group: null } as const;
const placement = { mode: 'grid', slot: 'main', order: 0, span: null } as const;
const bound = (request: Partial<Request>) => ({
  from: 'catalogue' as const,
  request: {
    ...{ ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' } as const },
    ...{ compare: 'none' as const, ...request },
  },
});
const kpi = (id: string, request: Partial<Request> = {}): BlockOf<'kpi'> => ({
  ...{ ...common, id, placement, type: 'kpi', kind: 'figure', target: null, label: null },
  data: bound(request),
});
const chart = (id: string, request: Partial<Request> = {}): BlockOf<'chart'> => ({
  ...{ ...common, id, placement, type: 'chart', kind: 'bar', title: null, options: neutralOptions() },
  data: bound({ groupBy: { kind: 'dimension', dimension: 'zone', limit: 10 }, ...request }),
});
const auto = (role: 'title' | 'subtitle' | 'takeaways') => ({
  ...(textBlock(role, 'main', 0) as BlockOf<'text'>),
  ...{ role, mode: 'auto' as const, text: [] },
});
const figure = resultOf({
  ...{ grouping: { kind: 'none' }, points: [], compare: 'previous-year', previousTotal: 200 },
});
const zones = resultOf({ points: groups(60, 20, 10, 5, 3, 1, 1), total: 100 });
const heading = (text: string): RichText[number] => ({ kind: 'heading', align: 'left', runs: [{ text }] });
const plain = (text: RichText = []) =>
  text.map(({ runs }) => runs.map((run) => run.text).join('')).join('\n');

function write(
  data: [DataBlock, DataResult, Partial<Extract<BlockData, { status: 'ready' }>['loaded']>?][],
  more: Partial<Definition['parameters']> = {},
  indicator: Partial<Indicator> = {},
  roles: ('title' | 'subtitle' | 'takeaways')[] = ['title', 'subtitle', 'takeaways'],
  { entityName = 'Zone 1', own = '' } = {},
) {
  const blocks = data.map(([block]) => block);
  const definition = definitionOf(
    ...(own ? [{ ...auto('title'), id: 'own', mode: 'locked' as const, text: [heading(own)] }] : []),
    ...[...roles.map(auto), ...blocks],
  );
  Object.assign(definition.parameters, more);
  const results = new Map(data.map(([{ id }, result, more]) => [id, ready(result, more)]));
  const one = {
    sentence: { subject: 'les réparations', plural: true },
    dimensions: [],
    ...indicator,
  } as unknown as Indicator;
  const versions = new Map([
    ['repairs@1', { status: 'ready' as const, indicator: one, retired: false, isRaised: false }],
  ]);
  const { texts, facts, said } = autoTexts(definition, blocks, results, {
    ...{ versions, subjects: [], entityName: definition.parameters.entity && entityName },
  });
  const of = (id: string) => plain(texts.get(id)?.text);
  return { title: of('title'), subtitle: of('subtitle'), takeaways: of('takeaways'), facts, said, texts };
}

test('the title says the first fact, and the takeaways the next ones', () => {
  const page = write([
    [kpi('k'), figure],
    [chart('c'), zones],
  ]);
  expect(page.title).toMatch(/^Les réparations .*20\u202f% par rapport à la même période/);
  expect(page.subtitle).toBe('Année 2024');
  expect(page.takeaways).toMatch(/^À retenir\nPour les réparations, .*«\s.*Zone 0.*60,0\u202f%/);
  expect(page.takeaways).not.toContain('20\u202f% par rapport');
  expect(page.facts.length).toBeGreaterThan(1);
  // The text of a chart that is read aloud ends with its own fact.
  expect(page.said.get('c')).toContain('Zone 0');
});
test('a single fact goes to the takeaways: the title says what the page is about', () => {
  const page = write([[kpi('k'), figure]]);
  expect(page.title).toBe('Réparations');
  expect(page.takeaways).toMatch(/^À retenir\nLes réparations /);
});
test('each span still finds its words, under the heading', () => {
  const { texts, takeaways } = write([[kpi('k'), figure]]);
  const written = texts.get('takeaways');
  expect(written?.spans.map(({ start, end }) => takeaways.slice(start, end))).toContain('20\u202f%');
});
test('a value is written as in its block', () => {
  const series = byMonth([1000, 1010, 1020, 1030, 1240], {
    ...{ period: { from: '2020-01-01', to: '2020-05-31' }, total: 5300 },
  });
  const { facts } = write([[chart('c', { groupBy: { kind: 'time', unit: 'month' } }), series]]);
  const record = facts.find(({ kind }) => kind === 'record');
  expect(record && plain(phraseOf(record).text)).toContain(formatNumber(1240, series));
});
test('no data, no text at all', () => {
  const nothing = resultOf({ points: [], total: null });
  expect(write([]).texts.size).toBe(0);
  expect(write([[kpi('k'), nothing]]).texts.size).toBe(0);
});
test('nothing that is worth a sentence: no takeaways', () => {
  const flat = resultOf({ points: [], grouping: { kind: 'none' }, total: 240 });
  const page = write([[kpi('k'), flat]]);
  expect([page.title, page.takeaways]).toEqual(['Réparations', '']);
});

const CODE = { level: 'area', code: 'G1' };
const PEERS = { dimensions: [{ id: 'zone', zoning: 'area' }] } as unknown as Partial<Indicator>;
test('the entity of the page among its peers: its rank, unless it has no value', () => {
  const { points } = zones;
  const among = (result: DataResult) =>
    write([[chart('c', { entity: null }), result]], { entity: CODE }, PEERS);
  const page = among(zones);
  expect(page.facts.map(({ kind }) => kind)).toContain('rank');
  expect(page.subtitle).toBe('Zone 1, année 2024');
  // The groups are those of the whole, on a page about one entity.
  expect(page.takeaways).toContain('du total, tous territoires confondus.');
  const hidden = among({ ...zones, points: points.map((one) => (one.key === 'G1' ? missing('G1') : one)) });
  expect(hidden.facts.map(({ kind }) => kind)).not.toContain('rank');
  expect(`${hidden.title}${hidden.takeaways}`).not.toMatch(/Zone (1|G1)/);
  expect(hidden.subtitle).toBe('Zone 1, année 2024');
});
test('the entity is named, whatever the blocks of the page', () => {
  const on = (...roles: ('title' | 'subtitle' | 'takeaways')[]) =>
    write(
      [
        [kpi('k'), figure],
        [chart('c'), zones],
      ],
      { entity: CODE },
      {},
      roles,
    );
  expect(on('title', 'subtitle', 'takeaways').subtitle).toBe('Zone 1, année 2024');
  // Without a subtitle, no sentence takes its place in the title.
  expect(on('title', 'takeaways').title).toBe('Réparations, Zone 1, année 2024');
  expect(on('title').title).toBe('Réparations, Zone 1, année 2024');
  expect(on('takeaways').takeaways).toMatch(/^À retenir\u00a0: Zone 1\n/);
});
test.each([
  ['Bilan de la Zone 1', 'Zone 1', true],
  ['Zone 1, bilan (2024)', 'Zone 1', true],
  ['Bilan\u00a0: «\u00a0E\u0301meraude\u00a0»', 'Émeraude', true],
  ['Bilan de la Zone 10', 'Zone 1', false],
  ['Bilan de la Zone 1-bis', 'Zone 1', false],
  ['Bilan de la Zone 1.2', 'Zone 1', false],
  ['Bilan de Sainte-Ocre', 'Ocre', false],
  ['Bilan du Val d’Ocre', 'Ocre', false],
  ['Bilan des Ocrés', 'Ocr', false],
  ['Bilan des Ocre\u0301s', 'Ocre', false],
  ['Bilan', 'Zone (1', false],
])('a title of the author, "%s", names %s: %s', (own, entityName, isNamed) => {
  const { takeaways } = write([[kpi('k'), figure]], { entity: CODE }, {}, ['takeaways'], { own, entityName });
  expect(takeaways.split('\n')[0]).toBe(isNamed ? 'À retenir' : `À retenir\u00a0: ${entityName}`);
});
test('the title names no indicator without a date beside those of a period', () => {
  const undated = resultOf({
    ...{ grouping: { kind: 'none' }, points: [], total: 5 },
    period: null,
    name: 'Solde',
  });
  const both = write([
    [kpi('k'), figure],
    [kpi('l'), undated],
  ]);
  expect([both.title, both.subtitle]).toEqual(['Réparations', 'Année 2024']);
  const alone = write([[kpi('l'), undated]]);
  expect([alone.title, alone.subtitle]).toEqual(['Solde', '']);
});
test('data without a date are not told under the period of the others', () => {
  const page = write([
    [kpi('k'), resultOf({ grouping: { kind: 'none' }, points: [], total: 5 })],
    [chart('c'), { ...zones, period: null }],
  ]);
  expect([page.subtitle, page.takeaways]).toEqual(['Année 2024', '']);
  expect(write([[chart('c'), { ...zones, period: null }]]).takeaways).toContain('60,0\u202f%');
});
test('only the data of the period that is written may say that it is provisional', () => {
  const next = { from: '2026-01-01', to: '2026-12-31' };
  const page = write([
    [kpi('k'), figure],
    [kpi('l', { period: { kind: 'year', year: 2026 } }), { ...figure, period: next, provisional: true }],
  ]);
  expect(page.subtitle).toBe('Année 2024');
});
test('a name that is too long for a title is left out, never cut', () => {
  const long = { ...figure, name: `Réparations ${'de matériel '.repeat(7)}` };
  expect(write([[kpi('k'), long]]).title).toBe('Année 2024');
  expect(write([[kpi('k'), long]], { entity: CODE }).title).toBe('Zone 1');
  // Nor is the entity, that nothing else names.
  const entityName = 'Territoire '.repeat(11).trim();
  const page = write([[kpi('k'), figure]], { entity: CODE }, {}, ['title', 'takeaways'], { entityName });
  expect(page.title).toBe(`${entityName}, année 2024`);
});
test('several names make one sentence', () => {
  const page = write([
    [kpi('k'), resultOf({ grouping: { kind: 'none' }, points: [], total: 5 })],
    [kpi('l'), resultOf({ grouping: { kind: 'none' }, points: [], total: 5, name: 'Solde' })],
    [kpi('m'), resultOf({ grouping: { kind: 'none' }, points: [], total: 5, name: 'PIB' })],
  ]);
  expect(page.title).toBe('Réparations, solde et PIB');
});
// What a reader could not find on the page, or would take for something else.
const change = { compare: 'previous-year', previousTotal: 200 } as const;
const year = { kind: 'year', year: 2019 } as const;
test.each<[string, DataBlock, DataResult, Partial<Definition['parameters']>?]>([
  [
    'the change of a total that a chart does not show',
    chart('c'),
    resultOf({ ...change, points: groups(80, 80, 80) }),
  ],
  ['the change beside a gauge, which has no room for it', { ...kpi('k'), kind: 'gauge' }, figure],
  ['the groups behind a key figure', kpi('k'), zones],
  ['a figure of another entity', kpi('k', { entity: CODE }), figure],
  ['the whole, on the page of an entity', kpi('k', { entity: null }), figure, { entity: CODE }],
  ['a rate, under the name of the count', kpi('k', { normaliseBy: 'residents' }), figure],
  ['the groups of a chart that is cut twice', chart('c', { splitBy: { kind: 'time', unit: 'year' } }), zones],
  ['the rows that a filter keeps', kpi('k'), { ...figure, filter: 'Issue : réparé' }],
  ['a map that only shows a place', { ...chart('c'), kind: 'locator-map' }, zones],
])('says nothing of %s', (_, block, result, parameters) => {
  expect(write([[block, result]], parameters).facts).toEqual([]);
});
const past = { from: '2019-01-01', to: '2019-12-31' };
test('a figure of another period than the rest of the page is not told', () => {
  const page = write([
    [kpi('k', { period: year }), { ...figure, period: past }],
    [chart('c'), zones],
  ]);
  expect(page.facts.map(({ kind }) => kind)).not.toContain('change');
  expect(page.facts.length).toBeGreaterThan(0);
  expect(page.subtitle).toBe('Année 2024');
});
test('the period that all the blocks have is that of the texts, whatever the page says', () => {
  const page = write([
    [kpi('k', { period: year }), { ...figure, period: past }],
    [chart('c', { period: year }), { ...zones, period: past }],
  ]);
  expect(page.facts.map(({ kind }) => kind)).toContain('change');
  expect(page.subtitle).toBe('Année 2019');
});
test('a curve with its own period says which one', () => {
  const series = byMonth([10, 20, 30, 40, 50], {
    period: { from: '2020-01-01', to: '2020-05-31' },
    total: 150,
  });
  const block = chart('c', { period: year, groupBy: { kind: 'time', unit: 'month' } });
  const page = write([[block, series]]);
  expect(`${page.title}${page.takeaways}`).toContain('mai 2020');
});
test('data that may change are told', () => {
  const page = write([[kpi('k'), { ...figure, provisional: true }]]);
  expect(page.takeaways).toContain('(données provisoires)');
  expect(page.subtitle).toBe('Année 2024 (données provisoires)');
});
