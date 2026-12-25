import {
  idSchema,
  layerUrlSchema,
  mapStyleSchema,
  pointerOf,
  publishRequestSchema,
  retireStyleSchema,
} from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiFailure, parse } from '../failure.ts';
import type { createStyles } from './store.ts';

const listSchema = z.strictObject({ layer: layerUrlSchema });
const paramsSchema = z.object({ id: idSchema });
const publishSchema = publishRequestSchema(mapStyleSchema);
const invalid = (...path: PropertyKey[]) => new ApiFailure('invalid', { path: pointerOf(path) });

export function styleRoutes(app: FastifyInstance, styles: ReturnType<typeof createStyles>): void {
  app.get('/styles', async ({ user, query, log }) => styles.list(user, parse(listSchema, query).layer, log));
  app.post('/styles', async ({ user, body }) => {
    const result = publishSchema.safeParse(body);
    // Only the path of the first problem: the messages of Zod may repeat a text.
    if (!result.success) throw invalid(...(result.error.issues[0]?.path ?? []));
    const { base, content } = result.data;
    if (base && base.id !== content.id) throw invalid('content', 'id');
    const version = (base?.version ?? 0) + 1;
    if (content.version !== version) throw invalid('content', 'version');
    const stranger = content.groups.findIndex((group) => !user.groups.includes(group));
    if (stranger >= 0) throw invalid('content', 'groups', stranger);
    await styles.publish(user, base?.version ?? null, content);
    return { version };
  });
  app.post('/styles/:id/retire', async ({ user, params, body }) => {
    const { id } = parse(paramsSchema, params, 'not-found');
    const { base } = parse(retireStyleSchema, body);
    await styles.retire(user, id, base);
    return { version: base };
  });
}
