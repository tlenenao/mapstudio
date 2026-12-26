import { idSchema, OWN_SKIN, ownSkinSchema, type Skin } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiFailure, parse } from '../failure.ts';
import type { createCatalogue } from './store.ts';

const paramsSchema = z.object({ id: idSchema });

/** The skins that each person imported: colours, fonts and a name that they wrote. Nothing of the Portal. */
export function skinRoutes(
  app: FastifyInstance,
  catalogue: ReturnType<typeof createCatalogue>,
  newId: () => string,
): void {
  app.post('/skins', async (request, reply): Promise<Skin> => {
    const skin = { ...parse(ownSkinSchema, request.body), id: `${OWN_SKIN}${newId()}`, version: 1 };
    await catalogue.addOwn(request.user, skin);
    return reply.code(201).send(skin);
  });
  app.delete('/skins/:id', async (request, reply) => {
    await catalogue.retireOwn(request.user, parse(paramsSchema, request.params, 'not-found').id);
    return reply.code(204).send();
  });
  app.post(
    '/skins/:id/promote',
    {
      onRequest: async ({ user }) => {
        if (!user.rights.includes('settings')) throw new ApiFailure('forbidden');
      },
    },
    async (request, reply): Promise<Skin> => {
      const { id } = parse(paramsSchema, request.params, 'not-found');
      return reply.code(201).send(await catalogue.promote(request.user, id, request.log));
    },
  );
}
