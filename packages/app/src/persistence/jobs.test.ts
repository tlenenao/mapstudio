import type { JobPlan } from '@mapstudio/core';
import { describe, expect, test } from 'vitest';
import { ApiFailure, type SignedRequest } from './api.ts';
import { createJobsClient } from './jobs.ts';

const [JOB, OTHER, NOTICE] = ['1', '2', '3'].map(
  (digit) => `${digit.repeat(8)}-0000-4000-8000-000000000000`,
) as [string, string, string];
const at = '2026-01-15T10:00:00.000Z';
const job = {
  ...{ id: JOB, kind: 'series', state: 'failed', title: 'Vélos', done: 0, total: 2, step: null },
  ...{ failure: 'switched-off', createdAt: at, endedAt: at, result: null, series: null },
};
const plan = {} as JobPlan;

/** Answers by « METHOD path », and keeps what was sent. */
function clientOf(answers: Record<string, unknown>) {
  const sent: unknown[] = [];
  const request: SignedRequest = async (method, path, { body } = {}) => {
    sent.push(body ? [`${method} ${path}`, body] : `${method} ${path}`);
    const answer = answers[`${method} ${path}`];
    if (answer instanceof Error) throw answer;
    return answer === undefined ? new Response(null, { status: 204 }) : Response.json(answer);
  };
  return { sent, client: createJobsClient(request) };
}
const notice = (more: object) => ({
  ...{ id: NOTICE, kind: 'job-failed', target: JOB, detail: { failure: 'switched-off' } },
  ...{ createdAt: at, read: false, result: null, ...more },
});

describe('the long jobs of a person', () => {
  test('only opens the address of the job asked for, on this service', async () => {
    const answer = (authorize: string) => clientOf({ 'POST /api/jobs': { id: JOB, authorize } }).client;
    const own = `/api/jobs/${JOB}/authorize`;
    expect((await answer(own).create(plan)).authorize).toBe(own);
    for (const other of ['https://other.example/', `/api/jobs/${OTHER}/authorize`, 'javascript:alert(1)'])
      await expect(answer(other).create(plan)).rejects.toMatchObject({ code: 'unavailable' });
  });
  test('the last one that ended is told until the person closes it', async () => {
    const { client, sent } = clientOf({
      'GET /api/notifications': {
        items: [notice({ kind: 'transferred-to-you', target: null }), notice({})],
      },
      [`GET /api/jobs/${JOB}`]: job,
    });
    expect(await client.ended()).toMatchObject({ id: JOB, failure: 'switched-off' });
    await client.close(JOB);
    expect(sent.at(-1)).toEqual(['POST /api/notifications/read', { ids: [NOTICE] }]);
    const read = clientOf({ 'GET /api/notifications': { items: [notice({ read: true })] } });
    expect(await read.client.ended()).toBeNull();
    await read.client.close(JOB);
    expect(read.sent).not.toContainEqual(expect.arrayContaining(['POST /api/notifications/read']));
  });
  test('one that is gone counts as cancelled, any other failure is told', async () => {
    const refused = (code: 'not-found' | 'offline') =>
      clientOf({ [`DELETE /api/jobs/${JOB}`]: new ApiFailure(code) }).client.cancel(JOB);
    await refused('not-found');
    await expect(refused('offline')).rejects.toMatchObject({ code: 'offline' });
  });
});
