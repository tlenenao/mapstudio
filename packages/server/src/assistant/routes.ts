import { Readable } from 'node:stream';
import { type TurnEvent, turnRequestSchema } from '@mapstudio/core';
import type { FastifyInstance } from 'fastify';
import type { Dependencies } from '../app.ts';
import { ApiFailure, parse, reasonOf } from '../failure.ts';
import { createCalls } from './calls.ts';
import { type Outcome, type Provider, takeTurn, type Usage } from './gateway.ts';
import { PROMPT_VERSION } from './prompt.ts';
import { type AssistantSettings, createProvider } from './providers.ts';
import { RECORDINGS } from './recordings.ts';
import { createSimulated } from './simulated.ts';

export type AssistantConfig = AssistantSettings & { perDay: number };

const CALLS_AT_ONCE = 10;
const MAX_BYTES = 128 * 1024;
// The browser gives up after 20 seconds without a line.
const BEAT_MS = 5000;
const LEFT = 'CLIENT_LEFT';
// Pasted by mistake. `%3D`: inside another address.
const SECRET = /token(=|%3D)\S|\bBearer\s+\S/i;

const line = (event: TurnEvent) => `${JSON.stringify(event)}\n`;

/** The same pieces, with an empty one after each silence: the words come first, then the actions, which nobody sees. */
export async function* withBeats(pieces: AsyncGenerator<string, Outcome>): AsyncGenerator<string, Outcome> {
  for (;;) {
    const next = pieces.next();
    for (;;) {
      let timer: NodeJS.Timeout | undefined;
      const beat = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), BEAT_MS);
      });
      const result = await Promise.race([next, beat]).finally(() => clearTimeout(timer));
      if (result?.done) return result.value;
      yield result?.value ?? '';
      if (result) break;
    }
  }
}

/** Throws ConfigurationError at the start of the service. */
export function assistantRoutes(app: FastifyInstance, settings: AssistantConfig, dependencies: Dependencies) {
  const { portalUrl } = dependencies.config;
  const provider: Provider =
    settings.provider === 'simulated'
      ? createSimulated(RECORDINGS)
      : createProvider(settings, { ...dependencies, portalUrl });
  const calls = createCalls(dependencies, settings.perDay);
  // The person of each call in progress. In memory: one process only (ADR-30).
  const running = new Set<string>();

  app.post('/assistant/turns', { bodyLimit: MAX_BYTES }, async ({ body, user, log }, reply) => {
    const { username } = user;
    const turn = parse(turnRequestSchema, body);
    if (SECRET.test(turn.request)) throw new ApiFailure('invalid', { path: '/request' });
    if (turn.history.some(({ request }) => SECRET.test(request)))
      throw new ApiFailure('invalid', { path: '/history' });
    if (running.size >= CALLS_AT_ONCE || running.has(username)) throw new ApiFailure('busy');
    running.add(username);
    const close = await calls
      .open({
        ...{ author: username, provider: provider.name, model: provider.model },
        ...{ prompt_version: PROMPT_VERSION, step: turn.step, repaired: turn.repair !== null },
      })
      .catch((error) => {
        running.delete(username);
        throw error;
      });

    let isOver = false;
    /** Once: the place is given back, and the row says how it ended. */
    const end = async (status: Parameters<typeof close>[0], usage: Usage = null) => {
      if (isOver) return;
      isOver = true;
      running.delete(username);
      await close(status, usage).catch((error) =>
        log.error({ reason: reasonOf(error) }, 'assistant call not written'),
      );
    };
    const stop = new AbortController();
    const leave = () => {
      stop.abort(new ApiFailure('unavailable', { reason: LEFT }));
      void end('left');
    };
    reply.raw.once('close', leave);
    // While the database answered: no event will say it.
    if (reply.raw.closed) leave();

    async function* lines() {
      try {
        // At once: the answer has started.
        yield line({ say: '' });
        const pieces = withBeats(takeTurn({ ...turn, step: turn.step as 1 | 2 | 3 }, provider, stop.signal));
        let next = await pieces.next();
        for (; !next.done; next = await pieces.next()) yield line({ say: next.value });
        const { text, usage, isValid } = next.value;
        // Before the last line: the browser may ask again as soon as it has it.
        await end(isValid ? 'valid' : 'invalid', usage);
        yield line({ text });
      } catch (error) {
        if (stop.signal.aborted) return;
        const failure = error instanceof ApiFailure ? error : new ApiFailure('unavailable');
        log.warn({ reason: reasonOf(error) }, 'assistant call failed');
        await end(failure.code);
        yield line({ error: failure.code });
      }
    }
    return reply.type('application/x-ndjson').header('X-Accel-Buffering', 'no').send(Readable.from(lines()));
  });
}
