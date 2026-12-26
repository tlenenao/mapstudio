import {
  type Answers,
  answersSchema,
  type Definition,
  followModelSchema,
  fromModel,
  type ModelRecord,
  modelOf,
  modelScopeSchema,
  saveModelSchema,
} from '@mapstudio/core';
import type { FakeService } from '../src/persistence/testing/service.ts';

type Version = Pick<ModelRecord, 'name' | 'description' | 'asks' | 'definition'>;
type Kept = Pick<ModelRecord, 'scope' | 'group' | 'canEdit'> & { versions: Version[]; isDeleted: boolean };
/** `taken`: absent, the same version. */
type Origin = { model: string; version: number; taken?: number; answers: Answers };
export type FakeModels = ReturnType<typeof createFakeModels>;
const refuse = (status: number, error: string, more: object = {}) =>
  Response.json({ error, ...more }, { status });

/** The rules of `packages/server/src/models/store.ts`, in memory, for one person. */
export function createFakeModels(service: FakeService) {
  const kept = new Map<string, Kept>();
  const origins = new Map<string, Origin>();
  /** What was asked, but for the readings. */
  const calls: { method: string; path: string; body: unknown }[] = [];
  /** Paths of the calls that fail once. */
  const failing: RegExp[] = [];
  let count = 0;
  const newId = () => `30000000-0000-4000-8000-${String(++count).padStart(12, '0')}`;
  const lastOf = (model: Kept) => model.versions.at(-1) as Version;
  const recordOf = (id: string, model: Kept): ModelRecord => ({
    ...lastOf(model),
    ...{ id, version: model.versions.length, owner: 'demo', updatedAt: '2026-01-10T09:00:00.000Z' },
    ...{ scope: model.scope, group: model.group, canEdit: model.canEdit },
    format: lastOf(model).definition.parameters.format,
  });
  const summaryOf = (id: string, model: Kept) => {
    const { definition: _, ...summary } = recordOf(id, model);
    return summary;
  };
  function save(body: unknown): Version | Response {
    const { definition: id, revision, ...said } = saveModelSchema.parse(body);
    const source = service.find(id);
    if (source.revision !== revision) return refuse(409, 'conflict', { revision: source.revision });
    return { ...said, definition: modelOf(source.definition, said.asks) };
  }
  function answer(method: string, path: string, body: unknown): Response {
    const [, id = '', act] = /^\/api\/models(?:\/([^/]+)(?:\/(.+))?)?$/.exec(path) ?? [];
    if (!id && method === 'GET') {
      const items = [...kept].flatMap(([id, model]) => (model.isDeleted ? [] : [summaryOf(id, model)]));
      return Response.json({ items });
    }
    if (!id) {
      const version = save(body);
      if (version instanceof Response) return version;
      const made = newId();
      kept.set(made, {
        ...{ scope: 'personal', group: null, canEdit: true, versions: [version], isDeleted: false },
      });
      return Response.json({ id: made, version: 1 }, { status: 201 });
    }
    const model = kept.get(id);
    if (!model || model.isDeleted !== (act === 'restore')) return refuse(404, 'not-found');
    if (!act && method === 'GET') return Response.json(recordOf(id, model));
    if (act === 'versions') {
      const version = save(body);
      if (version instanceof Response) return version;
      model.versions.push(version);
      return Response.json({ id, version: model.versions.length }, { status: 201 });
    }
    if (act === 'scope') {
      const asked = modelScopeSchema.parse(body);
      Object.assign(model, { scope: asked.scope, group: asked.scope === 'group' ? asked.group : null });
    } else if (act === 'use') {
      const { version, answers } = body as { version: number; answers: Answers };
      if (version !== model.versions.length)
        return refuse(409, 'conflict', { revision: model.versions.length });
      const made = newId();
      service.seed(made, fromModel(lastOf(model).definition, answersSchema.parse(answers)));
      origins.set(made, { model: id, version, answers });
      return Response.json({ id: made }, { status: 201 });
    } else model.isDeleted = act !== 'restore';
    return new Response(null, { status: 204 });
  }
  function originOf(method: string, id: string, tab: string | null, body: unknown): Response {
    const origin = origins.get(id);
    const model = origin && kept.get(origin.model);
    if (method === 'GET') {
      if (!origin || !model) return Response.json({ model: null });
      const { version, taken = version, answers } = origin;
      const { name } = lastOf(model);
      const latest = model.versions.length;
      const base = version < latest ? model.versions[taken - 1]?.definition : null;
      return Response.json({ model: { id: origin.model, name, version, taken, latest, answers, base } });
    }
    if (!origin) return refuse(404, 'not-found');
    if (service.find(id).lock?.tab !== tab) return refuse(423, 'locked');
    Object.assign(origin, followModelSchema.parse(body));
    return new Response(null, { status: 204 });
  }
  return {
    kept,
    origins,
    calls,
    failing,
    /** A model as the service holds it. Gives its identifier. */
    seed(definition: Definition, changes: Partial<Omit<Version, 'definition'>> & Partial<Kept> = {}): string {
      const { name = 'Fiche', description = '', asks = ['entity', 'period'], ...model } = changes;
      const id = newId();
      kept.set(id, {
        ...{ scope: 'personal', group: null, canEdit: true, isDeleted: false },
        versions: [{ name, description, asks, definition: modelOf(definition, asks) }],
        ...model,
      });
      return id;
    },
    /** A new version of it, the last one unless said. */
    publish(id: string, changes: Partial<Version> = {}): void {
      const model = kept.get(id) as Kept;
      model.versions.push({ ...lastOf(model), ...changes });
    },
    /** Null: not one of its addresses. */
    fetch(method: string, url: string, tab: string | null, sent: string): Response | null {
      const path = new URL(url, 'http://service').pathname;
      const [, definition] = /^\/api\/definitions\/([^/]+)\/model$/.exec(path) ?? [];
      if (!definition && !path.startsWith('/api/models')) return null;
      const body = sent ? JSON.parse(sent) : null;
      if (method !== 'GET') calls.push({ method, path, body });
      const failed = failing.findIndex((one) => one.test(`${method} ${path}`));
      if (failed >= 0) {
        failing.splice(failed, 1);
        return refuse(503, 'unavailable');
      }
      return definition ? originOf(method, definition, tab, body) : answer(method, path, body);
    },
  };
}
