import { join } from 'node:path';
import { idSchema, type SvgNode, svgNodeSchema } from '@mapstudio/core';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { findIcons, ICON_IDS, iconFor, loadIcon } from './icons.ts';

/** Coordinates that a drawing reaches, x then y. Of a path: the ends of its commands, not the bulge between two. */
function reached({ tag, attributes }: SvgNode): number[] {
  const { cx = 0, cy = 0, r = 0, x = 0, y = 0, width = 0, height = 0, d = '' } = attributes;
  const { x1 = 0, y1 = 0, x2 = 0, y2 = 0 } = attributes;
  if (tag === 'circle') return [cx - r, cy - r, cx + r, cy + r];
  if (tag === 'rect') return [x, y, x + width, y + height];
  if (tag === 'line') return [x1, y1, x2, y2];
  if (tag !== 'path') throw new Error(`${tag} is not measured`);
  const found: number[] = [];
  let [atX, atY, startX, startY] = [0, 0, 0, 0];
  for (const [, letter = '', values = ''] of d.matchAll(/([a-z])([^a-z]*)/gi)) {
    const command = letter.toLowerCase();
    const numbers = (values.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
    if (command === 'z') [atX, atY] = [startX, startY];
    const size = { a: 7, c: 6, s: 4, q: 4, h: 1, v: 1 }[command] ?? 2;
    if (numbers.length % size !== 0) throw new Error(`${letter}${values} is not read`);
    for (let i = 0; i < numbers.length; i += size) {
      const [fromX, fromY] = letter === command ? [atX, atY] : [0, 0];
      const [last = 0, before = 0] = [numbers[i + size - 1], numbers[i + size - 2]];
      if (command !== 'v') atX = fromX + (command === 'h' ? last : before);
      if (command !== 'h') atY = fromY + last;
      if (command === 'm' && i === 0) [startX, startY] = [atX, atY];
      found.push(atX, atY);
    }
  }
  return found;
}

test('every pictogram is a drawing without colour, inside its square of 24', async () => {
  expect(ICON_IDS.length).toBeGreaterThan(200);
  for (const id of ICON_IDS) {
    const { nodes } = (await loadIcon(id)) ?? { nodes: [] };
    expect(nodes.length, id).toBeGreaterThan(0);
    expect(
      nodes.every((node) => svgNodeSchema.validate(node)),
      id,
    ).toBe(true);
    expect(JSON.stringify(nodes), id).not.toMatch(/"(?:fill|stroke)|#/);
    const places = nodes.flatMap(reached);
    expect(Math.min(...places), id).toBeGreaterThanOrEqual(0);
    expect(Math.max(...places), id).toBeLessThanOrEqual(24);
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

test('the drawings are in a file of their own, with their notices', async () => {
  const built = await build({
    ...{ configFile: false, logLevel: 'silent' },
    build: {
      write: false,
      rolldownOptions: { input: join(import.meta.dirname, 'icons.ts'), preserveEntrySignatures: 'strict' },
    },
  });
  if (!('output' in built)) throw new Error('one build was expected');
  const code = built.output.map((file) => ('code' in file ? file.code : ''));
  const drawings = code.filter((text) => text.includes('Poignée de main'));
  expect(built.output.filter(({ type }) => type === 'chunk')).toHaveLength(2);
  expect(drawings).toHaveLength(1);
  expect(code[0]).not.toContain('Poignée de main');
  for (const text of ['ISC License', 'Lucide Icons and Contributors', 'The MIT License (MIT)', 'Cole Bemis'])
    expect(drawings[0]).toContain(text);
});
