import {
  changeRequestSchema,
  createRequestSchema,
  type Definition,
  lockRequestSchema,
  pointerOf,
  sharesSchema,
  tabSchema,
  versionRequestSchema,
  withinLimits,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiFailure, parse } from '../failure.ts';
import { drawsOther } from '../maps/check.ts';
import type { Judge } from '../maps/judge.ts';
import type { createStore } from './store.ts';

const uuidSchema = z.uuid();
const paramsSchema = z.object({ id: uuidSchema });
const versionParamsSchema = z.object({ id: uuidSchema, version: uuidSchema });
export const listSchema = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/)
    .transform(Number)
    .pipe(z.number().max(100))
    .default(50),
  before: z.iso
    .datetime()
    .transform((date) => new Date(date))
    .optional(),
  scope: z.enum(['mine', 'shared']).default('mine'),
  // In the title.
  search: z.string().max(200).refine(withinLimits).default(''),
});

// An identifier in another format is that of no infographic.
export const idOf = (request: FastifyRequest) => parse(paramsSchema, request.params, 'not-found').id;
const versionOf = (request: FastifyRequest) => parse(versionParamsSchema, request.params, 'not-found');
export const tabOf = (request: FastifyRequest) => parse(tabSchema, request.headers['x-tab']);

export function definitionRoutes(
  app: FastifyInstance,
  store: ReturnType<typeof createStore>,
  judge: Judge,
): void {
  app.get('/definitions', async (request) => ({
    items: await store.list(request.user, parse(listSchema, request.query)),
  }));
  app.post('/definitions', async (request, reply) => {
    const asked = parse(createRequestSchema, request.body);
    const { definition, from } = asked;
    // One that is not there, or not for this person, gives no right.
    const stored = from
      ? await store.read(request.user, from).catch((error) => {
          if (error instanceof ApiFailure) return null;
          throw error;
        })
      : null;
    // As a change: a map that is not seen now loses no work, and the export judges it.
    const before = stored?.definition ?? { ...definition, pages: [] };
    if (drawsOther(before, definition)) {
      const check = await judge.forChange(request, definition);
      await check(before, definition);
    }
    return reply.code(201).send(await store.create(request.user, asked));
  });
  app.get('/definitions/:id', async (request) => store.read(request.user, idOf(request)));
  app.patch('/definitions/:id', async (request) => {
    const [id, tab] = [idOf(request), tabOf(request)];
    const change = parse(changeRequestSchema, request.body);
    const judgeOf = (next: Definition) => judge.forChange(request, next);
    return { revision: await store.change(request.user, id, tab, change, judgeOf) };
  });
  app.delete('/definitions/:id', async (request, reply) => {
    await store.remove(request.user, idOf(request));
    return reply.code(204).send();
  });

  app.post('/definitions/:id/copy', async (request, reply) =>
    reply.code(201).send(await store.copy(request.user, idOf(request))),
  );

  app.get('/definitions/:id/shares', async (request) => ({
    shares: await store.shares(request.user, idOf(request)),
  }));
  app.put('/definitions/:id/shares', async (request) => {
    const id = idOf(request);
    const result = sharesSchema.safeParse(request.body);
    // Only the path of the first problem: the messages of Zod may repeat a text.
    if (!result.success)
      throw new ApiFailure('invalid', { path: pointerOf(result.error.issues[0]?.path ?? []) });
    return { shares: await store.share(request.user, id, result.data.shares) };
  });

  app.get('/definitions/:id/versions', async (request) => ({
    items: await store.versions(request.user, idOf(request)),
  }));
  app.post('/definitions/:id/versions', async (request, reply) => {
    const id = idOf(request);
    const { name } = parse(versionRequestSchema, request.body);
    return reply.code(201).send(await store.createVersion(request.user, id, name));
  });
  app.get('/definitions/:id/versions/:version', async (request) => {
    const { id, version } = versionOf(request);
    return store.version(request.user, id, version);
  });
  app.post('/definitions/:id/versions/:version/restore', async (request) => {
    const { id, version } = versionOf(request);
    return store.restore(request.user, id, version, tabOf(request));
  });

  app.put('/definitions/:id/lock', async (request) => {
    const [id, tab] = [idOf(request), tabOf(request)];
    const { takeOver = false } = parse(lockRequestSchema, request.body ?? {});
    return store.lock(request.user, id, tab, takeOver);
  });
  app.delete('/definitions/:id/lock', async (request, reply) => {
    await store.unlock(request.user, idOf(request), tabOf(request));
    return reply.code(204).send();
  });
}
