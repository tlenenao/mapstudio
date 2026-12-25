import { expect, test } from 'vitest';
import { mapTexts } from './map.ts';

test('a layer that is missing is named, with the reason and what to do', () => {
  expect(mapTexts.layer('Zones', 'redirected')).toMatch(
    /« Zones ».*renvoie vers une autre adresse.*Demandez/,
  );
  expect(mapTexts.layer('', 'unsupported')).toMatch(/« sans nom ».*KML.*Publiez/);
});
test('what waiting does not mend is not said to be tried again', () => {
  expect(mapTexts.problems.unsupported).toMatch(/version/);
  expect(mapTexts.problems['sdk-missing']).toMatch(/fichier.*prévenez/);
  for (const code of ['unsupported', 'sdk-missing'] as const)
    expect(mapTexts.problems[code]).not.toMatch(/[Rr]éessayez/);
});
test('a map that is redirected says what to do', () => {
  expect(mapTexts.problems.redirected).toMatch(/autre adresse.*Demandez.*adresse finale/);
});
