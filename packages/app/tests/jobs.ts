import type { JobPlan, JobView, NoticeList } from '@mapstudio/core';
import type { BrowserContext } from '@playwright/test';
import type { Portal } from './portal.ts';

export const JOB = '10000000-0000-4000-8000-000000000001';
const at = '2026-01-15T09:00:00.000Z';
export const running: JobView = {
  ...{ id: JOB, kind: 'series', state: 'running', title: 'Vélos par secteur', done: 3, total: 12 },
  ...{ step: 'data', failure: null, createdAt: at, endedAt: null, result: null, series: null },
};

export type Jobs = {
  /** The one of the person. */
  job: JobView | null;
  notices: NoticeList['items'];
  isOff: boolean;
  /** The Portal accepts, or the person refuses there. */
  accepts: boolean;
  /** What was asked for, each time. */
  plans: JobPlan[];
  /** Each request, as « METHOD path ». */
  calls: string[];
  unsigned: string[];
  end: (more: Partial<JobView>) => void;
};
/** The jobs of the service, in memory, for the tokens of `portal` only. */
export async function simulateJobs(context: BrowserContext, portal: Portal): Promise<Jobs> {
  const jobs: Jobs = {
    ...{ job: null, notices: [], isOff: false, accepts: true, plans: [], calls: [], unsigned: [] },
    end(more) {
      jobs.job = { ...(jobs.job ?? running), step: null, endedAt: at, ...more } as JobView;
      const kind = more.state === 'done' ? 'job-done' : 'job-failed';
      const notice = { id: crypto.randomUUID(), kind, target: jobs.job.id, detail: {}, createdAt: at };
      const result = { title: jobs.job.title, file: jobs.job.result?.file ?? null, series: jobs.job.series };
      jobs.notices.unshift({ ...notice, read: false, result });
    },
  };
  const isActive = () => !!jobs.job && ['prepared', 'queued', 'running'].includes(jobs.job.state);
  await context.route(/\/api\/(jobs|notifications)(\/|\?|$)/, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const name = `${request.method()} ${pathname.replace('/api/', '').replace(JOB, ':id')}`;
    jobs.calls.push(name);
    if (portal.down.service) return route.abort();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (name === 'GET jobs/:id/authorize') {
      // Opened by the browser itself, then the Portal answers.
      if (jobs.accepts) jobs.job = { ...(jobs.job ?? running), state: 'queued', done: 0, step: null };
      else jobs.end({ state: 'failed', failure: 'not-authorised', done: 0 });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Portail</title>' });
    }
    const token = (request.headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    if (!portal.oauth.accessTokens.has(token)) {
      jobs.unsigned.push(name);
      return json({ error: 'unauthenticated' }, 401);
    }
    if (name === 'GET notifications') return json({ items: jobs.notices });
    if (name === 'POST notifications/read') {
      const { ids } = request.postDataJSON() as { ids: string[] };
      for (const notice of jobs.notices) if (ids.includes(notice.id)) notice.read = true;
      return route.fulfill({ status: 204 });
    }
    if (jobs.isOff) return json({ error: 'jobs-off' }, 503);
    if (name === 'POST jobs') {
      if (isActive()) return json({ error: 'job-running' }, 409);
      const plan = request.postDataJSON() as JobPlan;
      jobs.plans.push(plan);
      jobs.job = { ...running, kind: plan.kind, state: 'prepared', done: 0, step: null };
      return json({ id: JOB, authorize: `/api/jobs/${JOB}/authorize` }, 201);
    }
    if (name === 'GET jobs') return json({ items: isActive() ? [jobs.job] : [] });
    if (!jobs.job) return json({ error: 'not-found' }, 404);
    if (name === 'DELETE jobs/:id') {
      jobs.job = { ...jobs.job, state: 'cancelled', endedAt: at };
      return route.fulfill({ status: 204 });
    }
    return json(jobs.job);
  });
  return jobs;
}
