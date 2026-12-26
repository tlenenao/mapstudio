import { figuresIn } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { createSayReader } from './stream.ts';

const FACTS = [
  { id: 'f1', kind: 'change' as const, indicator: 'repairs@1', holes: ['subject', 'direction', 'change'] },
];
const read = (pieces: readonly string[]) => {
  const reader = createSayReader(FACTS);
  return pieces.map(reader);
};
const all = (text: string) => read([text]).join('');
const saying = (say: string) => `${JSON.stringify({ say, result: { kind: 'answer' } })}`;
// Every character beyond ASCII as an escape, those of a pair apart.
const escaped = (text: string) =>
  text.replace(/[^ -~]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);

test('the explanation comes as it is written', () => {
  expect(read(['{"say":"Je pas', 'se en b\\u00e', '9arres', '.","result":'])).toEqual([
    'Je pas',
    'se en b',
    'éarres',
    '.',
  ]);
  expect(read(['{ "s', 'ay" : ', '"Oui', '."', ',"say'])).toEqual(['', '', 'Oui', '.', '']);
});
test('an explanation that is not first is not read', () => {
  expect(all('{"result":{"kind":"answer"},"say":"Oui."}')).toBe('');
  expect(all('Voici : {"say":"Oui."}')).toBe('');
  expect(all('[{"say":"Oui."}]')).toBe('');
});

const SAYS: [say: string, shown: string][] = [
  ['Je passe en barres triées.', 'Je passe en barres triées.'],
  ['Hausse de 12 % ici', 'Hausse de '],
  ['Je garde les 5 premiers.', 'Je garde les '],
  ['Il y en a 12 500 ici', 'Il y en a '],
  ['Il y en a 12\u202f500 ici', 'Il y en a '],
  ['Entre 12 et 13 mois', 'Entre '],
  ['Il y en a 12,5 ici', 'Il y en a '],
  ['Une douzaine, puis douze.', 'Une '],
  ['Vingt-deux ateliers', ''],
  ['Vingt ateliers', ''],
  ['Le siècle est le XIX', 'Le siècle est le '],
  ['Un détail, une centaine de vélos.', 'Un détail, une '],
  ['Une cinquantaine', 'Une '],
  ['Cela concerne des centres, mille fois.', 'Cela concerne des centres, '],
  ['Une dizaine', 'Une '],
  ['Une % de plus', ''],
  ['Il y en a １２.', 'Il y en a '],
  ['Il y en a ½.', 'Il y en a '],
  ['Zéro, décuple', ''],
  ['Un dou\u200bze', 'Un '],
  ['Un ⓓⓞⓤⓩⓔ', 'Un '],
  ['Un 𝐝𝐨𝐮𝐳𝐞', 'Un '],
  [
    'Note : {f1.subject}, {f1.direction} de {f1.change}.',
    'Note : {f1.subject}, {f1.direction} de {f1.change}.',
  ],
  ['Note : {f1.change et', 'Note : '],
  ['Note : {f1} et', 'Note : '],
  ['Note : {{f1.change}}', 'Note : '],
  ['Note : {f9.change} et', 'Note : '],
  ['Note : {f1.value} et', 'Note : '],
  ['Note : {f1.__proto__} et', 'Note : '],
  ['Note } et', 'Note '],
  ['Voir https://piege.example/x ici', 'Voir https'],
  ['Avec token=abc ici', 'Avec token'],
  ['Avec token{f1.change}=abc ici', 'Avec token{f1.change}'],
  ['Écrire à camille@atelier.example', 'Écrire à camille@'],
  ['Voici \u202Eelbat al', 'Voici '],
  ['Voici \u0007 la suite', 'Voici '],
  [
    'Un « guillemet », une \\ barre,\nune "ligne" / fin\t!',
    'Un « guillemet », une \\ barre,\nune "ligne" / fin\t!',
  ],
  // The end of a sentence and the start of another one, not an address.
  ['De {f1.change}. Pour {f1.subject}. Voilà.', 'De {f1.change}. Pour {f1.subject}. Voilà.'],
  ['Un vélo 🚲 et une clé 👩‍🔧 !', 'Un vélo 🚲 et une clé 👩‍🔧 !'],
];
test.each(SAYS)('« %s » is shown up to the first number', (say, shown) => {
  expect(all(saying(say))).toBe(shown);
  expect(all(escaped(saying(say)))).toBe(shown);
});
test.each(SAYS)('« %s », cut at any place, gives the same', (say, shown) => {
  for (const text of [saying(say), escaped(saying(say))]) {
    for (let i = 0; i <= text.length; i++)
      expect(read([text.slice(0, i), text.slice(i)]).join(''), `${i}`).toBe(shown);
    // One UTF-16 unit at a time: nothing is ever half a character.
    const pieces = read(text.split(''));
    expect(pieces.join('')).toBe(shown);
    for (const piece of pieces) expect(piece.isWellFormed()).toBe(true);
  }
});
test('no number is shown before it is whole', () => {
  let shown = '';
  const reader = createSayReader();
  for (const unit of saying('Voici les premiers, puis 125 autres et douze.')) {
    shown += reader(unit);
    expect(figuresIn(shown)).toEqual([]);
    expect(shown).not.toMatch(/puis 1/);
  }
  expect(shown).toBe('Voici les premiers, puis ');
});
test.each([
  ...['x', 'N', 'B', 'U00e9', 'T'].map((letter): [string, string, string] => [
    `an escape that does not exist, ${letter}`,
    `{"say":"Oui \\${letter} non"}`,
    'Oui ',
  ]),
  ['a line break that is not escaped', '{"say":"Oui \n non"}', 'Oui '],
  ['half a character', '{"say":"Oui \\ud83d non"}', 'Oui '],
  ['the other half', '{"say":"Oui \\udeb2 non"}', 'Oui '],
  ['nothing', '', ''],
  ['an empty text', '{"say":""}', ''],
])('stops at %s', (_, text, shown) => {
  expect(all(text)).toBe(shown);
  expect(read(text.split('')).join('')).toBe(shown);
});
test('a long text is not read to the end', () => {
  const piece = `{"say":"${'mot '.repeat(4000)}`;
  const start = performance.now();
  expect(read(piece.split('')).join('').length).toBeLessThanOrEqual(600);
  expect(performance.now() - start).toBeLessThan(3000);
});
