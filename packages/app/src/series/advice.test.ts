import type { SeriesItem } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { jobTexts } from '../texts/jobs.ts';
import { seriesTexts } from '../texts/series.ts';
import { toldOf, whyStopped } from './advice.ts';

const say = seriesTexts.board;
const item = (more: Partial<SeriesItem>): SeriesItem => ({
  ...{ n: 1, name: 'Amber', state: 'review', definition: '1', failure: null, problems: [] },
  ...{ hasThumbnail: false, isChanged: false, ...more },
});
const problem = (kind: string, detail = '') => ({ block: 'one', kind, detail });

test('each problem is told once, as a sentence', () => {
  const problems = [problem('too-long'), { ...problem('too-long'), block: 'two' }, problem('other-entity')];
  problems.push(problem('lost-image'));
  expect(toldOf(item({ problems }))).toEqual([
    'Le texte est trop long pour son cadre. Raccourcissez-le, ou agrandissez le bloc.',
    say.otherEntity,
    say.lostImage,
  ]);
});
test('a kind that is not known here is still told', () => {
  expect(toldOf(item({ problems: [problem('from-tomorrow')] }))).toEqual([say.otherProblem]);
});
test('why a page is not there; nothing for the others', () => {
  expect(toldOf(item({ state: 'failed', failure: 'no-data' }))).toEqual([say.failures['no-data']]);
  expect(toldOf(item({ state: 'failed', failure: 'lost' }))).toEqual([say.failed]);
  expect(toldOf(item({ state: 'ready' }))).toEqual([]);
});
test('one that its author took away is not one that is ready', () => {
  for (const state of ['ready', 'review'] as const)
    expect(toldOf(item({ state, definition: null, problems: [problem('too-long')] }))).toEqual([
      say.goneHelp,
    ]);
});
test('a series that stopped tells its reason, once', () => {
  expect(whyStopped([item({}), item({ state: 'failed' })])).toBeNull();
  const [cancelled, session] = [item({ state: 'stopped' }), item({ state: 'stopped', failure: 'session' })];
  expect(whyStopped([cancelled])).toBe(
    'Série arrêtée avant la fin : 1 page n’a pas été faite. Le travail a été annulé.',
  );
  expect(whyStopped([session, item({}), session])).toBe(
    `Série arrêtée avant la fin : 2 pages n’ont pas été faites. ${jobTexts.failures.session}`,
  );
});
