import { DEFAULT_THEME, quotasSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, expect, test, vi } from 'vitest';
import { createAssets } from '../assets/store.ts';
import type { User } from '../identity.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { config, fakePortal, open, startService } from '../testing/service.ts';
import { createQuotas } from './store.ts';

const URL = '/api/quotas';
const PDF = () => new Response('%PDF-file', { headers: { 'content-length': '9' } });
const exportBody = {
  output: 'pdf',
  document: {
    ...{ version: 2, title: 'Bilan', language: 'fr', bleed: 0, theme: DEFAULT_THEME },
    ...{ pages: [{ title: 'Page 1', format: 'square', blocks: [] }], files: [] },
    metadata: { author: '', date: '2026-01-15T10:00:00.000Z', revision: 1, sources: [], dataDate: null },
  },
};

describeWithDatabase('the quotas', () => {
  const context = useDatabase();
  const { database } = context.open();
  const portal = fakePortal();
  portal.groups.jade = [config.adminGroupId as string];
  let render = async () => PDF();
  const { as } = startService(database, {
    fetch: async (url: string | globalThis.URL, init: RequestInit) =>
      String(url).startsWith('http://render.example') ? render() : portal.fetch(url, init),
  });
  const set = (username: string, value: unknown, kind = 'exports') =>
    as('jade')('PUT', URL, { username, kind, value });
  const quotas = createQuotas(database);
  afterEach(async () => void (await sql`truncate quotas, exports, assets cascade`.execute(database)));

  test('without any setting, those of the code', async () => {
    const { status, body } = await as('jade')('GET', URL);
    expect([status, quotasSchema.parse(body)]).toEqual([
      200,
      { defaults: { exports: 30, 'storage-mb': 200 }, quotas: [] },
    ]);
    expect(await quotas.of('amber', 'exports')).toBe(30);
  });
  test('the person first, then everyone, then the code; the name as it is', async () => {
    await set('', 10);
    const { status, body } = await set('amber', 50);
    expect(status).toBe(200);
    expect(quotasSchema.parse(body).quotas).toEqual([
      { username: '', kind: 'exports', value: 10 },
      { username: 'amber', kind: 'exports', value: 50 },
    ]);
    const all = () => Promise.all(['amber', 'AMBER', 'violet'].map((name) => quotas.of(name, 'exports')));
    expect(await all()).toEqual([50, 10, 10]);
    expect(await quotas.of('amber', 'storage-mb')).toBe(200);
    await set('amber', 0);
    expect(await all()).toEqual([0, 10, 10]);
    await set('amber', null);
    await set('', null);
    expect(await all()).toEqual([30, 30, 30]);
  });
  test('each change has its line in the audit, and what did not move has none', async () => {
    await sql`truncate audit`.execute(database);
    await set('', 10);
    await set('', 10);
    await set('amber', 0, 'storage-mb');
    await set('amber', null, 'storage-mb');
    await set('amber', null, 'storage-mb');
    const lines = await database.selectFrom('audit').selectAll().orderBy('id').execute();
    expect(lines.map(({ actor, action, target, detail }) => [actor, action, target, detail])).toEqual([
      ['jade', 'quota', null, { kind: 'exports', username: '', value: 10 }],
      ['jade', 'quota', null, { kind: 'storage-mb', username: 'amber', value: 0 }],
      ['jade', 'quota-remove', null, { kind: 'storage-mb', username: 'amber' }],
    ]);
  });
  test('without its line in the audit, a quota does not change', async () => {
    await sql`alter table audit rename to audit_away`.execute(database);
    try {
      expect((await set('amber', 5)).status).toBe(503);
    } finally {
      await sql`alter table audit_away rename to audit`.execute(database);
    }
    expect(await quotas.list()).toEqual([]);
  });
  test.each([
    ['below 0', '', -1, 'exports'],
    ['a half', '', 1.5, 'exports'],
    ['a billion', '', 1e9, 'exports'],
    ['a text', '', '10', 'exports'],
    ['an unknown kind', '', 1, 'cakes'],
    ['a name that PostgreSQL refuses', 'a\0b', 1, 'exports'],
    ['a name without end', 'a'.repeat(129), 1, 'exports'],
  ])('refuses %s, and writes nothing', async (_, username, value, kind) => {
    const { status, body } = await set(username, value, kind);
    expect([status, body]).toEqual([400, { error: 'invalid' }]);
    expect(await quotas.list()).toEqual([]);
  });
  test('neither read nor changed without the right', async () => {
    for (const answer of [
      await as('amber')('GET', URL),
      await as('amber')('PUT', URL, { username: 'amber', kind: 'exports', value: 99 }),
    ])
      expect([answer.status, answer.body]).toEqual([403, { error: 'forbidden' }]);
    expect(await quotas.list()).toEqual([]);
  });
  test('an export: 0 forbids the first one, and only one of two takes the last one', async () => {
    const url = await open(as('amber'));
    const send = async () => {
      const { status, body } = await as('amber')('POST', `${url}/exports`, exportBody).catch(() => ({
        // A file is no JSON.
        ...{ status: 200, body: null },
      }));
      return [status, body?.error];
    };
    await set('amber', 0);
    expect(await send()).toEqual([403, 'forbidden']);
    await set('amber', 1);
    const file = Promise.withResolvers<Response>();
    const asked = vi.fn();
    render = () => {
      asked();
      return file.promise;
    };
    const first = send();
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    expect(await send()).toEqual([503, 'busy']);
    file.resolve(PDF());
    expect(await first).toEqual([200, undefined]);
    expect(await send()).toEqual([429, 'export-quota']);
  });
  test('the images: a lower quota erases nothing, and stops the next one', async () => {
    let id = 0;
    const assets = createAssets({
      ...{ database, quotas, now: () => new Date() },
      newId: () => `00000000-0000-4000-8000-00000000000${id++}`,
    });
    const add = (letter: string) =>
      assets.add({ username: 'amber' } as User, {
        ...{ type: 'image/png', width: 1, height: 1 },
        bytes: Buffer.alloc(600 * 1024, letter),
      });
    await set('', 1, 'storage-mb');
    await add('a');
    await expect(add('b')).rejects.toMatchObject({ code: 'asset-quota' });
    await set('amber', 2, 'storage-mb');
    await add('b');
    await set('amber', 0, 'storage-mb');
    await expect(add('c')).rejects.toMatchObject({ code: 'asset-quota' });
    const { rows } = await sql`select id from assets`.execute(database);
    expect(rows).toHaveLength(2);
  });
});
