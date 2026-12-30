import { QUOTAS, type Quotas, quotaRequestSchema } from '@mapstudio/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiFailure, parse } from '../failure.ts';
import type { QuotaStore } from './store.ts';

export function quotaRoutes(app: FastifyInstance, quotas: QuotaStore, now: () => Date): void {
  // Before the body is read.
  const onRequest = async ({ user }: FastifyRequest) => {
    if (!user.rights.includes('settings')) throw new ApiFailure('forbidden');
  };
  const all = async (): Promise<Quotas> => ({ defaults: QUOTAS, quotas: await quotas.list() });
  app.get('/quotas', { onRequest }, all);
  /** Erases nothing: a lower quota only stops what comes next. */
  app.put('/quotas', { onRequest }, async ({ user, body }) => {
    const { username, kind, value } = parse(quotaRequestSchema, body);
    await quotas.set({ actor: user.username, at: now() }, username, kind, value);
    return all();
  });
}
