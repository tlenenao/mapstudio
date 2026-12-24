import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SyncState } from '../persistence/sync.ts';
import type { SaveView } from '../persistence/useSync.ts';
import { momentOf } from './moment.ts';
import { announcementOf, stateText } from './status.ts';

const zone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = 'Europe/Berlin';
});
afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
const now = new Date('2026-01-15T10:00:00Z');
const viewOf = (state: Partial<SyncState>, part: Partial<SaveView> = {}): SaveView => ({
  phase: 'open',
  failure: null,
  content: null,
  state: {
    status: 'saved',
    savedAt: '2026-01-15T09:42:00Z',
    pending: 0,
    unwritten: 0,
    readOnly: false,
    warnings: [],
    ...state,
  },
  ...part,
});
const textOf = (state: Partial<SyncState>, part?: Partial<SaveView>) => stateText(viewOf(state, part), now);

test('moments are those of the reader, with the day when it is not today', () => {
  expect(momentOf('2026-01-15T09:42:00Z', now)).toBe('à 10:42');
  expect(momentOf('2026-01-14T09:42:00Z', now)).toBe('le 14 janvier 2026 à 10:42');
  // Today here, yesterday in UTC.
  expect(momentOf('2026-01-14T23:30:00Z', now)).toBe('à 00:30');
});
test.each<[string, Partial<SyncState>, RegExp]>([
  ['saved', {}, /^Enregistré à 10:42$/],
  ['being written', { status: 'saving', pending: 1, unwritten: 1 }, /^Enregistrement…$/],
  ['written here', { status: 'saving', pending: 1 }, /^Enregistré sur cet appareil$/],
  ['offline', { status: 'offline', pending: 1 }, /^Enregistré sur cet appareil\. .*ne répond pas/],
  // For a moment, at each change: not the time to frighten.
  [
    'offline, being written',
    { status: 'offline', pending: 2, unwritten: 1 },
    /^Enregistré sur cet appareil\./,
  ],
  [
    'offline, written nowhere',
    { status: 'offline', pending: 1, unwritten: 1, warnings: ['storage'] },
    /^Non enregistré\./,
  ],
  [
    'offline, beside an unreadable draft',
    { status: 'offline', pending: 1, unwritten: 1, warnings: ['draft'] },
    /^Non enregistré\./,
  ],
  [
    'offline at the opening',
    { status: 'offline', readOnly: true },
    /^Lecture seule : MapStudio ne répond pas/,
  ],
  ['conflict', { status: 'conflict', pending: 1 }, /^Non enregistré : modifiée ailleurs$/],
  ['rejected', { status: 'rejected', pending: 1 }, /^Non enregistré : refusé/],
  ['locked', { status: 'locked', readOnly: true }, /^Lecture seule : ouverte dans un autre onglet$/],
  ['outdated', { status: 'outdated', readOnly: true }, /^Lecture seule : .*rechargé$/],
])('says %s in words', (_, state, text) => {
  expect(textOf(state)).toMatch(text);
});
// The engine says `saved` as soon as nothing waits, even when nothing is open.
test('never says « Enregistré » while nothing is open', () => {
  expect(textOf({}, { phase: 'opening' })).toBe('Ouverture…');
  expect(textOf({}, { phase: 'failed', failure: 'offline' })).toBe('Non ouverte');
  expect(stateText(null, now)).toBe('Ouverture…');
});
test('announces a failure once, then the return, and nothing at each save', () => {
  const heard: string[] = [];
  let said = '';
  const hear = (state: Partial<SyncState>) => {
    const next = announcementOf(said, viewOf(state));
    if (next !== said) heard.push(next);
    said = next;
  };
  const editing = () => {
    hear({ status: 'saving', pending: 1, unwritten: 1 });
    hear({ status: 'saving', pending: 1 });
    hear({});
  };
  editing();
  editing();
  expect(heard).toEqual([]);
  hear({ status: 'offline', pending: 1 });
  hear({ status: 'offline', pending: 2, unwritten: 1 });
  hear({ status: 'offline', pending: 2 });
  hear({ status: 'saving', pending: 1 });
  hear({});
  editing();
  expect(heard).toEqual([
    'Enregistré sur cet appareil. MapStudio ne répond pas, nouvel essai automatique.',
    'MapStudio répond de nouveau, tout est enregistré.',
  ]);
  // Heard again the next time.
  hear({ status: 'offline', pending: 1 });
  expect(heard).toHaveLength(3);
});
