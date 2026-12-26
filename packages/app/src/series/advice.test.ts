import type { SeriesItem } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { seriesTexts } from '../texts/series.ts';
import { toldOf } from './advice.ts';

const say = seriesTexts.board;
const item = (more: Partial<SeriesItem>): SeriesItem => ({
  ...{ n: 1, name: 'Amber', state: 'review', definition: null, failure: null, problems: [] },
  ...{ hasThumbnail: false, ...more },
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
