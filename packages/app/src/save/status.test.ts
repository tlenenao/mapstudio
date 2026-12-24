import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SyncState } from '../persistence/sync.ts';
import type { SaveView } from '../persistence/useSync.ts';
import { momentOf } from './moment.ts';
import { announcementOf, isKept, stateText } from './status.ts';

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
    revision: 1,
    pending: 0,
    unwritten: 0,
    readOnly: false,
    failure: null,
    warnings: [],
    ...state,
  },
  ...part,
});
const textOf = (state: Partial<SyncState>, part?: Partial<SaveView>) => stateText(viewOf(state, part), now);

test('moments are those of the reader, with the day when it is not today', () => {
  expect(momentOf('2026-01-15T09:42:00Z', now)).toBe('à 10:42');
  expect(momentOf('2026-01-14T09:42:00Z', now)).toBe('le 14 janvier 2026 à 10:42');
  expect(momentOf('2026-01-01T09:42:00Z', now)).toBe('le 1er janvier 2026 à 10:42');
  // Today here, yesterday in UTC.
  expect(momentOf('2026-01-14T23:30:00Z', now)).toBe('à 00:30');
});
test.each<[string, Partial<SyncState>, RegExp]>([
  ['saved', {}, /^Enregistré à 10:42$/],
  ['being written', { status: 'saving', pending: 1, unwritten: 1 }, /^Enregistrement…$/],
  ['written here', { status: 'saving', pending: 1 }, /^Enregistré sur cet appareil$/],
  ['offline', { status: 'offline', pending: 1 }, /^Enregistré sur cet appareil\. .*ne répond pas/],
  [
    'offline, session lost',
    { status: 'offline', pending: 1, failure: 'unauthenticated' },
    /^Enregistré sur cet appareil\. Votre session a expiré/,
  ],
  [
    'offline, too many requests',
    { status: 'offline', pending: 1, failure: 'quota' },
    /^Enregistré sur cet appareil\. MapStudio reçoit trop de demandes/,
  ],
  [
    'offline, written nowhere, session lost',
    { status: 'offline', pending: 1, unwritten: 1, failure: 'unauthenticated', warnings: ['storage'] },
    /^Non enregistré\. Votre session a expiré/,
  ],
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
  [
    'locked, with changes kept here',
    { status: 'locked', readOnly: true, pending: 2 },
    /^Lecture seule : ouverte ailleurs, 2 modifications pas encore enregistrées$/,
  ],
  [
    'deleted',
    { status: 'rejected', pending: 1, failure: 'not-found' },
    /^Non enregistré : supprimée ailleurs$/,
  ],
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
test('a failure is no longer said once it is over, and nothing is said while nothing is open', () => {
  const failed = announcementOf('', viewOf({ status: 'offline', pending: 1 }));
  expect(announcementOf(failed, viewOf({ status: 'conflict', pending: 1 }))).toBe('');
  expect(announcementOf(failed, viewOf({ status: 'saving', pending: 1 }))).toBe(failed);
  expect(announcementOf(failed, viewOf({}, { phase: 'opening' }))).toBe(failed);
});
test('kept: during a write too, but not what a page that only reads never wrote', () => {
  const keptIn = (state: Partial<SyncState>) => isKept(viewOf(state).state);
  expect(keptIn({ pending: 1 })).toBe(true);
  expect(keptIn({ pending: 1, unwritten: 1 })).toBe(true);
  expect(keptIn({ pending: 1, unwritten: 1, warnings: ['storage'] })).toBe(false);
  expect(keptIn({ pending: 1, unwritten: 1, readOnly: true, status: 'locked' })).toBe(false);
  expect(keptIn({ pending: 1, readOnly: true, status: 'locked' })).toBe(true);
});
