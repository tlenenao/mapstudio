import type { JobCreated } from '@mapstudio/core';
import { jobPlanSchema } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { Judge } from '../maps/judge.ts';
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
  const { jobs, grants, worker, kinds, store, judge } = deps;

  authorizeRoutes(app, { grants, jobs, wake: worker.wake });
  app.post('/jobs', { bodyLimit: MAX_PLAN_BYTES }, async (request, reply) => {
    const { user, body } = request;
    const plan = parse(jobPlanSchema, body);
    if (!kinds[plan.kind]) throw new ApiFailure('unsupported');
    const { revision, definition } = await store.read(user, plan.definition, 'own');
    if (plan.revision > revision) throw new ApiFailure('invalid');
    if (plan.kind === 'atlas') {
      const maps = await judge.forExport(request, definition, plan.prints, {
        isAtlas: plan.kind === 'atlas',
      });
      const printed = new Set(plan.prints?.map(({ block }) => block));
      if (maps.symmetricDifference(printed).size > 0) throw new ApiFailure('invalid');
    }
    const { id, cookie } = await jobs.create(user.username, plan, definition.title.text, grants.prepare);
    const created: JobCreated = { id, authorize: `/api/jobs/${id}/authorize` };
    return reply.code(201).header('Set-Cookie', cookieOf(id, cookie)).send(created);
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
