import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { createPlaces } from '../assets/routes.ts';
import { idOf } from '../definitions/routes.ts';
import type { createStore } from '../definitions/store.ts';
import { ApiFailure } from '../failure.ts';
import type { createFiles } from './store.ts';

const READS_AT_ONCE = 4;
// A proxy takes the file at once.
const TAKING_MS = 60_000;

export function fileRoutes(
  app: FastifyInstance,
  files: ReturnType<typeof createFiles>,
  store: ReturnType<typeof createStore>,
): void {
  const takeRead = createPlaces(READS_AT_ONCE);
  app.get('/files/:id', async (request, reply) => {
    const { user } = request;
    const id = idOf(request);
    const { raw } = reply;
    if (takeRead(user, raw)) {
      const timer = setTimeout(() => {
        // The answer has started: nothing else tells why it stops.
        request.log.error({ reason: 'FILE_NOT_TAKEN' }, 'request failed');
        raw.destroy();
      }, TAKING_MS);
      raw.once('close', () => clearTimeout(timer));
    }
    const { owner, definition, type, size } = await files.find(id);
    // That of another person does not exist, nor does one of an infographic in the bin, or only shared with them.
    if (owner !== user.username) throw new ApiFailure('not-found');
    if (definition) await store.requireAccess(user, definition, 'own');
    return (
      reply
        .type(type)
        .header('Content-Length', size)
        // As for the images: never opened in a tab of the application, and it would run nothing. `Cache-Control` stays
        // `no-store`.
        .header('Content-Disposition', 'attachment')
        .header('Content-Security-Policy', "default-src 'none'; sandbox")
        .header('Cross-Origin-Resource-Policy', 'same-origin')
        .send(Readable.from(files.pieces(id)))
    );
  });
}
