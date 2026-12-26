import { type ServerResponse, STATUS_CODES } from 'node:http';
import type { Socket } from 'node:net';
import { securityHeaders } from '@mapstudio/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from './config.ts';
import { ApiFailure, reasonOf } from './failure.ts';
import type { LayerReader } from './files/sources.ts';
import type { User } from './identity.ts';
import type { MapReader } from './maps/web-map.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on every route under /api but the public one. */
    user: User;
    /** A web map, as this person sees it, now or 5 minutes ago at most. The token stays inside. */
    seeMap: (item: string, isFresh: boolean) => ReturnType<MapReader>;
    /** Those of these layers that this person reads, now or 5 minutes ago at most. The token stays inside. */
    readLayers: (sources: readonly string[]) => ReturnType<LayerReader>;
  }
  interface FastifyContextConfig {
    public?: boolean;
    /** The route limits its bodies itself: they do not fit in the total of the others. */
    ownLimit?: boolean;
  }
}

const TOKEN_HEADER = 'x-esri-authorization';
const REQUESTS_PER_MINUTE = 300;
const WRITES_AT_ONCE = 4;
const BYTES_AT_ONCE = 30 * 1024 * 1024;

// In place of those of Fastify, which log the query, and the message and the bytes of an error.
export const serializers = {
  // The route, not the address: what a person typed in it stays out of the log.
  req: (request: FastifyRequest) => ({
    method: request.method,
    route: request.routeOptions?.url ?? 'unknown',
  }),
  err: (error: unknown) => ({ reason: reasonOf(error) }),
};

/** Reads the token, and removes it: nothing after this can log it or pass it on. */
function takeToken({ raw }: FastifyRequest): string | null {
  const header = raw.headers[TOKEN_HEADER];
  delete raw.headers[TOKEN_HEADER];
  // Emptied, not removed: Node counts on their number.
  const pairs = raw.rawHeaders;
  for (let i = 0; i < pairs.length; i += 2) if (pairs[i]?.toLowerCase() === TOKEN_HEADER) pairs[i + 1] = '';
  // Two headers are joined by a comma, and refused.
  return /^Bearer ([\w.~+/=-]{1,4096})$/.exec(String(header))?.[1] ?? null;
}

// ponytail: in memory, by whole minutes. One process only (ADR-30); in the database if there are ever two.
function createLimit(now: () => Date) {
  let minute = 0;
  let counts = new Map<string, number>();
  return ({ username }: User) => {
    const current = Math.floor(now().getTime() / 60_000);
    if (current !== minute) [minute, counts] = [current, new Map()];
    const count = (counts.get(username) ?? 0) + 1;
    counts.set(username, count);
    if (count > REQUESTS_PER_MINUTE) throw new ApiFailure('quota');
  };
}

/**
 * 30 bodies of 2 MB at once stop a service of 300 MB, for everyone. So do 10 of 0.3 MB from one person, wave after
 * wave: 98,000 empty objects take far more memory once read.
 */
function createWriteLimit() {
  const writes = new Map<string, number>();
  let bytes = 0;
  return ({ username }: User, request: FastifyRequest, { raw }: FastifyReply) => {
    // The client left while the Portal answered: no event will give the place back.
    if (raw.closed) return;
    const count = writes.get(username) ?? 0;
    if (count >= WRITES_AT_ONCE) throw new ApiFailure('quota');
    // No more than what is read: a body too large is refused for good, with 413, not for now.
    const limit = request.routeOptions.bodyLimit ?? BYTES_AT_ONCE;
    const { 'transfer-encoding': inPieces, 'content-length': length = 0 } = request.headers;
    const size = inPieces ? limit : Math.min(Number(length), limit);
    if (bytes + size > BYTES_AT_ONCE) throw new ApiFailure('unavailable', { reason: 'BUSY' });
    bytes += size;
    writes.set(username, count + 1);
    // Also when the client leaves.
    raw.once('close', () => {
      bytes -= size;
      const left = (writes.get(username) ?? 1) - 1;
      if (left > 0) writes.set(username, left);
      else writes.delete(username);
    });
  };
}

function failureOf(error: unknown): ApiFailure {
  if (error instanceof ApiFailure) return error;
  const { statusCode = 500 } = error as { statusCode?: number };
  if (statusCode === 413) return new ApiFailure('too-large');
  if (statusCode >= 400 && statusCode < 500) return new ApiFailure('invalid');
  return new ApiFailure('unavailable', { reason: reasonOf(error) });
}

export function createSecurity(config: Config) {
  const headers = securityHeaders([config.portalUrl, ...config.trustedUrls, ...config.publicUrls]);
  // The body is that of ApiError, never a message of PostgreSQL, Zod or Fastify.
  function answerError(error: unknown, request: FastifyRequest, reply: FastifyReply) {
    const failure = failureOf(error);
    if ([500, 503, 504].includes(failure.status))
      request.log.error({ reason: failure.reason }, 'request failed');
    // The headers also here: an address that cannot be decoded reaches no hook.
    return (
      reply
        .headers(headers)
        .header('Cache-Control', 'no-store')
        // A file that fails before its first bytes has left its own type.
        .type('application/json; charset=utf-8')
        .code(failure.status)
        .send(failure.body)
    );
  }
  /** For what Node refuses before any route: a request too slow, or that it cannot read. */
  function answerClientError(error: NodeJS.ErrnoException, socket: Socket): void {
    // As Node does: these bytes would end up in the middle of an answer that has started.
    const { _httpMessage: answer } = socket as Socket & { _httpMessage?: ServerResponse };
    if (error.code !== 'ECONNRESET' && socket.writable && !answer?.headersSent) {
      const [status, code] =
        error.code === 'ERR_HTTP_REQUEST_TIMEOUT' ? [408, 'unavailable'] : [400, 'invalid'];
      const body = JSON.stringify({ error: code });
      const lines = Object.entries({
        ...headers,
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        Connection: 'close',
      }).map(([name, value]) => `${name}: ${value}\r\n`);
      socket.write(`HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\n${lines.join('')}\r\n${body}`);
    }
    socket.destroy(error);
  }
  const tokens = new WeakMap<FastifyRequest, string>();
  return {
    answerError,
    answerClientError,
    /** For every route, those of the application included. */
    protect(app: FastifyInstance): void {
      app.setErrorHandler(answerError);
      app.addHook('onRequest', async (request, reply) => {
        reply.headers(headers);
        const token = takeToken(request);
        if (token) tokens.set(request, token);
      });
    },
    /** For the routes of the API. Before the body is read: a stranger does not fill the memory. */
    requireUser(
      api: FastifyInstance,
      identify: (token: string) => Promise<User | null>,
      readMap: MapReader,
      readLayers: LayerReader,
      now: () => Date,
    ): void {
      const limit = createLimit(now);
      const limitWrites = createWriteLimit();
      api.decorateRequest('user');
      api.decorateRequest('seeMap');
      api.decorateRequest('readLayers');
      api.addHook('onRequest', async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        const token = tokens.get(request);
        tokens.delete(request);
        if (request.routeOptions.config.public) return;
        const user = token ? await identify(token) : null;
        if (!token || !user) throw new ApiFailure('unauthenticated');
        limit(user);
        const { ownLimit } = request.routeOptions.config;
        if (request.method !== 'GET' && request.method !== 'HEAD' && !ownLimit)
          limitWrites(user, request, reply);
        request.user = user;
        request.seeMap = (item, isFresh) => readMap(user, token, item, request.log, isFresh);
        request.readLayers = (sources) => readLayers(user, token, sources, request.log);
      });
    },
  };
}
