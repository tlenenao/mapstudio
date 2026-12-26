import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { reasonOf } from '../failure.ts';
import { cookieName } from './routes.ts';
import type { Authorisation, Grants, Jobs } from './store.ts';

const AGAIN = 'Retournez dans l’application et ouvrez de nouveau le lien.';
const RESTART = 'Retournez dans l’application pour relancer ce travail.';
// Status, then what is said.
const PAGES: Record<Authorisation['outcome'] | 'unknown', [number, string, string]> = {
  granted: [200, 'Accord reçu', 'Votre travail va commencer.'],
  'not-authorised': [200, 'Accord refusé', `Le travail n’a pas été lancé. ${RESTART}`],
  'other-person': [
    ...([200, 'Autre compte'] as const),
    `Le compte ouvert dans le portail n’est pas celui qui a demandé ce travail. Il n’a pas été lancé. Dans le portail, connectez-vous avec le bon compte. ${RESTART}`,
  ],
  'too-short': [
    ...([200, 'Accord trop court'] as const),
    'Le portail n’accorde pas les deux heures qu’un travail peut durer. Il n’a pas été lancé. Demandez à la personne qui administre le portail d’autoriser une durée de 130 minutes.',
  ],
  unavailable: [503, 'Portail injoignable', `Le portail n’a pas répondu. ${AGAIN}`],
  unknown: [400, 'Demande non valable', `Cette demande a expiré ou a déjà servi. ${AGAIN}`],
};
/** Nothing received is ever written in it, and it has no script. */
function show(reply: FastifyReply, outcome: keyof typeof PAGES): FastifyReply {
  const [status, title, text] = PAGES[outcome];
  return reply
    .code(status)
    .type('text/html; charset=utf-8')
    .send(
      `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head><body><main><h1>${title}</h1><p>${text}</p><p>Vous pouvez fermer cette fenêtre.</p></main></body></html>`,
    );
}

function cookieFor({ headers }: FastifyRequest, job: string): string | undefined {
  const start = `${cookieName(job)}=`;
  return headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(start))
    ?.slice(start.length);
}

const paramsSchema = z.object({ id: z.uuid() });
// Given twice, a value is a list, and counts for nothing.
const text = z.string().max(4096).optional().catch(undefined);
const returnSchema = z.object({ state: text, code: text, error: z.unknown().optional() });

/**
 * The browser opens these two itself, without the token of the person: the cookie of the job stands for it.
 * Not for HEAD, which would use the state.
 */
export function authorizeRoutes(
  app: FastifyInstance,
  { grants, jobs, wake }: { grants: Grants; jobs: Jobs; wake: () => void },
): void {
  const options = { config: { public: true }, exposeHeadRoute: false };
  const orUnavailable = async (
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => Promise<unknown>,
  ) => {
    try {
      return await work();
    } catch (error) {
      request.log.error({ reason: reasonOf(error) }, 'request failed');
      return show(reply, 'unavailable');
    }
  };

  app.get('/jobs/:id/authorize', options, (request, reply) =>
    orUnavailable(request, reply, async () => {
      const { data } = paramsSchema.safeParse(request.params);
      const cookie = data && cookieFor(request, data.id);
      const address = data && cookie ? await grants.begin(data.id, cookie) : null;
      return address ? reply.redirect(address, 303) : show(reply, 'unknown');
    }),
  );
  app.get('/jobs/return', options, (request, reply) =>
    orUnavailable(request, reply, async () => {
      const { state, code, error } = returnSchema.parse(request.query);
      const answer = { state, code: error === undefined ? code : undefined };
      const done = await grants.finish(answer, (job) => cookieFor(request, job), jobs);
      if (done) request.log.info(done, 'job authorisation');
      if (done?.outcome === 'granted') wake();
      return show(reply, done?.outcome ?? 'unknown');
    }),
  );
}
