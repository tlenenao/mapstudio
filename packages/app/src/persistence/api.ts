import type { Auth, AuthError, FreshToken } from '@mapstudio/auth';
import {
  type ApiErrorCode,
  apiErrorSchema,
  type ChangeRequest,
  type ChangeResponse,
  changeResponseSchema,
  copyResponseSchema,
  type Definition,
  type DefinitionRecord,
  type DefinitionSummary,
  definitionRecordSchema,
  definitionSummarySchema,
  EXPORT_WARNINGS_HEADER,
  type ExportOutput,
  type ExportRequest,
  type ExportWarning,
  exportWarningsOf,
  type FrozenLayout,
  type LockResponse,
  lockResponseSchema,
  type RefusalKind,
} from '@mapstudio/core';

const FILE_TYPES: Record<ExportOutput, string> = {
  pdf: 'application/pdf',
  'pdf-accessible': 'application/pdf',
  'pdf-printer': 'application/pdf',
  png: 'image/png',
  svg: 'image/svg+xml',
};
/** `warnings`: what changed in it although it was made. */
export type ExportedFile = { file: Blob; warnings: ExportWarning[] };

/** `shared`: those of the others. `search`: in the title. */
export type ListQuery = { before?: string; scope?: 'mine' | 'shared'; search?: string };
export type ApiClient = {
  /** `signal`: the answer is no longer wanted. */
  list(query?: ListQuery, signal?: AbortSignal): Promise<DefinitionSummary[]>;
  /** `from`: the infographic that it is a copy of. The maps that are there already are not judged again. */
  create(definition: Definition, layout: FrozenLayout | null, from?: string): Promise<DefinitionRecord>;
  read(id: string): Promise<DefinitionRecord>;
  /** `keepalive`: goes on after the page has closed. The browser then takes 64 KB at most. */
  change(id: string, request: ChangeRequest, options?: { keepalive?: boolean }): Promise<ChangeResponse>;
  lock(id: string, takeOver?: boolean): Promise<LockResponse>;
  /** Resolves with the identifier of the copy, which belongs to the person. */
  copy(id: string): Promise<string>;
  /** Into the bin. */
  /** `of`: the tab that held it, when it is not this one. Without effect on the lock of any other. */
  unlock(id: string, of?: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Out of the bin, as it was. */
  restore(id: string): Promise<void>;
  /** The whole file, or a failure: also when its connection is cut midway. `signal`: the person gave up. */
  exportFile(id: string, request: ExportRequest, signal: AbortSignal): Promise<ExportedFile>;
};

/**
 * `offline`: no answer, so the service may have done the work or not.
 * `too-recent`: a definition written by a newer application. This page must be reloaded.
 */
export type FailureCode = ApiErrorCode | 'offline' | 'too-recent';
/** The only error of an `ApiClient`. */
export class ApiFailure extends Error {
  override name = 'ApiFailure';
  readonly code: FailureCode;
  /** The current one, with `conflict` only. */
  readonly revision: number | null;
  /** That of the map, with `map-refused` and `style-refused`. Null when it is not known. */
  readonly block: string | null;
  /** What the service refuses, as a JSON Pointer in the body. With `style-refused`, in the block. */
  readonly path: string | null;
  /** Why, and the key of the layer in its web map, with `style-refused` only. */
  readonly kind: RefusalKind | null;
  readonly layer: string | null;
  constructor(
    code: FailureCode,
    revision: number | null = null,
    block: string | null = null,
    path: string | null = null,
    kind: RefusalKind | null = null,
    layer: string | null = null,
  ) {
    super(`api: ${code}`);
    this.code = code;
    this.revision = revision;
    this.block = block;
    this.path = path;
    this.kind = kind;
    this.layer = layer;
  }
}

export const codeOf = (error: unknown): FailureCode => (error instanceof ApiFailure ? error.code : 'offline');

// Without a limit, one answer that never comes would stop every later send. 1.5 MB take 12 s at 1 Mbit/s.
const TIMEOUT_MS = 60_000;
// The service gives itself 75 s to make the file, then 60 s to send it. The rest is for the document to leave.
const EXPORT_TIMEOUT_MS = 180_000;

async function failureOf(response: Response): Promise<ApiFailure> {
  const body = apiErrorSchema.safeParse(await response.json().catch(() => null));
  if (body.success) {
    const { error, revision, block, path, kind, layer } = body.data;
    return new ApiFailure(error, revision, block, path, kind, layer);
  }
  // A proxy answered, not the service. Only the size would be refused again.
  return new ApiFailure(response.status === 413 ? 'too-large' : 'unavailable');
}

// The service may have made it, and its answer was lost or unreadable. There is no way to ask again without
// the risk of a double: only the person can look.
const UNSURE = new Set<FailureCode>(['offline', 'unavailable', 'too-recent']);
/** After a failed `create`. */
export const mayBeCreated = (error: unknown) => !(error instanceof ApiFailure) || UNSURE.has(error.code);

type RequestDeps = { auth: Pick<Auth, 'freshToken' | 'refresh'>; fetch: typeof fetch; tab: string };
/** `body`: a `Blob` leaves as it is, under its own type. Anything else is written in JSON. */
export type RequestOptions = {
  body?: unknown;
  keepalive?: boolean;
  signal?: AbortSignal;
  tab?: string | undefined;
};
/** Resolves with an accepted answer only. Rejects with an `ApiFailure`. `path`: from the root, `/api/…`. */
export type SignedRequest = (method: string, path: string, options?: RequestOptions) => Promise<Response>;

/** The signed calls to the service, for the client of each group of routes. Of one session: see `createApiClient`. */
export function createRequest(deps: RequestDeps): SignedRequest {
  // Called without a receiver: browsers refuse `deps.fetch(...)`.
  const { auth, fetch } = deps;

  let last: FreshToken | null = null;
  // A page that closes cannot wait for a renewal: the last token is used until its very end.
  const tokenOf = async (keepalive: boolean) => {
    if (!keepalive || !last || last.expiresAt <= Date.now()) last = await auth.freshToken();
    return last;
  };

  return async (method, path, options = {}) => {
    const { body, keepalive = false, signal, tab = deps.tab } = options;
    const isFile = body instanceof Blob;
    const content = isFile ? body : JSON.stringify(body);
    // The renewal of the token takes no signal, and goes on for the others: only this call stops waiting for it.
    const stopped = Promise.withResolvers<never>();
    stopped.promise.catch(() => {});
    const stop = () => stopped.reject(new ApiFailure('offline'));
    // Already over: a token at hand still goes to `fetch`, which refuses.
    if (signal?.aborted) setTimeout(stop);
    signal?.addEventListener('abort', stop, { once: true });
    const send = async (fresh: Promise<{ token: string }>) => {
      const { token } = await Promise.race([fresh, stopped.promise]).catch((error: AuthError) => {
        throw new ApiFailure(error.code === 'session-lost' ? 'unauthenticated' : 'offline');
      });
      const response = await fetch(path, {
        method,
        headers: {
          'X-Esri-Authorization': `Bearer ${token}`,
          'X-Tab': tab,
          // Only with a body: the service refuses an empty one that says it is JSON.
          ...(body === undefined ? {} : { 'Content-Type': isFile ? body.type : 'application/json' }),
        },
        ...(body === undefined ? {} : { body: content }),
        signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
        keepalive,
      }).catch(() => {
        throw new ApiFailure('offline');
      });
      return { response, token };
    };
    try {
      let { response, token } = await send(tokenOf(keepalive));
      if (response.status === 401) {
        last = null;
        ({ response } = await send(auth.refresh(token)));
      }
      if (!response.ok) throw await failureOf(response);
      return response;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
  };
}

/**
 * Of one signed-in session, never kept for the next person: it holds their last token. Every `Sync` that uses
 * it is closed before `signOut()`, after which its calls could only fail.
 */
export function createApiClient(deps: RequestDeps): ApiClient {
  const request = createRequest(deps);
  const call = (method: string, path: string, options?: RequestOptions) =>
    request(method, `/api/definitions${path}`, options);
  // An answer of another shape is not from the service: a proxy, an access point.
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    options?: RequestOptions,
  ): Promise<T> {
    const response = await call(method, path, options);
    try {
      return schema.parse(await response.json());
    } catch (error) {
      const issues = (error as { issues?: { message: string }[] }).issues ?? [];
      const recent = issues.some(({ message }) => message === 'too-recent');
      throw new ApiFailure(recent ? 'too-recent' : 'unavailable');
    }
  }
  const itemsSchema = {
    parse: (input: unknown) => definitionSummarySchema.array().parse((input as { items: unknown }).items),
  };

  return {
    list: (query = {}, signal) => {
      const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value));
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      return ask(itemsSchema, 'GET', params.size > 0 ? `?${params}` : '', {
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    },
    create: (definition, layout, from) =>
      ask(definitionRecordSchema, 'POST', '', { body: { definition, layout, from } }),
    read: (id) => ask(definitionRecordSchema, 'GET', `/${id}`),
    change: (id, request, options) =>
      ask(changeResponseSchema, 'PATCH', `/${id}`, { body: request, ...options }),
    lock: (id, takeOver) =>
      ask(lockResponseSchema, 'PUT', `/${id}/lock`, takeOver ? { body: { takeOver } } : {}),
    unlock: async (id, of) => {
      await call('DELETE', `/${id}/lock`, { keepalive: true, tab: of });
    },
    copy: async (id) => (await ask(copyResponseSchema, 'POST', `/${id}/copy`)).id,
    remove: async (id) => {
      await call('DELETE', `/${id}`);
    },
    restore: async (id) => {
      await request('POST', `/api/bin/${id}/restore`);
    },
    exportFile: async (id, request, stopped) => {
      const signal = AbortSignal.any([stopped, AbortSignal.timeout(EXPORT_TIMEOUT_MS)]);
      const response = await call('POST', `/${id}/exports`, { body: request, signal });
      const file = await response.blob().catch(() => {
        throw new ApiFailure('offline');
      });
      // Not from the service: under its name, it would only look like a broken file.
      if (file.size === 0 || !file.type.startsWith(FILE_TYPES[request.output]))
        throw new ApiFailure('unavailable');
      return { file, warnings: exportWarningsOf(response.headers.get(EXPORT_WARNINGS_HEADER)) };
    },
  };
}
