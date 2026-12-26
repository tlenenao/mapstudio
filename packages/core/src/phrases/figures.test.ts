import { expect, test } from 'vitest';
import { figuresIn } from './figures.ts';
import { growthOf } from './testing/growth.ts';

test.each([
  ['12 %', ['12']],
  ['¹²', ['12']],
  ['１２', ['12']],
  ['٣', ['٣']],
  ['½', ['1⁄2']],
  ['en 2024', ['2024']],
  ['1\u202f240,5 et 1 240', ['1 240,5', '1 240']],
  ['le XXe siècle, lot XII', ['XXe', 'XII']],
  ['douze', ['douze']],
  ['DOUZE', ['DOUZE']],
  ['dou\u00adze, dou\u200bze', ['douze', 'douze']],
  ['une dizaine', ['dizaine']],
  ['le tiers', ['tiers']],
  ['la moitié, un quart, une demi-journée', ['moitie', 'quart', 'demi']],
  ['vingt et un ateliers, soixante-dix-sept', ['vingt et un', 'soixante-dix-sept']],
  ['vingt et un mille, vingt et une mille', ['vingt et un mille', 'vingt et une mille']],
  ['quatre-vingts, deux cents, trois mille', ['quatre-vingts', 'deux cents', 'trois mille']],
  ['12 millions', ['12 millions']],
  ['troisième, deuxièmes, centième', ['troisieme', 'deuxiemes', 'centieme']],
  ['le double, a triplé, doublement', ['double', 'triple', 'doublement']],
  ['un milliard, des milliers, une centaine, une douzaine', ['milliard', 'milliers', 'centaine', 'douzaine']],
  ['un %, un pour cent', ['un %', 'cent']],
  ['le numéro un', ['numero un']],
  ['au second rang, une seconde', ['second', 'seconde']],
  ['a octuplé, dédoublé', ['octuple', 'dedouble']],
  ['une paire, un couple, une quatorzaine', ['paire', 'couple', 'quatorzaine']],
  ['twelve ateliers, Thirty-five, two hundred', ['twelve', 'Thirty-five', 'two hundred']],
  ['xii communes, le xixe siècle, chapitre vi, Xii', ['xii', 'xixe', 'vi', 'Xii']],
  // Accepted: the same word as the number.
  ['un vélo neuf', ['neuf']],
])('the numbers of %j', (text, expected) => {
  expect(figuresIn(text)).toEqual(expected);
});
test.each([
  '',
  'un atelier',
  'une réparation',
  'une roue neuve, plusieurs vélos',
  'ci-dessous, il a dit',
  'dixit, centre, sixte, quartier, entiers',
  'le CIVIL, le SAV, I',
  '{f1.subject} : {f12.direction}',
  'un tiers-lieu, des tiers-lieux',
  'le cadre de vie, des vies, ci-dessous, à la mi-mars, un mix, en ml, v et x, le four, tenir, Vic',
])('no number in %j', (text) => {
  expect(figuresIn(text)).toEqual([]);
});
test('only a hole hides its digits', () => {
  expect(figuresIn('{f1.change} 12')).toEqual(['12']);
  expect(figuresIn('{12}')).toEqual(['12']);
  expect(figuresIn('{f1.12}')).not.toEqual([]);
  expect(figuresIn('{f1')).toEqual(['1']);
});
test('a text may repeat the numbers of the request, whole', () => {
  const request = 'Les 10 premiers en 2025, vingt ateliers, 1 240 vélos';
  expect(figuresIn('Vingt, 10, 2025 et 1\u202f240', request)).toEqual([]);
  expect(figuresIn('100, vingt-cinq, 10 mille, 240, 2,5', request)).toEqual([
    '100',
    'vingt-cinq',
    '10 mille',
    '240',
    '2,5',
  ]);
});
test('the time grows with the length of the text, not faster', () => {
  for (const piece of ['1 ', '{', 'un ', 'vingt et ', 'X', '1,', '{f1'])
    expect(growthOf(figuresIn, piece), piece).toBeLessThan(30);
});
