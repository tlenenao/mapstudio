import type { SeriesItem } from '@mapstudio/core';
import { adviceOf } from '../export/advice.ts';
import type { BlockProblem } from '../page/compose.ts';
import { jobTexts } from '../texts/jobs.ts';
import { seriesTexts } from '../texts/series.ts';
import { sentence } from '../texts.ts';

const say = seriesTexts.board;

/** What to tell of a page, each thing once: its blocks have no name here. */
export function toldOf({ state, failure, problems, definition }: SeriesItem): string[] {
  if (state === 'failed') return [(failure && say.failures[failure]) || say.failed];
  if (state !== 'review' && state !== 'ready') return [];
  if (!definition) return [say.goneHelp];
  // Written by the service, perhaps of another version: a kind that is not known here has no advice.
  const told = problems.map(({ kind, ...problem }) => {
    if (kind === 'other-entity') return say.otherEntity;
    if (kind === 'lost-image') return say.lostImage;
    return sentence(adviceOf({ ...problem, kind: kind as BlockProblem['kind'] }) ?? '') || say.otherProblem;
  });
  return [...new Set(told)];
}

/** Why the pages that a job left are not there: each reason once. Null: every job went to its end. */
export function whyStopped(items: readonly SeriesItem[]): string | null {
  const stopped = items.filter(({ state }) => state === 'stopped');
  if (stopped.length === 0) return null;
  const reasons = stopped.map(({ failure }) =>
    failure && failure !== 'no-data' ? jobTexts.failures[failure] : say.cancelled,
  );
  return say.stopped(stopped.length, [...new Set(reasons)].join(' '));
}
