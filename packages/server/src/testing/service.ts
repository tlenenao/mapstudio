import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { type Definition, newDefinition, SCHEMA_VERSION } from '@mapstudio/core';
import type { InjectOptions } from 'fastify';
import { buildServer } from '../app.ts';
import type { Config } from '../config.ts';
import type { openDatabase } from '../database.ts';

const zoning = (id: string, parent: string | null) => ({
  id,
  singular: id,
  plural: `${id}s`,
  source: { layerUrl: `https://server.example:6443/arcgis/rest/services/${id}/MapServer/0`, label: id },
  codeField: 'code',
  nameField: 'name',
  parent: parent === null ? null : { zoning: parent, field: `${parent}_code` },
  denominators: [],
  hasShapes: true,
});
export const config: Config = {
  databaseUrl: 'postgres://unused',
  renderUrl: 'http://render.example',
  port: 21030,
  portalUrl: 'https://portal.example/portal',
  clientId: 'mapstudio',
  trustedUrls: ['https://server.example:6443/arcgis'],
  publicUrls: ['https://open.example/arcgis'],
  timeZone: 'Etc/UTC',
  adminGroupId: 'a'.repeat(32),
  dataGroupId: 'd'.repeat(32),
  deployment: {
    zonings: [zoning('zone', 'sector'), zoning('sector', null)],
    licences: [],
    defaultLicence: null,
    projection: null,
    charter: null,
    maps: { printUrl: null, basemap: null, labelFonts: [], freeColors: false },
  },
  jobsKey: null,
  publicUrl: null,
  appDir: resolve(import.meta.dirname, 'app'),
  assistant: null,
};

export const json = (body: unknown, status = 200) => Response.json(body, { status });
export const INVALID_TOKEN = { error: { code: 498, message: 'Invalid token.', details: [] } };

// With status 200, all of them.
export const MISSING_ITEM = {
  error: {
    ...{ code: 400, messageCode: 'CONT_0001', details: [] },
    message: 'Item does not exist or is inaccessible.',
  },
};
export const FORBIDDEN_ITEM = {
  error: {
    ...{ code: 403, messageCode: 'GWM_0003', details: [] },
    message: 'You do not have permissions to access this resource or perform this operation.',
  },
};

/** A Portal where the token "token-amber" is that of amber. */
export function fakePortal() {
  const calls: string[] = [];
  // Identifiers of the groups of each person.
  const groups: Record<string, string[]> = {};
  // The data of each item, for everyone.
  const items: Record<string, unknown> = {};
  const portal = {
    calls,
    groups,
    items,
    answer: async (token: string): Promise<Response> => {
      if (!token.startsWith('token-')) return json(INVALID_TOKEN);
      const username = token.slice(6);
      return json({ username, groups: (groups[username] ?? []).map((id) => ({ id, title: 'Atelier' })) });
    },
    item: async (id: string, token: string): Promise<Response> => {
      if (!token.startsWith('token-')) return json(INVALID_TOKEN);
      return json(Object.hasOwn(items, id) ? items[id] : MISSING_ITEM);
    },
    fetch: (async (url, init) => {
      const token = new Headers(init?.headers).get('X-Esri-Authorization')?.slice(7) ?? '';
      const [, item] = /\/sharing\/rest\/content\/items\/([^/]+)\/data\?/.exec(String(url)) ?? [];
      if (item) return portal.item(item, token);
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
/** With these texts, each in its block: only their lines are saved. */
export function written(title: string, ...texts: string[]): Definition {
  const definition = titled(title);
  const blocks = texts.map((text, order) => ({
    ...{ id: `text-${order}`, type: 'text', role: 'body', mode: 'locked', alt: null, group: null },
    text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
    placement: { mode: 'grid', slot: 'main', order, span: null },
  }));
  definition.pages[0]?.blocks.push(...(blocks as Definition['pages'][number]['blocks']));
  return definition;
}
export const layoutOf = (key: string, text = 'a') => ({
  version: 1 as const,
  paragraphs: [
    { key, height: 5, lines: [{ runs: [{ text }], x: 0, width: 9, baseline: 4, wordSpacing: -0.1 }] },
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
/** With one image block for each of these. */
export function withImages(title: string, assets: readonly string[]): Definition {
  const definition = titled(title);
  const blocks = assets.map((asset, order) => ({
    ...{
      id: `photo-${order}`,
      type: 'image',
      mode: 'locked',
      alt: 'Un atelier',
      group: null,
      asset,
      tone: 'original',
    },
    placement: { mode: 'grid', slot: 'main', order, span: null },
    crop: { x: 0, y: 0, width: 1, height: 1 },
  }));
  definition.pages[0]?.blocks.push(...(blocks as Definition['pages'][number]['blocks']));
  return definition;
}
