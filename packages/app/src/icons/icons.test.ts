import { idSchema, svgNodeSchema } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { findIcons, ICON_IDS, iconFor, loadIcon } from './icons.ts';

test('every pictogram is a drawing without colour', async () => {
  expect(ICON_IDS.length).toBeGreaterThan(200);
  for (const id of ICON_IDS) {
    const { nodes } = (await loadIcon(id)) ?? { nodes: [] };
    expect(nodes.length, id).toBeGreaterThan(0);
    expect(
      nodes.every((node) => svgNodeSchema.validate(node)),
      id,
    ).toBe(true);
    expect(JSON.stringify(nodes), id).not.toMatch(/"(?:fill|stroke)|#/);
  }
});
test('ids and names are unique', async () => {
  expect(ICON_IDS.every((id) => idSchema.validate(id))).toBe(true);
  const icons = await findIcons('');
  expect(icons.map(({ id }) => id)).toEqual(ICON_IDS);
  expect(new Set(ICON_IDS).size).toBe(ICON_IDS.length);
  expect(new Set(icons.map(({ name }) => name)).size).toBe(ICON_IDS.length);
});
test('loads a pictogram by its id, and nothing for any other', async () => {
  expect(await loadIcon('house')).toMatchObject({ id: 'house', name: 'Maison' });
  for (const id of ['__proto__', 'constructor', 'length', '', 'House']) expect(await loadIcon(id)).toBeNull();
});

const idsOf = async (query: string) => (await findIcons(query)).map(({ id }) => id);
test('finds from the start of a word, whatever its accents and capitals', async () => {
  for (const query of ['vélo', 'VELO', 'vél', ' Vélos ', 've\u0301lo'])
    expect((await idsOf(query))[0], query).toBe('person-cycling');
  expect(await idsOf('coeur')).toEqual(await idsOf('cœur'));
  expect(await idsOf('élo')).toEqual([]);
});
test('gives those whose name matches before those with a keyword', async () => {
  const [first, ...others] = await findIcons('maison');
  expect(first).toEqual({ id: 'house', name: 'Maison' });
  expect(others.length).toBeGreaterThan(0);
  const named = [first, ...others].map((icon) => /maison/i.test(icon?.name ?? ''));
  expect(named).toEqual(named.toSorted((a, b) => Number(b) - Number(a)));
});
test('asks for every word that is typed', async () => {
  expect(await idsOf('panneau solaire')).toEqual(['solar-panel']);
  expect(await idsOf('panneau vélo')).toEqual([]);
});
test('gives nothing for an unknown word, and the whole list for no word', async () => {
  for (const query of ['xyzzy', '自転車']) expect(await findIcons(query)).toEqual([]);
  for (const query of ['', '  ']) expect(await findIcons(query)).toHaveLength(ICON_IDS.length);
});
test.each([
  ['chevaux de bois', null],
  ['hôpitaux', 'hospital'],
  ['animaux', 'paw-print'],
  ['travaux', 'construction'],
  ['bureaux', 'building'],
  ['eaux', 'droplet'],
  ['journaux', 'newspaper'],
  ['déchets', 'trash'],
  ['handicap', 'person-wheelchair'],
  ['chômage', 'user-search'],
  ['loyer', 'house'],
])('knows « %s »', async (query, id) => {
  if (id) expect(await idsOf(query)).toContain(id);
  else expect(await idsOf(query)).toEqual([]);
});

test('chooses the same pictogram for the same words, the first word first', async () => {
  const id = await iconFor(['réparation', 'vélo']);
  expect(id).toBe((await idsOf('réparation'))[0]);
  expect(await iconFor(['réparation', 'vélo'])).toBe(id);
  expect(await iconFor(['xyzzy', 'vélo'])).toBe('person-cycling');
});
// Nobody reads the list here: "port" must not choose a door ("porte").
test('chooses from whole words only, and nothing rather than anything', async () => {
  expect(await iconFor(['ports'])).toBe('anchor');
  expect(await iconFor(['vél'])).toBeNull();
  for (const words of [[], [''], ['xyzzy']]) expect(await iconFor(words)).toBeNull();
});
