import { randomUUID } from 'node:crypto';
import { binPageSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { beforeEach, expect, test } from 'vitest';
import { addEdition } from '../testing/bin.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { layoutOf, open, retitle, startService, titled } from '../testing/service.ts';

const DAY = 86_400_000;
const idOf = (url: string) => url.split('/').at(-1) as string;

describeWithDatabase('the bin', () => {
  const { database } = useDatabase().open();
  const service = startService(database);
  const [amber, jade] = [service.as('amber'), service.as('jade')];
  const missing = { status: 404, body: { error: 'not-found' } };
  const list = async (query = '') => binPageSchema.parse((await amber('GET', `/api/bin${query}`)).body).items;
  const lines = () => database.selectFrom('audit').selectAll().execute();
  beforeEach(async () => {
    await sql`truncate definitions, audit, purge_clock cascade`.execute(database);
  });

  test('holds what its owner deleted, the most recent first, until its day', async () => {
    const [first, second] = [await open(amber, titled('Un')), await open(amber, titled('Deux'))];
    await open(amber, titled('Trois'));
    await amber('DELETE', first);
    const deletedAt = new Date(service.clock.now).toISOString();
    service.clock.now += 1000;
    await amber('DELETE', second);
    const items = await list();
    expect(items.map(({ title }) => title)).toEqual(['Deux', 'Un']);
    expect(items[1]).toEqual({
      id: idOf(first),
      ...{ title: 'Un', format: 'a4-portrait', deletedAt, editions: 0 },
      purgedAt: new Date(Date.parse(deletedAt) + 30 * DAY).toISOString(),
    });
    expect((await list('?limit=1')).map(({ title }) => title)).toEqual(['Deux']);
    expect((await list(`?before=${items[0]?.deletedAt}`)).map(({ title }) => title)).toEqual(['Un']);
    expect((await amber('GET', '/api/bin?limit=0')).status).toBe(400);
    expect((await jade('GET', '/api/bin')).body).toEqual({ items: [] });
  });
  test('gives back everything: content, lines, versions, history', async () => {
    const url = await open(amber);
    await amber('PATCH', url, retitle('Deux', 1, { layout: layoutOf('a') }));
    await amber('POST', `${url}/versions`, { name: 'V' });
    const state = async () => [
      (await amber('GET', url)).body,
      (await amber('GET', `${url}/versions`)).body,
      await database
        .selectFrom('definition_changes')
        .selectAll()
        .where('definition_id', '=', idOf(url))
        .execute(),
    ];
    const before = await state();
    await amber('DELETE', url);
    expect(await amber('POST', `/api/bin/${idOf(url)}/restore`)).toMatchObject({ status: 204, body: null });
    expect(await state()).toEqual(before);
    expect(await list()).toEqual([]);
  });
  test('deletes for good only what is in it, with a line in the audit', async () => {
    const url = await open(amber);
    const path = `/api/bin/${idOf(url)}`;
    expect(await amber('DELETE', path)).toMatchObject(missing);
    expect((await amber('GET', url)).status).toBe(200);
    await amber('DELETE', url);
    expect(await amber('DELETE', path)).toMatchObject({ status: 204, body: null });
    expect(await database.selectFrom('definitions').select('id').execute()).toEqual([]);
    expect(await lines()).toMatchObject([
      { actor: 'amber', action: 'delete-forever', target: idOf(url), detail: { editions: 0 } },
    ]);
    for (const again of [await amber('DELETE', path), await amber('POST', `${path}/restore`)])
      expect(again).toMatchObject(missing);
  });
  test('says why an infographic stays, and asks before its editions go', async () => {
    const url = await open(amber);
    const [id, path] = [idOf(url), `/api/bin/${idOf(url)}`];
    await addEdition(database, id, titled('Un'));
    await amber('DELETE', url);
    expect(await list()).toMatchObject([{ id, editions: 1, purgedAt: null }]);
    expect(await amber('DELETE', path)).toMatchObject({ status: 409, body: { error: 'in-use' } });
    for (const wrong of ['yes', 'delete', '-1', '1.5', ''])
      expect(await amber('DELETE', `${path}?editions=${wrong}`)).toMatchObject({ status: 400 });
    // One was announced: three more came meanwhile.
    for (const name of ['Deux', 'Trois', 'Quatre']) await addEdition(database, id, titled(name));
    for (const told of [0, 1, 5])
      expect(await amber('DELETE', `${path}?editions=${told}`)).toMatchObject({
        ...{ status: 409, body: { error: 'in-use' } },
      });
    expect(await list()).toHaveLength(1);
    expect(await lines()).toEqual([]);
    expect((await amber('DELETE', `${path}?editions=4`)).status).toBe(204);
    expect((await sql`select id from editions`.execute(database)).rows).toEqual([]);
    expect(await lines()).toMatchObject([{ action: 'delete-forever', detail: { editions: 4 } }]);
  });
  test('without its line in the audit, nothing is deleted', async () => {
    const url = await open(amber);
    await amber('DELETE', url);
    await sql`alter table audit rename to audit_away`.execute(database);
    const answer = await amber('DELETE', `/api/bin/${idOf(url)}`);
    await sql`alter table audit_away rename to audit`.execute(database);
    expect(answer.status).toBe(503);
    expect(await list()).toHaveLength(1);
  });
  test('that of another person does not exist', async () => {
    const url = await open(amber);
    await amber('DELETE', url);
    const path = `/api/bin/${idOf(url)}`;
    for (const id of [idOf(url), randomUUID(), 'x'])
      for (const [method, end] of [
        ['POST', '/restore'],
        ['DELETE', ''],
        ['DELETE', '?editions=1'],
      ] as const)
        expect(await jade(method, `/api/bin/${id}${end}`)).toMatchObject(missing);
    expect((await amber('POST', `${path}/restore`)).status).toBe(204);
  });
});
