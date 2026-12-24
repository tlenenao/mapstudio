import type { Auth, AuthError } from '@mapstudio/auth';
import {
  type ApiErrorCode,
  apiErrorSchema,
  type ChangeRequest,
  type ChangeResponse,
  changeResponseSchema,
  type Definition,
  type DefinitionRecord,
  type DefinitionSummary,
  definitionRecordSchema,
  definitionSummarySchema,
  type FrozenLayout,
  type LockResponse,
  lockResponseSchema,
} from '@mapstudio/core';

export type ApiClient = {
  list(before?: string): Promise<DefinitionSummary[]>;
  create(definition: Definition, layout: FrozenLayout | null): Promise<DefinitionRecord>;
  read(id: string): Promise<DefinitionRecord>;
  /** `keepalive`: goes on after the page has closed. The browser then takes 64 KB at most. */
  change(id: string, request: ChangeRequest, options?: { keepalive?: boolean }): Promise<ChangeResponse>;
  lock(id: string, takeOver?: boolean): Promise<LockResponse>;
  unlock(id: string): Promise<void>;
  remove(id: string): Promise<void>;
};

/** The only error of an `ApiClient`. `offline`: no answer, so the service may have done the work or not. */
export class ApiFailure extends Error {
  override name = 'ApiFailure';
  readonly code: ApiErrorCode | 'offline';
  /** The current one, with `conflict` only. */
  readonly revision: number | null;
  constructor(code: ApiErrorCode | 'offline', revision: number | null = null) {
    super(`api: ${code}`);
    this.code = code;
    this.revision = revision;
  }
}

// Without a limit, one answer that never comes would stop every later send. 1.5 MB take 12 s at 1 Mbit/s.
const TIMEOUT_MS = 60_000;

async function failureOf(response: Response): Promise<ApiFailure> {
  const body = apiErrorSchema.safeParse(await response.json().catch(() => null));
  if (body.success) return new ApiFailure(body.data.error, body.data.revision ?? null);
  // A proxy answered, not the service. Only the size would be refused again.
  return new ApiFailure(response.status === 413 ? 'too-large' : 'unavailable');
}

export function createApiClient(deps: {
  auth: Pick<Auth, 'freshToken' | 'refresh'>;
  fetch: typeof fetch;
  tab: string;
}): ApiClient {
  // Called without a receiver: browsers refuse `deps.fetch(...)`.
  const { auth, fetch, tab } = deps;

  type Options = { body?: unknown; keepalive?: boolean };
  async function call(method: string, path: string, options: Options = {}): Promise<Response> {
    const { body, keepalive = false } = options;
    const send = async (fresh: Promise<{ token: string }>) => {
      const { token } = await fresh.catch((error: AuthError) => {
        throw new ApiFailure(error.code === 'session-lost' ? 'unauthenticated' : 'offline');
      });
      const response = await fetch(`/api/definitions${path}`, {
        method,
        headers: {
          'X-Esri-Authorization': `Bearer ${token}`,
          'X-Tab': tab,
          // Only with a body: the service refuses an empty one that says it is JSON.
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
        keepalive,
      }).catch(() => {
        throw new ApiFailure('offline');
      });
      return { response, token };
    };
    let { response, token } = await send(auth.freshToken());
    if (response.status === 401) ({ response } = await send(auth.refresh(token)));
    if (!response.ok) throw await failureOf(response);
    return response;
  }
  // An answer of another shape is not from the service: a proxy, an access point.
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    options?: Options,
  ): Promise<T> {
    const response = await call(method, path, options);
    try {
      return schema.parse(await response.json());
    } catch {
      throw new ApiFailure('unavailable');
    }
  }
  const itemsSchema = {
    parse: (input: unknown) => definitionSummarySchema.array().parse((input as { items: unknown }).items),
  };

  return {
    list: (before) => ask(itemsSchema, 'GET', before ? `?${new URLSearchParams({ before })}` : ''),
    create: (definition, layout) => ask(definitionRecordSchema, 'POST', '', { body: { definition, layout } }),
    read: (id) => ask(definitionRecordSchema, 'GET', `/${id}`),
    change: (id, request, options) =>
      ask(changeResponseSchema, 'PATCH', `/${id}`, { body: request, ...options }),
    lock: (id, takeOver) =>
      ask(lockResponseSchema, 'PUT', `/${id}/lock`, takeOver ? { body: { takeOver } } : {}),
    unlock: async (id) => {
      await call('DELETE', `/${id}/lock`, { keepalive: true });
    },
    remove: async (id) => {
      await call('DELETE', `/${id}`);
    },
  };
}
