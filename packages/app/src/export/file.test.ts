import { expect, test } from 'vitest';
import { fileNameOf } from './file.ts';

test.each([
  ['Bilan des ateliers', 'Bilan des ateliers.pdf'],
  ['Été : « réparer », où ? 50 % / an', 'Été « réparer », où 50 % an.pdf'],
  ['a\\b/c:d*e?f"g<h>i|j', 'a b c d e f g h i j.pdf'],
  ['  deux\tlignes\r\net  des\u00a0espaces ', 'deux lignes et des espaces.pdf'],
  // An accent of its own, as some systems write it.
  ['Re\u0301sume\u0301', 'Résumé.pdf'],
  // Reversed, it would show another extension.
  ['facture\u202Efdp', 'facture fdp.pdf'],
  ['un\u0000deux\u200b\ud800', 'un deux.pdf'],
  // Hidden, or refused by some systems.
  ['..profil..', 'profil.pdf'],
  ['~/.profil', '~ .profil.pdf'],
  ['CON', '_CON.pdf'],
  ['nul.txt', '_nul.txt.pdf'],
  ['Console', 'Console.pdf'],
  ['漢字 📊', '漢字 📊.pdf'],
  ['', 'infographie.pdf'],
  [' ./\\?. ', 'infographie.pdf'],
])('the title %j gives the file %j', (title, name) => {
  expect(fileNameOf(title, 'pdf')).toBe(name);
});
test('the name ends with the kind of the file', () => {
  const outputs = ['pdf', 'pdf-accessible', 'png', 'svg', 'zip'] as const;
  expect(outputs.map((output) => fileNameOf('a', output))).toEqual([
    'a.pdf',
    'a.pdf',
    'a.png',
    'a.svg',
    'a.zip',
  ]);
});
test('the only page of a file is told, even after a long title', () => {
  expect(fileNameOf('Bilan', 'png', 2)).toBe('Bilan-page-2.png');
  expect(fileNameOf('a'.repeat(500), 'svg', 10)).toBe(`${'a'.repeat(60)}-page-10.svg`);
});
test('a long title is cut, never in the middle of a character', () => {
  const bytes = (name: string) => new TextEncoder().encode(name).length;
  const name = fileNameOf('📊'.repeat(500), 'svg');
  expect(name).toMatch(/^(📊)+\.svg$/u);
  // Not a multiple of the length of the character.
  expect(fileNameOf(`a${'📊'.repeat(500)}`, 'svg')).toMatch(/^a(📊)+\.svg$/u);
  // The limit of most file systems.
  expect(bytes(name)).toBeLessThanOrEqual(255);
  expect(fileNameOf(`${'a'.repeat(59)} b`, 'pdf')).toBe(`${'a'.repeat(59)}.pdf`);
});
