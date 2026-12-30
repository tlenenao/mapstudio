import type { JobCreated, JobPlan } from '@mapstudio/core';
import { jobPlanSchema } from '@mapstudio/core';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { Judge } from '../maps/judge.ts';
import type { SeriesStore } from '../series/store.ts';
import { authorizeRoutes } from './authorize.ts';
import { type Grants, type Jobs, PREPARED_MS } from './store.ts';
import type { createWorker, JobKinds } from './worker.ts';

// Four templates of a million characters, each a JSON text inside another one.
const MAX_PLAN_BYTES = 10 * 1024 * 1024;

export const cookieName = (job: string) => `mapstudio-job-${job}`;
const cookieOf = (job: string, value: string) =>
  `${cookieName(job)}=${value}; Path=/api/jobs; Max-Age=${PREPARED_MS / 1000}; Secure; HttpOnly; SameSite=Lax`;

const listSchema = z.strictObject({ active: z.literal('').optional() });

export type JobRoutesDeps = {
  jobs: Jobs;
  grants: Grants;
  worker: ReturnType<typeof createWorker>;
  kinds: JobKinds;
  store: ReturnType<typeof createStore>;
  judge: Pick<Judge, 'forExport'>;
  series: Pick<SeriesStore, 'requireRoom'>;
};
/** Answers with a job that waits for the agreement of its author. */
export type Prepare = ReturnType<typeof createPrepare>;
export const createPrepare =
  ({ jobs, grants }: Pick<JobRoutesDeps, 'jobs' | 'grants'>) =>
  async (reply: FastifyReply, author: string, plan: JobPlan, title: string) => {
    const { id, cookie } = await jobs.create(author, plan, title, grants.prepare);
    const created: JobCreated = { id, authorize: `/api/jobs/${id}/authorize` };
    return reply.code(201).header('Set-Cookie', cookieOf(id, cookie)).send(created);
  };

/** Null: this service has no key. */
export function jobRoutes(app: FastifyInstance, deps: JobRoutesDeps | null): void {
  if (!deps) {
    const off = async () => {
      throw new ApiFailure('jobs-off');
    };
    app.all('/jobs', off);
    app.all('/jobs/*', off);
    return;
  }
  const { jobs, grants, worker, kinds, store, judge, series } = deps;
  const prepare = createPrepare(deps);

  authorizeRoutes(app, { grants, jobs, wake: worker.wake });
  app.post('/jobs', { bodyLimit: MAX_PLAN_BYTES }, async (request, reply) => {
    const { user, body } = request;
    const plan = parse(jobPlanSchema, body);
    if (!kinds[plan.kind]) throw new ApiFailure('unsupported');
    const { revision, definition } = await store.read(user, plan.definition, 'own');
    if (plan.revision > revision) throw new ApiFailure('invalid');
    if (plan.kind === 'series') {
      if (plan.retry) throw new ApiFailure('invalid');
      await series.requireRoom(user.username);
      // Its maps are drawn by whoever opens a page: nothing is printed here.
      await judge.forExport(request, definition);
    }
    if (plan.kind === 'atlas') {
      const maps = await judge.forExport(request, definition, plan.prints, {
        isAtlas: plan.kind === 'atlas',
      });
      const printed = new Set(plan.prints?.map(({ block }) => block));
      if (maps.symmetricDifference(printed).size > 0) throw new ApiFailure('invalid');
    }
    return prepare(reply, user.username, plan, definition.title.text);
  });
  app.get('/jobs', async ({ user, query }) => ({
    items: await jobs.list(user.username, parse(listSchema, query).active !== undefined),
  }));
  app.get('/jobs/:id', async (request) => jobs.read(request.user.username, idOf(request)));
  app.delete('/jobs/:id', async (request, reply) => {
    await jobs.cancel(request.user.username, idOf(request));
    worker.wake();
    return reply.code(204).send();
  });
}
