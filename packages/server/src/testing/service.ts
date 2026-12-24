import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { type Definition, newDefinition, SCHEMA_VERSION } from '@mapstudio/core';
import type { InjectOptions } from 'fastify';
import { buildServer } from '../app.ts';
import type { Config } from '../config.ts';
import type { openDatabase } from '../database.ts';

export const config: Config = {
  databaseUrl: 'postgres://unused',
  renderUrl: 'http://render.example',
  port: 21030,
  portalUrl: 'https://portal.example/portal',
  clientId: 'mapstudio',
  trustedUrls: ['https://server.example:6443/arcgis'],
  timeZone: 'Etc/UTC',
  indicators: [],
  appDir: resolve(import.meta.dirname, 'app'),
};

export const json = (body: unknown, status = 200) => Response.json(body, { status });
export const INVALID_TOKEN = { error: { code: 498, message: 'Invalid token.', details: [] } };

/** A Portal where the token "token-amber" is that of amber. */
export function fakePortal() {
  const calls: string[] = [];
  const portal = {
    calls,
    answer: async (token: string): Promise<Response> =>
      token.startsWith('token-') ? json({ username: token.slice(6) }) : json(INVALID_TOKEN),
    fetch: (async (_url, init) => {
      const token = new Headers(init?.headers).get('X-Esri-Authorization')?.slice(7) ?? '';
      calls.push(token);
      return portal.answer(token);
    }) as typeof fetch,
  };
  return portal;
}

const up = async () => {};
export function startService(database: ReturnType<typeof openDatabase>['database'], changes: object = {}) {
  const clock = { now: Date.parse('2026-01-15T10:00:00Z') };
  const lines: string[] = [];
  const portal = fakePortal();
  const app = buildServer(
    {
      ping: up,
      render: up,
      database,
      config,
      fetch: portal.fetch,
      now: () => new Date(clock.now),
      newId: () => randomUUID(),
      ...changes,
    },
    { level: 'trace', stream: { write: (line: string) => lines.push(line) } },
  );
  const as =
    (username: string, tab: string = randomUUID()) =>
    async (method: InjectOptions['method'], url: string, payload?: unknown, headers: object = {}) => {
      const response = await app.inject({
        method: method as 'GET',
        url,
        headers: { 'x-esri-authorization': `Bearer token-${username}`, 'x-tab': tab, ...headers },
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
      return {
        status: response.statusCode,
        body: response.body ? response.json() : null,
        headers: response.headers,
      };
    };
  return { app, portal, clock, lines, log: () => lines.join(''), as };
}
export type Call = ReturnType<ReturnType<typeof startService>['as']>;

export const titled = (text: string): Definition => ({
  ...newDefinition('page-1'),
  title: { mode: 'locked', text },
});
export const layoutOf = (key: string) => ({
  version: 1 as const,
  paragraphs: [
    { key, height: 5, lines: [{ runs: [{ text: 'a' }], x: 0, width: 9, baseline: 4, wordSpacing: -0.1 }] },
  ],
});
export const retitle = (text: string, baseRevision: number, changes: object = {}) => ({
  changeId: randomUUID(),
  baseRevision,
  schemaVersion: SCHEMA_VERSION,
  label: 'Changer le titre',
  patches: [{ op: 'replace', path: '/title/text', value: text }],
  layout: null,
  ...changes,
});
/** Creates an infographic and takes its lock. */
export async function open(call: Call, definition = titled('Un')): Promise<string> {
  const { body } = await call('POST', '/api/definitions', { definition, layout: null });
  await call('PUT', `/api/definitions/${body.id}/lock`, {});
  return `/api/definitions/${body.id}`;
}
