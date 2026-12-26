import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idOf } from '../definitions/routes.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { Prepare } from '../jobs/routes.ts';
import type { SeriesStore } from './store.ts';

const itemSchema = z.strictObject({ id: z.uuid(), n: z.coerce.number().int().min(1).max(1000) });

/** `prepare` missing: this service takes no job, and still shows the series that it made. */
export function seriesRoutes(app: FastifyInstance, series: SeriesStore, prepare: Prepare | null): void {
  app.get('/series/:id', async (request) => series.read(request.user.username, idOf(request)));
  app.get('/series/:id/items/:n/thumbnail', async ({ user, params }, reply) => {
    const { id, n } = parse(itemSchema, params, 'not-found');
    // As for the images: never opened in a tab of the application. `Cache-Control` stays `no-store`.
    return reply
      .type('image/png')
      .header('Content-Disposition', 'attachment')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .send(await series.thumbnail(user.username, id, n));
  });
  const retry = async ({ user }: FastifyRequest, reply: FastifyReply, id: string, n: number | null) => {
    if (!prepare) throw new ApiFailure('jobs-off');
    const { plan, title } = await series.retry(user.username, id, n);
    return prepare(reply, user.username, plan, title);
  };
  app.post('/series/:id/items/:n/retry', async (request, reply) => {
    const { id, n } = parse(itemSchema, request.params, 'not-found');
    return retry(request, reply, id, n);
  });
  // All those that are missing, with one agreement.
  app.post('/series/:id/retry', async (request, reply) => retry(request, reply, idOf(request), null));
}
