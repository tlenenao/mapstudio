import {
  type ApiError,
  applyPatches,
  type ChangeRequest,
  changeRequestSchema,
  createRequestSchema,
  type Definition,
  DefinitionError,
  type FrozenLayout,
  type JsonPatch,
  parseDefinition,
  SCHEMA_VERSION,
  type VersionSummary,
  versionRequestSchema,
} from '@mapstudio/core';

type Stored = {
  revision: number;
  updatedAt: string;
  definition: Definition;
  layout: FrozenLayout | null;
  changes: Map<string, number>;
  lock: { tab: string; expires: number } | null;
  /** The newest first. */
  versions: (VersionSummary & Pick<Stored, 'definition' | 'layout'>)[];
};
export type Call = { name: string; tab: string; body: unknown; init: RequestInit };
/** What happens to a call. `lost`: the answer only. A number: that status, without any effect. */
export type Fate = 'served' | 'unreachable' | 'lost' | number;

const PAGE = 50;
const LOCK_MS = 15 * 60_000;
const MAX_BYTES = 2 * 1024 * 1024;
const CODES: Record<number, ApiError['error']> = {
  401: 'unauthenticated',
  408: 'unavailable',
  413: 'too-large',
  422: 'style-refused',
  429: 'quota',
  500: 'unreadable',
  503: 'unavailable',
};
class Refusal extends Error {
  readonly status: number;
  readonly body: ApiError;
  constructor(status: number, body: ApiError) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}

/** The rules of `packages/server/src/definitions/store.ts`, in memory, behind `fetch`. */
export function createFakeService() {
  const definitions = new Map<string, Stored>();
  const calls: Call[] = [];
  /** The patches stored, one entry for each revision. */
  const log: { id: string; tab: string; patches: JsonPatch[] }[] = [];
  const now = () => new Date().toISOString();

  const find = (id: string) => {
    const stored = definitions.get(id);
    if (!stored) throw new Refusal(404, { error: 'not-found' });
    return stored;
  };
  const recordOf = (id: string) => {
    const { changes: _, lock: __, versions: ___, ...record } = find(id);
    return { id, ...record };
  };
  function change(id: string, tab: string, request: ChangeRequest) {
    const stored = find(id);
    const known = stored.changes.get(request.changeId);
    if (known !== undefined) return { revision: known };
    if (stored.lock?.tab !== tab) throw new Refusal(423, { error: 'locked' });
    stored.lock.expires = Date.now() + LOCK_MS;
    if (request.schemaVersion !== SCHEMA_VERSION || stored.revision !== request.baseRevision)
      throw new Refusal(409, { error: 'conflict', revision: stored.revision });
    let definition: Definition;
    try {
      definition = applyPatches(parseDefinition(stored.definition), request.patches);
    } catch (error) {
      throw error instanceof DefinitionError ? new Refusal(400, { error: 'invalid' }) : error;
    }
    // Small changes add up.
    if (new TextEncoder().encode(JSON.stringify(definition)).length > MAX_BYTES)
      throw new Refusal(413, { error: 'too-large' });
    stored.definition = definition;
    stored.revision++;
    stored.updatedAt = now();
    stored.layout = request.layout ?? stored.layout;
    stored.changes.set(request.changeId, stored.revision);
    log.push({ id, tab, patches: request.patches });
    return { revision: stored.revision };
  }
  function lock(id: string, tab: string, takeOver: boolean) {
    const stored = find(id);
    const held = stored.lock;
    if (held && held.tab !== tab && !takeOver && held.expires > Date.now())
      return { holder: 'other-tab', expiresAt: new Date(held.expires).toISOString() };
    stored.lock = { tab, expires: Date.now() + LOCK_MS };
    return { holder: 'you', expiresAt: new Date(stored.lock.expires).toISOString() };
  }
  const summaryOf = ({ definition: _, layout: __, ...summary }: Stored['versions'][number]) => summary;
  const versionOf = (id: string, version: string) => {
    const found = find(id).versions.find((each) => each.id === version);
    if (!found) throw new Refusal(404, { error: 'not-found' });
    return found;
  };
  function nameVersion(id: string, body: unknown) {
    const request = versionRequestSchema.safeParse(body);
    if (!request.success) throw new Refusal(400, { error: 'invalid' });
    const { revision, definition, layout, versions } = find(id);
    versions.unshift({
      ...{ id: crypto.randomUUID(), name: request.data.name, revision, author: 'demo', createdAt: now() },
      ...{ definition, layout },
    });
    return summaryOf(versions[0] as Stored['versions'][number]);
  }
  function restore(id: string, version: string, tab: string) {
    const stored = find(id);
    const { definition, layout } = versionOf(id, version);
    if (stored.lock?.tab !== tab) throw new Refusal(423, { error: 'locked' });
    const revision = stored.revision + 1;
    // Stored in the current form.
    Object.assign(stored, { definition: parseDefinition(definition), layout, revision, updatedAt: now() });
    log.push({ id, tab, patches: [] });
    return recordOf(id);
  }
  /** Those of the same moment as the last one come with it. */
  function list(before: string | null) {
    const all = [...definitions]
      .map(([id, { revision, updatedAt, definition }]) => ({
        ...{ id, revision, updatedAt },
        ...{ title: definition.title.text, format: definition.parameters.format },
      }))
      .filter(({ updatedAt }) => before === null || updatedAt < before)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return all.filter(({ updatedAt }, index) => index < PAGE || updatedAt === all[PAGE - 1]?.updatedAt);
  }
  function serve(
    name: string,
    id: string,
    tab: string,
    body: unknown,
    before: string | null,
    version: string,
  ): [number, unknown] {
    if (name === 'GET /') return [200, { items: list(before) }];
    if (name === 'POST /') {
      const request = createRequestSchema.safeParse(body);
      if (!request.success) throw new Refusal(400, { error: 'invalid' });
      const copy = crypto.randomUUID();
      seed(copy, request.data.definition, request.data.layout);
      return [201, recordOf(copy)];
    }
    if (name === 'GET') return [200, recordOf(id)];
    if (name === 'DELETE') {
      find(id);
      definitions.delete(id);
      return [204, null];
    }
    if (name === 'PUT lock')
      return [200, lock(id, tab, (body as { takeOver?: boolean } | null)?.takeOver ?? false)];
    if (name === 'DELETE lock') {
      const stored = find(id);
      if (stored.lock?.tab === tab) stored.lock = null;
      return [204, null];
    }
    if (name === 'GET versions') return [200, { items: find(id).versions.map(summaryOf) }];
    if (name === 'POST versions') return [201, nameVersion(id, body)];
    if (name === 'GET version') {
      const { revision, createdAt, definition, layout } = versionOf(id, version);
      return [200, { id, revision, updatedAt: createdAt, definition, layout }];
    }
    if (name === 'POST version') return [200, restore(id, version, tab)];
    const request = changeRequestSchema.safeParse(body);
    if (!request.success) throw new Refusal(400, { error: 'invalid' });
    return [200, change(id, tab, request.data)];
  }
  function seed(id: string, definition: Definition, layout: FrozenLayout | null = null) {
    definitions.set(id, {
      revision: 1,
      updatedAt: now(),
      definition,
      layout,
      changes: new Map(),
      lock: null,
      versions: [],
    });
  }

  const service = {
    definitions,
    calls,
    log,
    seed,
    find,
    /** Replaced by the tests. A promise holds the call before it is served. */
    fate: (_call: Call): Fate | Promise<Fate> => 'served',
    /** Another device of the same person writes, and gives the lock back. */
    elsewhere(id: string, patches: JsonPatch[]) {
      lock(id, 'elsewhere', true);
      change(id, 'elsewhere', {
        changeId: crypto.randomUUID(),
        baseRevision: find(id).revision,
        schemaVersion: SCHEMA_VERSION,
        label: 'elsewhere',
        assistant: false,
        patches,
        layout: null,
      });
      find(id).lock = null;
    },
    names: () => calls.map(({ name }) => name),
    fetch: (async (input: string, init: RequestInit = {}) => {
      const [, id = '', group, version = ''] =
        /^\/api\/definitions(?:\/([^/?]+))?(?:\/(lock|versions))?(?:\/([^/?]+))?/.exec(input) ?? [];
      // To restore one is the only thing sent to it.
      const part = version ? 'version' : group;
      const before = new URL(input, 'http://service.example').searchParams.get('before');
      const headers = new Headers(init.headers);
      const name = [init.method, id ? part : '/'].filter(Boolean).join(' ');
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      const call = { name, tab: headers.get('x-tab') ?? '', body, init };
      calls.push(call);
      const fate = await service.fate(call);
      if (fate === 'unreachable') throw new TypeError('Failed to fetch');
      if (typeof fate === 'number') return Response.json({ error: CODES[fate] }, { status: fate });
      let answer: Response;
      try {
        // Fastify refuses an empty body that says it is JSON.
        if (body === null && headers.has('content-type')) throw new Refusal(400, { error: 'invalid' });
        const [status, content] = serve(name, id, call.tab, body, before, version);
        answer = status === 204 ? new Response(null, { status }) : Response.json(content, { status });
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        answer = Response.json(error.body, { status: error.status });
      }
      if (fate === 'lost') throw new TypeError('Failed to fetch');
      return answer;
    }) as typeof fetch,
  };
  return service;
}
export type FakeService = ReturnType<typeof createFakeService>;
