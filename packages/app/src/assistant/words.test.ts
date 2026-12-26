import type { Fact } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { panel as say } from '../texts/assistant.ts';
import { answered, citedIn, entitiesNamed, spoken } from './words.ts';

const fact: Fact = {
  ...{ id: 'change:repairs@1', kind: 'change', indicator: 'repairs@1', word: 'up', sense: 'neutral' },
  ...{ subject: { name: 'Réparations', sentence: null }, provisional: false, score: 1 },
  values: {
    change: { kind: 'number', value: 12, unit: '%', decimals: 0 },
    compared: { kind: 'name', text: 'previous-period' },
  },
};
const facts = new Map([['f1', fact]]);

test('words without a fact are shown, and are not proved', () => {
  expect(spoken('Je passe le graphique en barres.', facts)).toEqual({
    text: 'Je passe le graphique en barres.',
    isProven: false,
  });
  expect(spoken('C’est un record absolu.', facts)).toMatchObject({ isProven: false });
});
test('a figure is only written in a sentence of ours', () => {
  const shape = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  const proven = spoken(shape, facts);
  expect(proven.isProven).toBe(true);
  expect(proven.text).toMatch(/^Réparations.*hausse.*12/);
  // The value could be true, and what is said of it false.
  const free = spoken('Enfin {f1.change} de moins.\nVoilà.', facts);
  expect(free).toEqual({ text: 'Enfin … de moins.\nVoilà.', isProven: false });
  expect(spoken('Il y a {f9.change} et {f1.ch', facts).text).toBe('Il y a … et …');
});
test('an answer says a fact of the page, or that there is none', () => {
  const shape = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  expect(answered(shape, facts)).toEqual(spoken(shape, facts));
  // Known, but not checked: said as such.
  expect(answered(`Voilà. ${shape}`, facts)).toMatchObject({ isProven: false });
  // A masked value gives no fact.
  for (const [text, known] of [
    ['C’est un record absolu.', facts],
    ['{f1.change} de moins', facts],
    [shape, new Map()],
  ] as const)
    expect(answered(text, known)).toEqual({ text: say.noFact, isProven: true });
});
test('before the data of the page, an answer does not say that they lack something', () => {
  expect(answered('C’est un record absolu.', new Map(), 'early')).toEqual({
    text: say.early,
    isProven: true,
  });
  expect(answered('C’est un record absolu.', facts, 'failed')).toEqual({ text: say.failed, isProven: true });
});
test('the facts that are told are those of the sentences of ours', () => {
  const shape = '{f1.subject} : {f1.direction} de {f1.change} {f1.compared}';
  expect(citedIn(`Voilà. ${shape}`, facts)).toEqual([fact]);
  expect(citedIn('Enfin {f1.change} de moins.', facts)).toEqual([]);
});
test('the marks of a language stay signs', () => {
  const { text } = spoken('<img onerror=x> **gras** [lien](https://a.example)', facts);
  expect(text).toBe('<img onerror=x> **gras** [lien](https://a.example)');
});

const rows = ['Ambre', 'Val d’Ambre', 'Saint-Étienne', 'Zone 1', 'Zone 12', 'Le', ''].map((name, i) => ({
  ...{ level: 'zone', code: `${i}`, name },
}));
const found = (request: string) => entitiesNamed(request, rows).map(({ name }) => name);
test('the entities whose whole name is in the request, the most precise first', () => {
  expect(found('une page sur le val d’ambre')).toEqual(['Val d’Ambre', 'Ambre', 'Le']);
  expect(found('SAINT ETIENNE en 2024')).toEqual(['Saint-Étienne']);
  expect(found('la zone 12')).toEqual(['Zone 12']);
  expect(found('les ambres')).toEqual([]);
  const many = Array.from({ length: 30 }, (_, i) => ({ level: 'zone', code: `${i}`, name: 'Ambre' }));
  expect(entitiesNamed('ambre', many)).toHaveLength(20);
});
