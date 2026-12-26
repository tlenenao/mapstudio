import { modelOf, newDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { ApiFailure, createRequest } from './api.ts';
import { createModels } from './models.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const SUMMARY = {
  ...{ id: ID, name: 'Fiche', description: '', asks: ['period'], format: 'a4-portrait', version: 2 },
  ...{ updatedAt: '2026-01-10T09:00:00.000Z', owner: 'demo', scope: 'personal', group: null, canEdit: true },
};
const answers = { entity: null, period: { kind: 'year' as const, year: 2025 }, layers: {} };
function open(answer: (path: string) => Response) {
  const calls: string[] = [];
  const fresh = async () => ({ token: 'token', username: 'demo', expiresAt: 0 });
  const fetch = (async (path: string, { method, body }: RequestInit) => {
    calls.push([method, path, body].filter(Boolean).join(' '));
    return answer(path);
  }) as typeof globalThis.fetch;
  return {
    calls,
    models: createModels(createRequest({ auth: { freshToken: fresh, refresh: fresh }, fetch, tab: 't' })),
  };
}

test('each call goes to its address', async () => {
  const definition = modelOf(newDefinition('page-1'), ['period']);
  const { calls, models } = open((path) => {
    if (path === '/api/models') return Response.json({ items: [SUMMARY] });
    if (path.endsWith('/use')) return Response.json({ id: ID });
    if (path.endsWith('/versions')) return Response.json({ id: ID, version: 3 });
    if (path.endsWith('/model')) return Response.json({ model: null });
    if (path === `/api/models/${ID}`) return Response.json({ ...SUMMARY, definition });
    return new Response(null, { status: 204 });
  });
  expect(await models.list()).toEqual([SUMMARY]);
  expect((await models.read(ID)).definition).toEqual(definition);
  const body = { definition: ID, revision: 1, name: 'Fiche', description: '', asks: [] };
  expect(await models.save(body, ID)).toEqual({ id: ID, version: 3 });
  expect(await models.use(ID, { version: 2, answers })).toBe(ID);
  expect(await models.origin(ID)).toBeNull();
  await models.follow(ID, { version: 2, taken: 1, answers });
  await models.setScope(ID, { scope: 'personal' });
  await models.remove(ID);
  await models.restore(ID);
  expect(calls.slice(4).filter((call) => !call.startsWith('GET'))).toEqual([
    `PUT /api/definitions/${ID}/model ${JSON.stringify({ version: 2, taken: 1, answers })}`,
    `PUT /api/models/${ID}/scope {"scope":"personal"}`,
    `DELETE /api/models/${ID}`,
    `POST /api/models/${ID}/restore`,
  ]);
});
test('what an address names stays inside it, and another shape is not an answer', async () => {
  const { calls, models } = open(() => Response.json({ items: [{ name: 'proxy' }] }));
  const code = (promise: Promise<unknown>) =>
    promise.catch((error) => error instanceof ApiFailure && error.code);
  expect(await code(models.read('../definitions'))).toBe('unavailable');
  expect(calls).toEqual(['GET /api/models/..%2Fdefinitions']);
  expect(await code(models.list())).toBe('unavailable');
  const later = open(() =>
    Response.json({ ...SUMMARY, definition: { ...newDefinition('page-1'), schemaVersion: 999 } }),
  );
  expect(await code(later.models.read(ID))).toBe('too-recent');
});
