import type { JobView } from '@mapstudio/core';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiFailure } from '../persistence/api.ts';
import { leaving } from '../persistence/leave.ts';
import { jobTexts } from '../texts/jobs.ts';
import { settleJob } from './settle.ts';

const job = (state: JobView['state']) => ({ id: 'job', title: 'Vélos', state }) as JobView;
const clientOf = (found: JobView | null) => ({
  active: vi.fn(async (_signal?: AbortSignal) => found),
  cancel: vi.fn(async (_id: string, _signal?: AbortSignal) => {}),
});
beforeEach(() => {
  leaving.farewell = 'before';
});

test('a job that waits for the agreement is cancelled, without a question: one given later starts nothing', async () => {
  const [client, ask] = [clientOf(job('prepared')), vi.fn()];
  expect(await settleJob(client, ask)).toBe(true);
  expect(client.cancel).toHaveBeenCalledWith('job', expect.any(AbortSignal));
  expect([ask.mock.calls, leaving.farewell]).toEqual([[], '']);
  client.cancel.mockRejectedValue(new ApiFailure('offline'));
  expect(await settleJob(client, ask)).toBe(true);
  expect(leaving.farewell).toBe(jobTexts.leaving.notCancelled);
});
test('a job in progress: the person decides', async () => {
  for (const [choice, leaves, cancels] of [
    ['stay', false, 0],
    ['go-on', true, 0],
    ['cancel', true, 1],
  ] as const) {
    const client = clientOf(job('running'));
    expect(await settleJob(client, async () => choice as never)).toBe(leaves);
    expect(client.cancel).toHaveBeenCalledTimes(cancels);
  }
});
test('no job, or no answer: nobody is asked', async () => {
  const ask = vi.fn();
  expect(await settleJob(clientOf(null), ask)).toBe(true);
  expect(leaving.farewell).toBe('');
  const silent = clientOf(null);
  silent.active.mockRejectedValue(new ApiFailure('offline'));
  expect(await settleJob(silent, ask)).toBe(true);
  expect([leaving.farewell, ask.mock.calls]).toEqual([jobTexts.leaving.unknown, []]);
});
