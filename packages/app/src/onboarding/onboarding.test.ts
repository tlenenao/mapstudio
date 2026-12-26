import { afterEach, expect, test, vi } from 'vitest';
import { COMMANDS } from '../editor/commands.ts';
import { commandOf } from '../editor/keyboard.ts';
import { exportTexts } from '../texts/export.ts';
import { libraryTexts } from '../texts/library.ts';
import { helpTexts, tourTexts } from '../texts/onboarding.ts';
import { readerTexts } from '../texts/reader.ts';
import { STEPS } from './steps.ts';

const words = [...Object.values(helpTexts.topics), ...Object.values(tourTexts.steps)];

test('two sentences at most, for each panel and each step', () => {
  for (const [title, text] of words) {
    const sentences = text.split(/[.!?](?:\s|$)/).filter(Boolean);
    expect(sentences.length, title).toBeLessThanOrEqual(2);
    expect(text, title).toMatch(/\.$/);
  }
  expect(tourTexts.count(STEPS.length)).toBe('étape 5 sur 5');
});

test('each shortcut that the help tells does what it says', () => {
  const none = { code: '', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false };
  // The words of the help, the keys, and what the table of the keyboard makes of them.
  const told = [
    ['les flèches le déplacent', { key: 'ArrowLeft' }, { kind: 'move' }],
    ['Suppr le supprime', { key: 'Delete' }, { kind: 'delete' }],
    ['Ctrl+0 ajuste la page', { key: '0', ctrlKey: true }, { kind: 'zoom', to: 'fit' }],
    ['Échap désélectionne', { key: 'Escape' }, { kind: 'deselect' }],
    ['Ctrl+Z annule', { key: 'z', ctrlKey: true }, { kind: 'undo' }],
    ['Ctrl+Maj+Z le rétablit', { key: 'Z', ctrlKey: true, shiftKey: true }, { kind: 'redo' }],
    ['Ctrl+] l’avance d’un rang', { key: ']', ctrlKey: true }, { kind: 'stack', to: 'forward' }],
    ['Ctrl+[ le recule', { key: '[', ctrlKey: true }, { kind: 'stack', to: 'backward' }],
    [
      'Ctrl+Alt+Maj+→ le tourne de 15°',
      { key: 'ArrowRight', ctrlKey: true, altKey: true, shiftKey: true },
      { kind: 'turn', by: 15 },
    ],
  ] as const;
  const all = words.map(([, text]) => text).join(' ');
  for (const [phrase, keys, command] of told) {
    expect(all).toContain(phrase);
    expect(commandOf({ ...none, ...keys }), phrase).toMatchObject(command);
  }
  // None is told without a line above, and each is written as in the palette.
  const cited = all.match(/Ctrl\+\S+?(?=[\s,.])|Maj\+\S+|Suppr|Échap|Entrée|Tab\b|flèches/g) ?? [];
  expect(cited.length).toBe(told.length);
  const written = COMMANDS.map(({ keys }) => keys);
  for (const keys of cited.filter((one) => one !== 'flèches')) expect(written).toContain(keys);
});

test('each button that the help names has this name', () => {
  const buttons: string[] = [libraryTexts.create, libraryTexts.blank, readerTexts.copy, exportTexts.open];
  const all = [...words.map(([, text]) => text), tourTexts.waiting, tourTexts.waitingReader].join(' ');
  const cited = [...all.matchAll(/« (.+?) »/g)].map(([, name]) => name);
  expect(new Set(cited)).toEqual(new Set(buttons));
  expect(helpTexts.topics.reader[1]).toContain(`« ${readerTexts.copy} »`);
});

const load = async (storage: unknown) => {
  vi.resetModules();
  vi.stubGlobal('localStorage', storage);
  return import('./tour.ts');
};
afterEach(() => vi.unstubAllGlobals());

test('once ended, the tour is not offered again to the same person, whose name is not kept', async () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const { endTour, isSeen } = await load(storage);
  expect(isSeen('amber')).toBe(false);
  endTour('amber');
  expect(isSeen('amber')).toBe(true);
  expect(isSeen('basil')).toBe(false);
  expect(JSON.stringify([...kept])).not.toMatch(/amber/i);
  expect((await load(storage)).isSeen('amber')).toBe(true);
});
test('a browser that refuses its storage: offered at each load, without an error', async () => {
  const refuse = () => {
    throw new DOMException('refused', 'SecurityError');
  };
  const refused = { getItem: refuse, setItem: refuse };
  const { endTour, isSeen } = await load(refused);
  expect(isSeen('amber')).toBe(false);
  endTour('amber');
  expect(isSeen('amber')).toBe(true);
  expect((await load(refused)).isSeen('amber')).toBe(false);
});
