import { type DataResult, richTextSchema } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { sourcesText } from './sources.ts';

type Source = DataResult['source'];
const source = (label: string, updatedAt: string | null, queriedAt = '2026-01-15T09:00:00.000Z'): Source => ({
  label,
  updatedAt,
  queriedAt,
});
const read = (sources: Source[], timeZone = 'Europe/Berlin') =>
  sourcesText(
    sources.map((source) => ({ source })),
    timeZone,
  ).map(({ runs }) => runs.map(({ text }) => text).join(''));

test('names the source with the date of its data', () => {
  expect(read([source('Suivi des réparations', '2025-01-02T09:30:00.000Z')])).toEqual([
    'Source : Suivi des réparations (données du 2 janvier 2025).',
  ]);
});
test('says when the data were asked for if the layer has no date', () => {
  expect(read([source('Suivi des réparations', null)])).toEqual([
    'Source : Suivi des réparations (données interrogées le 15 janvier 2026).',
  ]);
});
test('gives each label once, in the order of the page', () => {
  const [b, a] = [source('B', '2025-03-01T09:00:00.000Z'), source('A', null)];
  expect(read([b, a, b, a])).toEqual([
    'Source : B (données du 1er mars 2025).',
    'Source : A (données interrogées le 15 janvier 2026).',
  ]);
});
// Never fresher than one of the blocks that cite it.
test.each([
  [
    'the oldest update',
    ['2025-03-02T09:00:00.000Z', '2025-01-02T09:00:00.000Z'],
    'données du 2 janvier 2025',
  ],
  [
    'the reading, when one has no update',
    ['2025-03-02T09:00:00.000Z', null],
    'interrogées le 15 janvier 2026',
  ],
])('several blocks of one label: %s', (_, dates, expected) => {
  expect(read(dates.map((date) => source('A', date)))[0]).toContain(expected);
});
// Not that of the browser: the same page would show two dates on two machines.
test('writes the days of the configured time zone', () => {
  const late = [source('A', '2025-01-02T23:30:00.000Z')];
  expect(read(late, 'Europe/Berlin')[0]).toContain('3 janvier 2025');
  expect(read(late, 'Etc/UTC')[0]).toContain('2 janvier 2025');
});
test('says which figures are not of the catalogue', () => {
  const own = { source: source('Pièces', null), name: 'Prix', indicator: 'own.one@1' };
  const lines = sourcesText([own, { source: source('A', null), name: 'B', indicator: 'b@1' }], 'Etc/UTC');
  expect(lines.at(-1)?.runs.map(({ text }) => text)).toEqual([
    'Statistique propre à cette infographie : Prix.',
  ]);
});
test('no source gives no text', () => {
  expect(sourcesText([], 'Etc/UTC')).toEqual([]);
});
test('a page full of long and distinct labels gives a text that the schema accepts', () => {
  const sources = Array.from({ length: 200 }, (_, i) => source(`${i} `.padEnd(200, 'x'), null));
  expect(
    richTextSchema.safeParse(
      sourcesText(
        sources.map((source) => ({ source })),
        'Etc/UTC',
      ),
    ).success,
  ).toBe(true);
});
test('says last what holds for all of them', () => {
  const results = [{ source: source('A', null), provisional: true as const }, { source: source('B', null) }];
  const lines = sourcesText(results, 'Etc/UTC', ['Licence Exemple', 'Sans les annulations']);
  expect(lines.map(({ runs }) => runs.map(({ text }) => text).join(''))[2]).toBe(
    'Données provisoires. Licence Exemple. Sans les annulations.',
  );
  expect(sourcesText([], 'Etc/UTC', ['Licence Exemple'])).toEqual([]);
});

test('a table typed on the page has its own day, whatever the time zone, once', () => {
  const typed = {
    typed: true as const,
    source: { label: 'Comptage', updatedAt: '2026-01-10T00:00:00Z', queriedAt: '2026-01-10T00:00:00Z' },
  };
  const written = sourcesText([typed, typed], 'America/Lima');
  expect(written.map(({ runs }) => runs[0]?.text)).toEqual([
    'Source : Comptage (donnée saisie, 10 janvier 2026).',
  ]);
});

test('says which figures are not of every row, once each', () => {
  const one = { source: source('A', null), name: 'Réparations (Issue : fixed)', filter: 'Issue : fixed' };
  const lines = sourcesText([one, one, { source: source('A', null) }], 'UTC').map(
    ({ runs }) => runs[0]?.text,
  );
  expect(lines).toEqual([
    'Source : A (données interrogées le 15 janvier 2026).',
    'Chiffres filtrés : Réparations (Issue : fixed).',
  ]);
});
