import { readNoticesSchema } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import type { Dependencies } from '../app.ts';
import { parse } from '../failure.ts';
import { markRead, noticesOf } from './store.ts';

export function noticeRoutes(
  app: FastifyInstance,
  { database, now }: Pick<Dependencies, 'database' | 'now'>,
): void {
  app.get('/notifications', async ({ user }) => noticesOf(database, user, now()));
  app.post('/notifications/read', async ({ user, body }, reply) => {
    await markRead(database, user, parse(readNoticesSchema, body).ids, now());
    return reply.code(204).send();
  });
}
