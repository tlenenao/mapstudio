import { randomUUID } from 'node:crypto';
import { type Definition, newDefinition } from '@mapstudio/core';
import { sql } from 'kysely';
import { afterEach, expect, test } from 'vitest';
import { indicatorOf } from '../../../core/src/create/testing/index.ts';
import { createFiles } from '../files/store.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { fakePortal, json, open, startService, titled } from '../testing/service.ts';

const layerOf = (name: string) => `https://server.example:6443/arcgis/rest/services/${name}/MapServer/0`;
const GROUP = 'b'.repeat(32);
const NO_ACCESS = { status: 403, body: { error: 'no-source-access' } };
const MISSING = { status: 404, body: { error: 'not-found' } };
const DESCRIPTION = { id: 0, name: 'Atelier', type: 'Feature Layer', capabilities: 'Query' };
const UNKNOWN = { status: 503, body: { error: 'unavailable' } };
const DENIED = { error: { code: 403, message: 'Titre secret' } };

describeWithDatabase('the editions and the files of others', () => {
  const { database } = useDatabase().open();
  const portal = fakePortal();
  const asked: { url: string; token: string }[] = [];
  const layers = { answer: async (_url: string): Promise<Response> => json(DESCRIPTION) };
  const fetch = async (url: URL | string, init: RequestInit) => {
    if (String(url).startsWith('https://portal.example/')) return portal.fetch(url, init);
    asked.push({ url: String(url), token: new Headers(init.headers).get('x-esri-authorization') ?? '' });
    expect(init.redirect).toBe('error');
    return layers.answer(String(url));
  };
  const service = startService(database, { fetch });
  const { clock } = service;
  const files = createFiles({ database, now: () => new Date(clock.now), newId: () => randomUUID() });
  afterEach(async () => {
    layers.answer = async () => json(DESCRIPTION);
    asked.length = 0;
    clock.now += 60_000;
    await database.deleteFrom('catalogue_entries').execute();
  });

  const newPerson = (groups: string[] = []) => {
    const username = `person-${randomUUID()}`;
    portal.groups[username] = groups;
    return { username, call: service.as(username) };
  };
  const keep = (owner: string, definition: string, edition: string | null, output: 'document' | 'pdf') => {
    const type = output === 'pdf' ? 'application/pdf' : 'application/json';
    const file = files.open({ owner, definition, edition, output, type, job: null, expiresAt: null });
    return database.transaction().execute(async (trx) => {
      await file.add(Buffer.from('{"secret":1}'));
      return (await file.finish(trx)).id;
    });
  };
  /** An infographic with a frozen edition, shared with the group. */
  async function shared(sources: string[], definition: Definition = titled('Titre secret')) {
    const owner = newPerson();
    const url = await open(owner.call);
    const id = url.split('/').at(-1) as string;
    const edition = randomUUID();
    await database
      .insertInto('editions')
      .values({
        ...{ id: edition, definition_id: id, revision: 1, name: 'Janvier', author: owner.username, sources },
        ...{ definition: JSON.stringify(definition), results: '[]', created_at: new Date(clock.now) },
      })
      .execute();
    await sql`insert into definition_shares values (${id}::uuid, ${GROUP}, true, now())`.execute(database);
    const document = await keep(owner.username, id, edition, 'document');
    const pdf = await keep(owner.username, id, edition, 'pdf');
    return { owner, reader: newPerson([GROUP]), url, id, edition, document, pdf };
  }
  type Shared = Awaited<ReturnType<typeof shared>>;
  const paths = ({ url, edition, document, pdf }: Shared) => ({
    list: `${url}/editions`,
    record: `/api/editions/${edition}`,
    document: `/api/files/${document}`,
    pdf: `/api/files/${pdf}`,
  });
  const get = async ({ username }: { username: string }, url: string) => {
    const headers = { 'x-esri-authorization': `Bearer token-${username}` };
    const { statusCode, payload } = await service.app.inject({ method: 'GET', url, headers });
    return { status: statusCode, body: JSON.parse(payload) };
  };
  const filesOf = async (person: { username: string }, one: Shared) =>
    (await get(person, paths(one).list)).body.items.map(({ files }: { files: unknown[] }) => files.length);
  /** Refused everything but the names. */
  async function expectClosed(person: { username: string }, one: Shared) {
    const { list, record, document, pdf } = paths(one);
    for (const url of [record, document, pdf]) expect(await get(person, url)).toEqual(NO_ACCESS);
    expect((await get(person, list)).body.items).toMatchObject([
      { name: 'Janvier', files: [], closed: 'refused' },
    ]);
  }

  const protect = async (layerUrl: string) => {
    const content = indicatorOf('other', { source: { layerUrl, label: 'Atelier' }, disclosureThreshold: 5 });
    await database
      .insertInto('catalogue_entries')
      .values({
        ...{ kind: 'indicator', id: 'other', version: 1, content: JSON.stringify(content) },
        ...{ retired: true, created_at: new Date() },
      })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
  };

  test('a reader of every layer gets the edition and its files; the token goes to these layers alone', async () => {
    const one = await shared([layerOf('repairs'), layerOf('stock')]);
    const { list, record, document, pdf } = paths(one);
    for (const url of [document, pdf]) expect((await get(one.reader, url)).body).toEqual({ secret: 1 });
    expect((await get(one.reader, record)).status).toBe(200);
    expect((await get(one.reader, list)).body.items).toMatchObject([{ files: [{}, {}] }]);
    // Once for all of these.
    const token = `Bearer token-${one.reader.username}`;
    expect(asked).toEqual(['repairs', 'stock'].map((name) => ({ url: `${layerOf(name)}?f=json`, token })));
    for (const word of ['token-', 'secret', one.reader.username, 'repairs'])
      expect(service.log()).not.toContain(word);
  });
  test('the owner is asked nothing', async () => {
    const one = await shared([layerOf('repairs')]);
    layers.answer = async () => json(DENIED);
    for (const url of Object.values(paths(one))) expect((await get(one.owner, url)).status).toBe(200);
    expect(await filesOf(one.owner, one)).toEqual([2]);
    expect(asked).toEqual([]);
  });
  test('one layer that is refused closes them all, and the log tells a code and a time', async () => {
    const one = await shared([layerOf('repairs'), layerOf('stock')]);
    layers.answer = async (url) => json(url.includes('stock') ? DENIED : DESCRIPTION);
    await expectClosed(one.reader, one);
    expect(service.lines.some((line) => line.includes('layer not read'))).toBe(true);
    for (const word of ['token-', 'secret', one.reader.username, 'stock'])
      expect(service.log()).not.toContain(word);
  });
  test('a layer outside the trusted servers is refused without a request', async () => {
    const one = await shared(['https://elsewhere.example/rest/services/repairs/MapServer/0']);
    await expectClosed(one.reader, one);
    expect(asked).toEqual([]);
  });
  test('a page without any layer is open to its readers', async () => {
    const one = await shared([]);
    expect((await get(one.reader, paths(one).pdf)).status).toBe(200);
    expect(asked).toEqual([]);
  });
  test('a page with a map is closed: nobody can say which layers its picture shows', async () => {
    const definition = newDefinition('page-1');
    const map = { id: 'map-1', type: 'map', webmap: 'c'.repeat(32), layers: [] };
    definition.pages[0]?.blocks.push(map as unknown as (typeof definition.pages)[0]['blocks'][0]);
    const one = await shared([], definition);
    for (const url of [paths(one).document, paths(one).pdf])
      expect(await get(one.reader, url)).toEqual(NO_ACCESS);
    expect(await filesOf(one.reader, one)).toEqual([0]);
    expect((await get(one.owner, paths(one).pdf)).status).toBe(200);
  });
  test('a layer protected since is closed to the readers, not to the owner', async () => {
    const one = await shared([layerOf('repairs')]);
    expect((await get(one.reader, paths(one).pdf)).status).toBe(200);
    // Written in another way: the same layer.
    await protect('https://server.example/arcgis/rest/services/Repairs/FeatureServer/0');
    await expectClosed(one.reader, one);
    expect((await get(one.owner, paths(one).pdf)).status).toBe(200);
  });

  test('a layer protected while the layers answer is closed too', async () => {
    const one = await shared([layerOf('repairs')]);
    layers.answer = async () => {
      await protect(layerOf('repairs'));
      return json(DESCRIPTION);
    };
    expect(await get(one.reader, paths(one).pdf)).toEqual(NO_ACCESS);
  });
  test('a layer that does not answer is not a refusal: the person may try again, a stranger still learns nothing', async () => {
    const one = await shared([layerOf('repairs'), layerOf('stock')]);
    layers.answer = async (url) => (url.includes('stock') ? json({}, 503) : json(DESCRIPTION));
    const { list, ...others } = paths(one);
    for (const url of Object.values(others)) expect(await get(one.reader, url)).toEqual(UNKNOWN);
    expect((await get(one.reader, list)).body.items).toMatchObject([{ files: [], closed: 'unknown' }]);
    for (const url of Object.values(paths(one))) expect(await get(newPerson(), url)).toEqual(MISSING);
    // One that refuses is enough.
    layers.answer = async (url) => (url.includes('stock') ? json({}, 503) : json(DENIED));
    clock.now += 301_000;
    await expectClosed(one.reader, one);
    layers.answer = async () => json(DESCRIPTION);
    expect((await get(one.reader, paths(one).pdf)).status).toBe(200);
  });

  test('a stranger learns nothing, and asks nothing of a layer', async () => {
    const one = await shared([layerOf('repairs')]);
    for (const url of Object.values(paths(one))) expect(await get(newPerson(), url)).toEqual(MISSING);
    expect(asked).toEqual([]);
  });
  test('a copy of an export says none of its layers: for the person who made it alone', async () => {
    const one = await shared([]);
    const copy = `/api/files/${await keep(one.owner.username, one.id, null, 'pdf')}`;
    expect(await get(one.reader, copy)).toEqual(MISSING);
    expect((await get(one.owner, copy)).status).toBe(200);
  });
  test('only the owner makes new files', async () => {
    const one = await shared([]);
    const { status } = await one.reader.call('POST', `${paths(one).record}/files`, { output: 'png' });
    expect(status).toBe(404);
  });
  test('an infographic withdrawn while the layers answer is not given', async () => {
    const one = await shared([layerOf('repairs')]);
    for (const url of Object.values(paths(one))) {
      await sql`insert into definition_shares values (${one.id}::uuid, ${GROUP}, false, now())
        on conflict do nothing`.execute(database);
      // Another five minutes: the layer is asked again.
      clock.now += 301_000;
      layers.answer = async () => {
        await sql`delete from definition_shares where definition_id = ${one.id}::uuid`.execute(database);
        return json(DESCRIPTION);
      };
      expect(await get(one.reader, url), url).toEqual(MISSING);
    }
  });
  test('a transfer counts at once, also while the layers answer', async () => {
    const one = await shared([layerOf('repairs')]);
    const next = newPerson([GROUP]);
    layers.answer = async () => {
      await sql`update definitions set owner = ${next.username} where id = ${one.id}::uuid`.execute(database);
      await sql`update files set owner = ${next.username} where definition_id = ${one.id}::uuid`.execute(
        database,
      );
      return json(DENIED);
    };
    // The refusal of the layers no longer matters: this person now owns it.
    expect((await get(next, paths(one).pdf)).status).toBe(200);
    // The one before is no longer anybody.
    for (const url of Object.values(paths(one))) expect(await get(one.owner, url)).toEqual(MISSING);
  });
});
