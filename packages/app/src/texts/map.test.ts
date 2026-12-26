import { expect, test } from 'vitest';
import { mapTexts } from './map.ts';

test('a layer that is missing is named, with the reason and what to do', () => {
  expect(mapTexts.layer('Zones', 'redirected')).toMatch(
    /« Zones ».*renvoie vers une autre adresse.*Demandez/,
  );
  expect(mapTexts.layer('Arbres', 'sign-in-needed')).toMatch(
    /demande une connexion.*Demandez.*ouvrir à tous/,
  );
  expect(mapTexts.layer('', 'unsupported')).toMatch(/« sans nom ».*KML.*Publiez/);
});
test('what waiting does not mend is not said to be tried again', () => {
  expect(mapTexts.problems.unsupported).toMatch(/version/);
  expect(mapTexts.problems['sdk-missing']).toMatch(/fichier.*prévenez/);
  for (const code of ['unsupported', 'sdk-missing'] as const)
    expect(mapTexts.problems[code]).not.toMatch(/[Rr]éessayez/);
});
test('a map that is too heavy is not a server that does not answer', () => {
  expect(mapTexts.problems['too-heavy']).toMatch(/trop de temps à se dessiner.*Réessayez/);
  // Its layers may have nothing to do with it: the computer may be busy.
  expect(mapTexts.problems['too-heavy']).not.toMatch(/lourde|répond/);
  expect(mapTexts.problems.unreachable).toMatch(/ne répond pas.*Réessayez/);
});
test('a map that did not come in time may be that of a slow server', () => {
  expect(mapTexts.problems['too-slow']).toMatch(/serveurs.*Réessayez/);
  expect(mapTexts.problems['too-slow']).not.toMatch(/trop lourde/);
});
test('each failure says what to do, without an address', () => {
  for (const text of Object.values(mapTexts.problems)) {
    expect(text).toMatch(/[A-Z][a-zé]+ez\b|[a-z]+ez\b/);
    expect(text).not.toMatch(/http|token|jeton/i);
  }
});
test('a map that is redirected says what to do', () => {
  expect(mapTexts.problems.redirected).toMatch(/autre adresse.*Demandez.*adresse finale/);
});
