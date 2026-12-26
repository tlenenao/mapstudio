import { expect, test } from 'vitest';
import { holdsAddress, withoutAddress } from './index.ts';

test.each([
  ['Voir https://portal.example/x?token=abc ici', 'Voir … ici'],
  ['Voir HTTP://x', 'Voir …'],
  ['Voir https:srv ici', 'Voir … ici'],
  ['Voir http:/srv/x ici', 'Voir … ici'],
  ['Voir https:\\/\\/srv ici', 'Voir … ici'],
  ['Voir https : // srv ici', 'Voir … ici'],
  ['Voir localhost:7443/x', 'Voir …'],
  ['Voir srv:7443', 'Voir …'],
  ['Voir srv/portal/home', 'Voir …'],
  ['Voir portal . x . example', 'Voir …'],
  ['Voir portal.example/arcgis', 'Voir …'],
  ['Voir srv.workshop', 'Voir …'],
  ['Voir //portal/x', 'Voir …'],
  ['Voir \\\\server\\share', 'Voir …'],
  ['Voir https%3A%2F%2Fportal', 'Voir …'],
  ['Voir https%253A%252F%252Fportal', 'Voir …'],
  ['Voir srv/arcgis/rest/services', 'Voir …'],
  ['Voir r/MapServer/0', 'Voir …'],
  ['Voir ftp://x', 'Voir …'],
  ['Dossier C:\\Users\\camille', 'Dossier …'],
  ['Dossier /home/camille', 'Dossier …'],
  ['Écrire à camille@atelier.example', 'Écrire à …'],
  ['Serveur 192.0.2.1', 'Serveur …'],
  ['Carte 0123456789abcdef0123456789abcdef', 'Carte …'],
  ['Clé token=abc fin', 'Clé … fin'],
  ['Clé access_token = abc fin', 'Clé access_… fin'],
  ['Clé token: abc fin', 'Clé … fin'],
  ['Clé token : abc fin', 'Clé … fin'],
  ['Clé token: "abc def" fin', 'Clé … fin'],
  ['Clé "token":"abc" fin', 'Clé "… fin'],
  ['Clé token%3Dabc fin', 'Clé … fin'],
  ['Clé ｔｏｋｅｎ＝abc fin', 'Clé … fin'],
  ['Clé token：abc fin', 'Clé … fin'],
  ['Clé password: abc fin', 'Clé … fin'],
  ['Clé mot de passe : abc fin', 'Clé … fin'],
  ['Le jeton: abc', 'Le …'],
  ['Le pwd=abc', 'Le …'],
  ['Le mdp: abc', 'Le …'],
  ['Le key=abc', 'Le …'],
  ['Le sig=abc', 'Le …'],
  ['Le username: x', 'Le …'],
  ['La clé: SEKRET99 fin', 'La … fin'],
  ['La clé: SEKRET fin', 'La … fin'],
  ['La clé: sekRet fin', 'La … fin'],
  ['La clé: "abc" fin', 'La … fin'],
  ['La clé=abc fin', 'La … fin'],
  ['La signature: ab-cd fin', 'La … fin'],
  ['La clé: abcdefghijklmnopqrst fin', 'La … fin'],
  ['Le user=camille fin', 'Le … fin'],
  ['Voir gisserveur.atelier', 'Voir …'],
  ['Voir été.atelier.example', 'Voir …'],
  ['Voir 2024.workshop.example', 'Voir …'],
  ['Bearer abc.def fin', '… fin'],
  ['Bearer:abc fin', '… fin'],
  ['Bearer%20abc fin', '… fin'],
  ['Bearer+abc fin', '… fin'],
  ['Bea\u200brer abc fin', '… fin'],
  ['Ｂｅａｒｅｒ abc fin', '… fin'],
  ['Clé Basic dXNlcjpw fin', 'Clé … fin'],
  ['Clé Authorization: Basic abc fin', 'Clé …'],
  ['Clé Authorization: Digest abc, suite', 'Clé …'],
])('« %s » goes without its address or its token', (text, left) => {
  expect(withoutAddress(text)).toBe(left);
  expect(holdsAddress(text)).toBe(true);
  expect(holdsAddress(left)).toBe(false);
});
test.each([
  ...['Saint-Remy-en-Bouzemont-Saint-Genest-et-Isson', 'St.Denis', 'Délai, p.ex. en jours', 'Eff.moyen'],
  ...['Taux 2024/2023', 'Logements / habitants', 'Lot n° 3', 'T3/T4', '€/m²', '24h/24', 'Secret : dossiers'],
  ...['Pannes 24/7, vélos et/ou trottinettes', 'S.A.V. de l’atelier, taux de 1.5 %', 'repairs@2', 'Réunion'],
  ...['Vélos/motos/autos', 'De 8:30 à 12:30', 'Hausse de 100 %', 'Fait. Voici la suite…', ''],
  ...['je veux le chiffre clé: total des réparations', 'Chiffre clé: Total', 'mets la clé: durée moyenne'],
  ...['filtre user: tous', 'Mets la signature: bas de page', 'une carte ; légende key: droite'],
  ...['compare janvier.février', 'mets le titre à gauche.enlève la carte', 'montre 2024.puis 2025'],
])('« %s » is a name like another', (text) => {
  expect(withoutAddress(text)).toBe(text);
  expect(holdsAddress(text)).toBe(false);
});
test('a long text is read at once', () => {
  for (const piece of ['a', 'a.', 'a ', ' . a', '/a', 'token', 'token=', '"', 'a:', '%2', '1.', '- '])
    for (const text of [piece.repeat(20_000 / piece.length), `${piece.repeat(20_000 / piece.length)}!`]) {
      const start = performance.now();
      withoutAddress(text);
      expect(performance.now() - start, piece).toBeLessThan(1000);
    }
});
