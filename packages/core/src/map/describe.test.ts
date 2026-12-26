import { expect, test } from 'vitest';
import { DEFAULT_THEME, type Renderer } from '../schema/index.ts';
import { describeMap } from './describe.ts';
import { type Legend, legendOf } from './legend.ts';
import { ramps } from './ramps.ts';
import { randomOf, randomRenderer, TYPES, withRenderer, ZONES } from './testing/index.ts';

const extent = { x: 0, y: 5_621_521, wkid: 3857, scale: 25_000 / Math.SQRT1_2 };
const legendFor = (renderer: Renderer) =>
  legendOf(
    { setting: withRenderer(renderer), facts: ZONES, original: null },
    DEFAULT_THEME,
    null,
    null,
    ramps,
  ) as Legend;
const describe = (names: string[], rotation = 0) =>
  describeMap(
    names.map((name) => legendFor(TYPES[name] as Renderer)),
    { extent, rotation },
  );

test('the layers from the top one to the bottom one, with their values in order', () => {
  expect(describe(['categories', 'classes'])).toBe(
    'Carte. Échelle : 1:25\u202f000 environ. Nord en haut. 2 couches, de la plus haute à la plus basse. ' +
      'Taux de réparation : moins de 10 ; de 10 à 20 ; de 20 à 40 ; plus de 40. ' +
      'Type d’atelier : Vélos ; Téléphones ; Ordinateurs et petit matériel ; Autres.',
  );
});
test.each([
  ['single', 'Zones.'],
  ['gradient', 'Taux de réparation : dégradé, de 0 à 80.'],
  ['size', 'Réparations : tailles pour 30, 60, 100.'],
  ['color-size', 'Zones. Réparations : tailles pour 30, 60, 100. Taux de réparation : dégradé, de 0 à 80.'],
  ['dot-density', 'Zones : Réparations ; Habitants ; 1 point = 100 personnes.'],
  ['heatmap', 'Zones : dégradé, de densité faible à densité forte.'],
])('%s', (type, text) => {
  expect(describe([type])).toBe(`Carte. Échelle : 1:25\u202f000 environ. Nord en haut. 1 couche. ${text}`);
});
test.each([
  [90, 'Nord à droite.'],
  [180, 'Nord en bas.'],
  [-90, 'Nord à gauche.'],
  [30, 'Nord tourné de 30° vers la droite.'],
  [-12.4, 'Nord tourné de 12° vers la gauche.'],
  [359.9, 'Nord en haut.'],
])('north at %d', (rotation, text) => {
  expect(describe([], rotation)).toBe(`Carte. Échelle : 1:25\u202f000 environ. ${text} Aucune légende.`);
});
test('never longer than a text alternative may be, no name of a colour, and the lack is said', () => {
  const random = randomOf(9);
  for (let round = 0; round < 500; round++) {
    const legends = Array.from({ length: 12 }, () => legendFor(randomRenderer(random))).filter(Boolean);
    const text = describeMap(legends, { extent, rotation: 0 });
    expect(text.length).toBeLessThanOrEqual(2000);
    expect(text).not.toMatch(/#[\da-f]{6}|undefined|NaN/);
  }
  const long = { ...legendFor(TYPES.classes as Renderer), title: 'x'.repeat(5000) };
  const text = describeMap(Array(60).fill(long), { extent, rotation: 0 });
  expect(text.length).toBeLessThanOrEqual(2000);
  expect(text).toMatch(/\. \d+ couches non décrites\.$/);
});
