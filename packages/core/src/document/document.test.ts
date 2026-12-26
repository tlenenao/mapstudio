import { expect, test } from 'vitest';
import { richTextSchema } from '../schema/index.ts';
import { folioOf, methodText, type PageEntry, summaryText } from './index.ts';

const summary = (entries: readonly PageEntry[]) => richTextSchema.parse(summaryText(entries));
const method = (...args: Parameters<typeof methodText>) => richTextSchema.parse(methodText(...args));
const linesOf = (text: ReturnType<typeof summary>) =>
  text.map(({ runs }) => runs.map((run) => run.text).join(''));
const EMPTY = [{ kind: 'body', align: 'left', runs: [] }];

test('the summary has a heading, then one paragraph for each page', () => {
  const text = summary([
    { title: 'Accueil', page: 1 },
    { title: 'Délais', page: 2 },
    { title: 'Notes', page: 3 },
  ]);
  expect(linesOf(text)).toEqual(['Dans ce document', '1 · Accueil', '2 · Délais', '3 · Notes']);
});

test('a long title is whole: its frame cuts it', () => {
  const title = 'é'.repeat(200);
  expect(linesOf(summary([{ title, page: 1 }]))).toEqual(['Dans ce document', `1 · ${title}`]);
});

test('without a title or an indicator, one empty paragraph', () => {
  expect(summary([])).toEqual(EMPTY);
  expect(method([])).toEqual(EMPTY);
});

const indicator = (id: string, name = `Indicateur ${id}`, definition = `Ce que compte ${id}.`) => ({
  id,
  name,
  definition,
});

test('a note gives the name in bold, then the definition', () => {
  expect(method([indicator('repairs', 'Réparations', 'Appareils réparés.')])).toEqual([
    {
      kind: 'body',
      align: 'left',
      runs: [{ text: 'Réparations', bold: true }, { text: '\u00a0: Appareils réparés.' }],
    },
  ]);
});

test('each indicator has one note, in the order of the page', () => {
  const cited = ['delay', 'repairs', 'delay', 'cost', 'delay', 'delay'].map((id) => indicator(id));
  expect(linesOf(method(cited)).map((line) => line.split('\u00a0')[0])).toEqual([
    'Indicateur delay',
    'Indicateur repairs',
    'Indicateur cost',
  ]);
});

test('of two versions of an indicator, the first one met', () => {
  const text = method([indicator('delay', 'Délai', 'En jours.'), indicator('delay', 'Délai', 'En heures.')]);
  expect(linesOf(text)).toEqual(['Délai\u00a0: En jours.']);
});

test('the number of a page never breaks', () => {
  expect(folioOf(2, 4)).toBe('Page\u00a02\u00a0sur\u00a04');
});
