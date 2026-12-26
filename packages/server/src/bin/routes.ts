import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { idOf, listSchema } from '../definitions/routes.ts';
import { parse } from '../failure.ts';
import type { createBin } from './store.ts';

const deletionSchema = z.strictObject({
  editions: z
    .string()
    .regex(/^\d{1,9}$/)
    .default('0'),
});

/** Only for the owner: what others deleted does not exist. */
export function binRoutes(app: FastifyInstance, bin: ReturnType<typeof createBin>): void {
  app.get('/bin', async ({ user, query }) => bin.list(user, parse(listSchema, query)));
  app.post('/bin/:id/restore', async (request, reply) => {
    await bin.restore(request.user, idOf(request));
    return reply.code(204).send();
  });
  app.delete('/bin/:id', async (request, reply) => {
    const id = idOf(request);
    const { editions } = parse(deletionSchema, request.query);
    await bin.deleteForever(request.user, id, Number(editions));
    return reply.code(204).send();
  });
}
