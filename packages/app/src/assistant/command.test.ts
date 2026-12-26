import { expect, test, vi } from 'vitest';
import type { PaletteContext } from '../editor/commands.ts';
import { askingOf } from './command.ts';

test('what is typed goes to the assistant as it is, and an empty line does not', () => {
  const ask = vi.fn();
  const { entryOf } = askingOf([], ask);
  expect(entryOf('  ')).toBeNull();
  const entry = entryOf(' ce graphique en courbe ');
  expect(entry?.label).toBe('Demander à l’assistant : « ce graphique en courbe »');
  entry?.run({} as PaletteContext);
  expect(ask.mock.calls).toEqual([['ce graphique en courbe']]);
});
test('the chosen blocks are named, and nothing is said without one', () => {
  const about = (...names: string[]) => askingOf(names, () => {}).about;
  expect(about()).toBeNull();
  expect(about('Réparations par mois')).toBe('À propos de : Réparations par mois');
});
