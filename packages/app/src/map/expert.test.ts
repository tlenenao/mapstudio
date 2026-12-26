import type { LayerFacts } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { readExpert } from './expert.ts';

const LAYER: LayerFacts = {
  ...{ key: 'zones', url: 'https://portal.example/server/rest/services/A/FeatureServer/0', title: 'Zones' },
  ...{ geometry: 'polygon', nameField: 'name', sublayers: [], problem: null },
  fields: [
    { name: 'name', alias: 'Name', kind: 'text' },
    { name: 'repairs', alias: 'Repairs', kind: 'number' },
  ],
};
const symbol = { type: 'esriSFS', style: 'esriSFSSolid', color: [1, 2, 3, 255] };
const SIMPLE = { type: 'simple', symbol };
const values = (...infos: object[]) => ({
  ...{ type: 'uniqueValue', field1: 'name', uniqueValueInfos: infos },
});
const read = (json: unknown, judge: Parameters<typeof readExpert>[2] = () => undefined) =>
  readExpert(typeof json === 'string' ? json : JSON.stringify(json), LAYER, judge);
const refusals = (...given: Parameters<typeof read>) => {
  const answer = read(...given);
  return 'refusals' in answer ? answer.refusals : [];
};

test('a drawing alone, in the settings of a layer, or in what the library writes', () => {
  const kept = { renderer: SIMPLE, ignored: [] };
  for (const json of [SIMPLE, { renderer: SIMPLE, transparency: 0 }, { drawingInfo: { renderer: SIMPLE } }])
    expect(read(json)).toEqual(kept);
  // What the SDK writes for nothing is left out.
  expect(read({ ...SIMPLE, visualVariables: null })).toEqual(kept);
});
test('what stands beside the drawing is told', () => {
  const labelingInfo = [{ labelExpression: '[name]' }];
  const drawingInfo = { renderer: SIMPLE, transparency: 60, labelingInfo, scaleSymbols: false };
  expect(read({ drawingInfo })).toEqual({ renderer: SIMPLE, ignored: ['transparency', 'labelingInfo'] });
  expect(read({ id: 0, minScale: 5000, drawingInfo })).toMatchObject({
    ignored: ['minScale', 'transparency', 'labelingInfo'],
  });
  const many = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`key${i}`, 1]));
  expect(read({ ...many, renderer: SIMPLE })).toMatchObject({ ignored: { length: 6, 5: 'et 4 autres' } });
});
test('each refusal says where, and the property', () => {
  expect(refusals({ ...SIMPLE, shadow: 1 })).toEqual(['shadow : propriété inconnue.']);
  expect(refusals(values({ value: 'a', symbol: { ...symbol, glow: 2 } }))).toEqual([
    'uniqueValueInfos[0].symbol.glow : propriété inconnue.',
  ]);
  expect(refusals(values({ value: 'a', symbol: { ...symbol, color: 'red' } }))).toEqual([
    'uniqueValueInfos[0].symbol.color : valeur refusée.',
  ]);
  expect(refusals({ type: 'simple' })).toEqual(['symbol : propriété absente.']);
  expect(refusals(values(...Array.from({ length: 9 }, () => ({ value: 'a' })))).at(-1)).toMatch(/^Et \d+ /);
});
test('a theme that a print loses is refused, one that it keeps is not', () => {
  const themed = (univariateTheme: string) => ({ ...SIMPLE, authoringInfo: { univariateTheme } });
  expect(refusals(themed('above-and-below'))).toEqual([
    'authoringInfo : le thème « above-and-below » ne s’imprime pas comme à l’écran.',
  ]);
  expect(read(themed('high-to-low'))).toMatchObject({ renderer: SIMPLE });
});
test('a text of 2 MB is not even read, nor one that is not a drawing', () => {
  expect(refusals('['.repeat(2_000_000))[0]).toMatch(/trop long/);
  expect(refusals('{\n"type": "simple",\n}')[0]).toMatch(/ligne 3/);
  expect(refusals('')).toEqual(['Ce texte n’est pas du JSON.']);
  for (const json of ['null', '[1]', '7']) expect(refusals(json)[0], json).toMatch(/n’est pas un rendu/);
});
test('a field that the layer lacks, another shape, and what the policies refuse', () => {
  expect(refusals({ ...values({ value: 'a', symbol }), field1: 'gone' })).toEqual([
    'field1 : la couche n’a pas de champ « gone ».',
  ]);
  const circle = { type: 'esriSMS', style: 'esriSMSCircle', color: [1, 2, 3, 255], size: 8 };
  expect(refusals({ type: 'simple', symbol: circle })[0]).toMatch(/forme/);
  expect(refusals(SIMPLE, () => 'protected')).toEqual(['Une règle de MapStudio protège cette couche.']);
  // Judged as written by hand.
  let judged: unknown;
  read(SIMPLE, ({ style }) => {
    judged = style;
    return undefined;
  });
  expect(judged).toMatchObject({ spec: null, renderer: SIMPLE });
});
