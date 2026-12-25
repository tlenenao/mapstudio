import { expect, test } from 'vitest';
import { mapTexts } from './map.ts';

test('a layer that is missing is named, with the reason and what to do', () => {
  expect(mapTexts.layer('Zones', 'redirected')).toMatch(
    /« Zones ».*renvoie vers une autre adresse.*Demandez/,
  );
  expect(mapTexts.layer('', 'unsupported')).toMatch(/« sans nom ».*KML.*Publiez/);
});
test('a map that is redirected says what to do', () => {
  expect(mapTexts.problems.redirected).toMatch(/autre adresse.*Demandez.*adresse finale/);
});
