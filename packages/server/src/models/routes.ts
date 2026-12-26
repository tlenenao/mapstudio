import {
  type Definition,
  followModelSchema,
  modelScopeSchema,
  pointerOf,
  saveModelSchema,
  useModelSchema,
} from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import type { z } from 'zod';
import { idOf, tabOf } from '../definitions/routes.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { Judge } from '../maps/judge.ts';
import type { createModels } from './store.ts';

/** Only the path of the first problem: the messages of Zod may repeat a text. */
function bodyOf<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new ApiFailure('invalid', { path: pointerOf(result.error.issues[0]?.path ?? []) });
  return result.data;
}
/** The same page before anything was on it: each of its maps is then new. */
const emptied = (definition: Definition): Definition => ({
  ...definition,
  pages: definition.pages.map((page) => ({ ...page, blocks: [] })),
});

export function modelRoutes(
  app: FastifyInstance,
  models: ReturnType<typeof createModels>,
  judge: Judge,
): void {
  app.get('/models', async ({ user }) => ({ items: await models.list(user) }));
  app.get('/models/bin', async ({ user }) => ({ items: await models.bin(user) }));
  app.post('/models', async ({ user, body }, reply) =>
    reply.code(201).send(await models.create(user, bodyOf(saveModelSchema, body))),
  );
  app.get('/models/:id', async (request) => models.read(request.user, idOf(request)));
  app.delete('/models/:id', async (request, reply) => {
    await models.remove(request.user, idOf(request));
    return reply.code(204).send();
  });
  app.post('/models/:id/restore', async (request, reply) => {
    await models.restore(request.user, idOf(request));
    return reply.code(204).send();
  });
  app.post('/models/:id/versions', async (request, reply) => {
    const id = idOf(request);
    return reply
      .code(201)
      .send(await models.publish(request.user, id, bodyOf(saveModelSchema, request.body)));
  });
  app.put('/models/:id/scope', async (request, reply) => {
    const id = idOf(request);
    await models.setScope(request.user, id, bodyOf(modelScopeSchema, request.body));
    return reply.code(204).send();
  });
  app.post('/models/:id/use', async (request, reply) => {
    const id = idOf(request);
    const asked = bodyOf(useModelSchema, request.body);
    const prepared = await models.prepare(request.user, id, asked);
    // As a map that is added to a page: with the eyes of this person, and the policies of today.
    const check = await judge.forChange(request, prepared.definition);
    await check(emptied(prepared.definition), prepared.definition);
    return reply.code(201).send(await models.use(request.user, id, asked.version, prepared));
  });

  app.get('/definitions/:id/model', async (request) => models.origin(request.user, idOf(request)));
  app.put('/definitions/:id/model', async (request, reply) => {
    const id = idOf(request);
    await models.follow(request.user, id, tabOf(request), parse(followModelSchema, request.body));
    return reply.code(204).send();
  });
}
