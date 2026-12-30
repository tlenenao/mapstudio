import { randomUUID } from 'node:crypto';
import { DEFAULT_CHARTER } from '@mapstudio/core';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import {
  type Call,
  layoutOf,
  open,
  retitle,
  startService,
  titled,
  withImages,
  written,
} from '../testing/service.ts';

const [ONE, TWO, LEFT] = ['1'.repeat(32), '2'.repeat(32), '3'.repeat(32)];
const MINUTE = 60_000;
const idOf = (url: string) => url.split('/').at(-1) as string;

describeWithDatabase('sharing', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  Object.assign(service.portal.groups, {
    amber: [ONE, TWO],
    jade: [ONE],
    coral: [ONE],
    ruby: [TWO],
    both: [ONE, TWO],
  });
  const [amber, jade, coral, ruby] = ['amber', 'jade', 'coral', 'ruby'].map((name) => service.as(name)) as [
    Call,
    Call,
    Call,
    Call,
  ];
  const share = (url: string, ...shares: [group: string, canEdit: boolean][]) =>
    amber('PUT', `${url}/shares`, { shares: shares.map(([group, canEdit]) => ({ group, canEdit })) });
  /** Of amber. `ONE` changes it, `TWO` reads it. */
  async function shared(definition = titled('Un')) {
    service.clock.now += MINUTE;
    const url = await open(amber, definition);
    expect((await share(url, [ONE, true], [TWO, false])).status).toBe(200);
    return url;
  }
  const notFound = { status: 404, body: { error: 'not-found' } };
  const locked = { status: 423, body: { error: 'locked' } };

  test('whoever reads a page reads its skin, and learns of no other skin of its author', async () => {
    const add = async (name: string) =>
      (await amber('POST', '/api/skins', { name, base: 'editorial', charter: DEFAULT_CHARTER })).body;
    const [worn, other] = [await add('Pour le chantier'), await add('Un autre projet')];
    const page = titled('Un');
    page.parameters.theme = `${worn.id}@1`;
    const url = await shared(page);
    const { definition } = (await ruby('GET', url)).body;
    const [id, version] = definition.parameters.theme.split('@');
    const { status, body } = await ruby('GET', `/api/catalogue/skin/${id}/${version}`);
    expect([status, body.content]).toEqual([200, { ...worn, name: 'Habillage personnel' }]);
    // Their own copy keeps it.
    const { body: copy } = await ruby('POST', `${url}/copy`);
    expect((await ruby('GET', `/api/definitions/${copy.id}`)).body.definition.parameters.theme).toBe(
      `${worn.id}@1`,
    );
    const told = await Promise.all(
      [url, '/api/settings', '/api/catalogue/skin', '/api/definitions?scope=shared'].map((address) =>
        ruby('GET', address),
      ),
    );
    expect(told.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    expect(JSON.stringify([body, told])).not.toMatch(new RegExp(`${other.id}|chantier|Un autre projet`));
    expect((await ruby('DELETE', `/api/skins/${worn.id}`)).status).toBe(404);
  });

  test('the list is replaced as a whole, and given back', async () => {
    const url = await shared();
    const both = [
      { group: ONE, canEdit: true },
      { group: TWO, canEdit: false },
    ];
    expect((await amber('GET', `${url}/shares`)).body).toEqual({ shares: both });
    const { status, body } = await share(url, [TWO, true]);
    expect([status, body]).toEqual([200, { shares: [{ group: TWO, canEdit: true }] }]);
    expect(await jade('GET', url)).toMatchObject(notFound);
    expect(await ruby('GET', url)).toMatchObject({ status: 200, body: { access: 'edit' } });
    expect((await share(url)).body).toEqual({ shares: [] });
    expect(await ruby('GET', url)).toMatchObject(notFound);
  });
  test('each share given, changed or withdrawn has its line in the audit, and what did not move has none', async () => {
    service.clock.now += MINUTE;
    const url = await open(amber, titled('Titre'));
    const written = async () => {
      const lines = await database
        .selectFrom('audit')
        .select(['actor', 'action', 'detail', 'at'])
        .where('target', '=', idOf(url))
        .orderBy('id')
        .execute();
      await sql`delete from audit`.execute(database);
      expect(lines.every(({ actor, at }) => actor === 'amber' && at.getTime() === service.clock.now)).toBe(
        true,
      );
      return lines.map(({ action, detail }) => [action, detail]);
    };
    await share(url, [ONE, true], [TWO, false]);
    expect(await written()).toEqual([
      ['share', { group: ONE, canEdit: true }],
      ['share', { group: TWO, canEdit: false }],
    ]);
    await share(url, [TWO, false], [ONE, true]);
    expect(await written()).toEqual([]);
    await share(url, [ONE, false], [TWO, false]);
    expect(await written()).toEqual([['share', { group: ONE, canEdit: false }]]);
    await share(url, [TWO, true]);
    expect(await written()).toEqual([
      ['unshare', { group: ONE }],
      ['share', { group: TWO, canEdit: true }],
    ]);
    // Refused: neither the share nor its line.
    expect((await share(url, [LEFT, false])).status).toBe(400);
    expect(await written()).toEqual([]);
  });
  test('without its line in the audit, a share does not change', async () => {
    const url = await shared();
    const before = (await amber('GET', `${url}/shares`)).body;
    await sql`alter table audit rename to audit_away`.execute(database);
    try {
      for (const shares of [[], [[ONE, false]]] as [string, boolean][][])
        expect((await share(url, ...shares)).status).toBe(503);
    } finally {
      await sql`alter table audit_away rename to audit`.execute(database);
    }
    expect((await amber('GET', `${url}/shares`)).body).toEqual(before);
  });
  test('only with a group of the person who shares', async () => {
    const url = await shared();
    for (const [shares, path] of [
      [[[LEFT, false]], '/shares/0/group'],
      [
        [
          [ONE, false],
          [LEFT, false],
        ],
        '/shares/1/group',
      ],
      [
        [
          [ONE, false],
          [ONE, true],
        ],
        '/shares/1/group',
      ],
      [[['x', false]], '/shares/0/group'],
    ] as [[string, boolean][], string][])
      expect(await share(url, ...shares)).toMatchObject({ status: 400, body: { error: 'invalid', path } });
    const many = Array.from({ length: 21 }, () => [ONE, false] as [string, boolean]);
    expect(await share(url, ...many)).toMatchObject({ status: 400, body: { path: '/shares' } });
    for (const body of [undefined, {}, { shares: [{ group: ONE }] }, { shares: [], by: 'amber' }])
      expect(await amber('PUT', `${url}/shares`, body)).toMatchObject({ status: 400 });
    // Nothing moved.
    expect((await amber('GET', `${url}/shares`)).body.shares).toHaveLength(2);
  });
  test('a share with a group left stays, and may be lowered or withdrawn, never raised', async () => {
    const url = await shared();
    await sql`insert into definition_shares values (${idOf(url)}::uuid, ${LEFT}, false, now())`.execute(
      database,
    );
    expect((await share(url, [LEFT, false])).status).toBe(200);
    expect(await share(url, [LEFT, true])).toMatchObject({ status: 400, body: { path: '/shares/0/group' } });
    await sql`update definition_shares set can_edit = true where definition_id = ${idOf(url)}::uuid`.execute(
      database,
    );
    expect((await share(url, [LEFT, false])).body.shares).toEqual([{ group: LEFT, canEdit: false }]);
    expect((await share(url)).body.shares).toEqual([]);
    expect((await share(url, [LEFT, false])).status).toBe(400);
  });
  test('two shares with one person give the stronger right, and one line in the list', async () => {
    const url = await shared();
    const both = service.as('both');
    expect((await both('GET', url)).body).toMatchObject({ access: 'edit', owner: 'amber', editor: 'amber' });
    const { items } = (await both('GET', '/api/definitions?scope=shared&limit=100')).body;
    expect(items.filter(({ id }: { id: string }) => id === idOf(url))).toMatchObject([{ access: 'edit' }]);
  });
  test('in the bin, it exists for nobody', async () => {
    const url = await shared();
    await amber('DELETE', url);
    for (const call of [amber, jade, ruby]) {
      expect(await call('GET', url)).toMatchObject(notFound);
      expect(await call('POST', `${url}/copy`)).toMatchObject(notFound);
      const { items } = (await call('GET', '/api/definitions?scope=shared&limit=100')).body;
      expect(items.map(({ id }: { id: string }) => id)).not.toContain(idOf(url));
    }
  });

  test('no answer holds a line that the page wrote from the data, whatever was sent or stored', async () => {
    const SECRET = 'Zone 0 : 4217 dossiers';
    const sent = layoutOf('own', 'Bilan');
    sent.paragraphs.push(...layoutOf('auto', SECRET).paragraphs);
    const definition = written('Un', 'Bilan');
    const raw = async (method: 'GET' | 'POST', path: string, tab?: string) =>
      (
        await service.app.inject({
          ...{ method, url: path },
          headers: { 'x-esri-authorization': 'Bearer token-ruby', ...(tab && { 'x-tab': tab }) },
        })
      ).body;
    service.clock.now += MINUTE;
    const { body: created } = await amber('POST', '/api/definitions', { definition, layout: sent });
    expect(created.layout).toEqual(layoutOf('own', 'Bilan'));
    const url = `/api/definitions/${created.id}`;
    await share(url, [ONE, true], [TWO, false]);
    await jade('PUT', `${url}/lock`, {});
    expect((await jade('PATCH', url, retitle('Deux', 1, { layout: sent }))).status).toBe(200);
    const stored = async () =>
      JSON.stringify(
        (
          await sql`select layout from definitions union all select layout from definition_versions
            union all select patches from definition_changes`.execute(database)
        ).rows,
      );
    expect(await stored()).not.toContain('4217');
    // As an older service may have left them.
    const { body: version } = await jade('POST', `${url}/versions`, { name: 'V' });
    for (const table of ['definitions', 'definition_versions'])
      await sql`update ${sql.table(table)} set layout = ${JSON.stringify(sent)}::jsonb
        where ${sql.ref(table === 'definitions' ? 'id' : 'definition_id')} = ${created.id}::uuid`.execute(
        database,
      );
    const copy = JSON.parse(await raw('POST', `${url}/copy`)).id;
    for (const path of [url, `${url}/versions/${version.id}`, `/api/definitions/${copy}`]) {
      const body = await raw('GET', path);
      expect(body).toContain('"key":"own"');
      expect(body).not.toContain('4217');
    }
    const { body: restored } = await jade('POST', `${url}/versions/${version.id}/restore`);
    expect(restored.layout).toEqual(layoutOf('own', 'Bilan'));
  });

  test('every answer that holds an infographic says the right, the owner and who changes it', async () => {
    const url = await shared();
    const mine = { access: 'own', owner: 'amber', editor: null };
    const { body: created } = await amber('POST', '/api/definitions', {
      definition: titled('a'),
      layout: null,
    });
    expect(created).toMatchObject(mine);
    expect((await amber('GET', url)).body).toMatchObject(mine);
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    const { body: version } = await jade('POST', `${url}/versions`, { name: 'V' });
    const began = new Date(service.clock.now).toISOString();
    expect((await amber('GET', url)).body).toMatchObject({ ...mine, editor: 'jade', editingSince: began });
    // Still at work: the beginning stays.
    service.clock.now += MINUTE;
    await jade('PUT', `${url}/lock`, {});
    expect((await amber('GET', url)).body.editingSince).toBe(began);
    expect((await jade('GET', url)).body).toMatchObject({ editor: null, editingSince: null });
    expect((await ruby('GET', `${url}/versions/${version.id}`)).body).toMatchObject({
      ...{ access: 'read', owner: 'amber', editor: 'jade' },
    });
    expect((await jade('POST', `${url}/versions/${version.id}/restore`)).body).toMatchObject({
      ...{ access: 'edit', owner: 'amber', editor: null, revision: 2 },
    });
    // Expired: nobody is at work any more.
    service.clock.now += 15 * MINUTE;
    expect((await amber('GET', url)).body).toMatchObject({ editor: null, editingSince: null });
    const { rows } = await sql`select author from definition_versions where definition_id = ${idOf(url)}::uuid
      union all select author from definition_changes where definition_id = ${idOf(url)}::uuid`.execute(
      database,
    );
    expect(rows).toEqual([{ author: 'jade' }, { author: 'jade' }]);
  });

  test('the owner takes the lock back from an editor, who then writes nothing', async () => {
    const url = await shared();
    await amber('DELETE', `${url}/lock`);
    expect((await jade('PUT', `${url}/lock`, {})).body.holder).toBe('you');
    expect((await amber('PUT', `${url}/lock`, {})).body.holder).toBe('other-tab');
    expect(await amber('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
    expect((await amber('PUT', `${url}/lock`, { takeOver: true })).body.holder).toBe('you');
    expect(await jade('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
    expect((await amber('GET', url)).body.revision).toBe(1);
  });
  test('an editor takes the lock of someone else only once it has expired', async () => {
    const url = await shared();
    for (const holder of [amber, coral]) {
      await holder('PUT', `${url}/lock`, { takeOver: true });
      const { expiresAt } = (await holder('PUT', `${url}/lock`, {})).body;
      service.clock.now += 14 * MINUTE;
      expect(await jade('PUT', `${url}/lock`, { takeOver: true })).toMatchObject({
        status: 200,
        body: { holder: 'other-tab', expiresAt },
      });
      expect(await jade('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
      service.clock.now += 2 * MINUTE;
      expect((await jade('PUT', `${url}/lock`, { takeOver: true })).body.holder).toBe('you');
      // Expired again, for the next holder.
      service.clock.now += 16 * MINUTE;
    }
    // From another tab of the same person, at once.
    await jade('PUT', `${url}/lock`, {});
    expect((await service.as('jade')('PUT', `${url}/lock`, { takeOver: true })).body.holder).toBe('you');
  });
  test('one tab identifier in the hands of two persons is two tabs', async () => {
    const url = await shared();
    const tab = randomUUID();
    const [first, second] = [service.as('amber', tab), service.as('jade', tab)];
    await first('PUT', `${url}/lock`, { takeOver: true });
    expect(await second('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
    expect((await second('DELETE', `${url}/lock`)).status).toBe(204);
    expect(await first('PATCH', url, retitle('Deux', 1))).toMatchObject({ status: 200 });
  });
  test('the right is looked at again after a wait: a share withdrawn meanwhile no longer writes', async () => {
    const url = await shared();
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    let sent: ReturnType<Call> | undefined;
    // As `PUT shares` does it: the row first.
    await database.transaction().execute(async (trx) => {
      await sql`select 1 from definitions where id = ${idOf(url)}::uuid for update`.execute(trx);
      sent = jade('PATCH', url, retitle('Deux', 1));
      await expect
        .poll(async () => {
          const { rows } = await sql<{
            waiting: number;
          }>`select count(*)::int as waiting from pg_stat_activity
            where datname = ${context.name} and wait_event_type = 'Lock'`.execute(database);
          return rows[0]?.waiting;
        })
        .toBe(1);
      await sql`delete from definition_shares where definition_id = ${idOf(url)}::uuid`.execute(trx);
    });
    expect(await sent).toMatchObject(notFound);
    expect((await amber('GET', url)).body.revision).toBe(1);
  });

  const image = async (owner: string, content: string = randomUUID()) => {
    const id = randomUUID();
    await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at) values (${id}::uuid,
      ${owner}, 'image/png', 1, 1, convert_to(${content}, 'utf8'), ${content}, now())`.execute(database);
    return id;
  };
  const imagesOf = async (owner: string) =>
    (
      await sql<{ id: string; content: string }>`select id, convert_from(bytes, 'utf8') as content from assets
        where owner = ${owner} order by content`.execute(database)
    ).rows;
  /** The bytes, or the status of a refusal. */
  const see = async (who: string, url: string, id: string) => {
    const { statusCode, body } = await service.app.inject({
      url: `${url}/assets/${id}`,
      headers: { 'x-esri-authorization': `Bearer token-${who}` },
    });
    return statusCode === 200 ? body : statusCode;
  };
  const place = (order: number, asset: string) =>
    retitle('a', order, { patches: [{ op: 'replace', path: '/pages/0/blocks/0/asset', value: asset }] });

  test('whoever reads the infographic sees the images that it names, and no other', async () => {
    const [named, other] = [await image('amber', 'named'), await image('amber', 'other')];
    const url = await shared(withImages('a', [named, 'not-a-uuid']));
    for (const who of ['amber', 'jade', 'ruby']) expect(await see(who, url, named)).toBe('named');
    for (const id of [other, randomUUID(), 'not-a-uuid']) expect(await see('jade', url, id)).toBe(404);
    // Its own address still belongs to its owner alone.
    expect((await jade('GET', `/api/assets/${named}`)).status).toBe(404);
    expect(await see('nobody', url, named)).toBe(404);
  });
  test('an image added by an editor is seen by all; naming that of someone else opens nothing', async () => {
    const [ofJade, ofStranger] = [await image('jade', 'by jade'), await image('stranger', 'private')];
    const url = await shared(withImages('a', ['not-a-uuid']));
    await jade('PUT', `${url}/lock`, {});
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    expect((await jade('PATCH', url, place(1, ofJade))).status).toBe(200);
    for (const who of ['amber', 'jade', 'ruby']) expect(await see(who, url, ofJade)).toBe('by jade');
    expect((await jade('PATCH', url, place(2, ofStranger))).status).toBe(200);
    for (const who of ['amber', 'jade', 'ruby']) expect(await see(who, url, ofStranger)).toBe(404);
    // Nor does a copy.
    const { body } = await jade('POST', `${url}/copy`);
    expect(await see('jade', `/api/definitions/${body.id}`, ofStranger)).toBe(404);
    expect((await imagesOf('jade')).map(({ content }) => content)).toEqual(['by jade']);
  });

  test('an editor who names an image that the owner kept for themselves opens nothing', async () => {
    const [shown, kept] = [await image('amber', 'shown'), await image('amber', 'kept')];
    const url = await shared(withImages('a', [shown, 'not-a-uuid']));
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    expect((await jade('PATCH', url, place(1, kept))).status).toBe(200);
    for (const who of ['jade', 'ruby']) expect(await see(who, url, kept)).toBe(404);
    const { body } = await jade('POST', `${url}/copy`);
    expect(await see('jade', `/api/definitions/${body.id}`, kept)).toBe(404);
    // Another change of the owner does not give it either.
    await jade('DELETE', `${url}/lock`);
    await amber('PUT', `${url}/lock`, {});
    await amber('PATCH', url, retitle('b', 2));
    expect(await see('jade', url, kept)).toBe(404);
    // What the owner had shown comes back when it is put back, by an editor too.
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    await jade('PATCH', url, place(3, shown));
    for (const who of ['jade', 'ruby']) expect(await see(who, url, shown)).toBe('shown');
  });
  test('whoever reads a version sees the image that the page no longer has', async () => {
    const [first, second] = [await image('amber', 'first'), await image('amber', 'second')];
    const url = await shared(withImages('a', [first]));
    const { body: version } = await amber('POST', `${url}/versions`, { name: 'V1' });
    expect((await amber('PATCH', url, place(1, second))).status).toBe(200);
    const read = await jade('GET', `${url}/versions/${version.id}`);
    expect(read.status).toBe(200);
    expect(JSON.stringify(read.body)).toContain(first);
    expect(await see('jade', url, second)).toBe('second');
    for (const who of ['amber', 'jade', 'ruby']) expect(await see(who, url, first)).toBe('first');
    expect(await see('nobody', url, first)).toBe(404);
  });
  test('a reader copies the infographic with its images, which outlive the first one', async () => {
    const contents = ['a', 'b', 'c'];
    const assets = [];
    for (const content of contents) assets.push(await image('amber', content));
    // Known already: it takes no place.
    const known = await image('ruby', 'b');
    const url = await shared(withImages('Un', [...assets, assets[0] as string]));
    await amber('POST', `${url}/versions`, { name: 'V' });
    const { status, body } = await ruby('POST', `${url}/copy`);
    expect([status, body]).toEqual([201, { id: expect.any(String) }]);
    const copy = `/api/definitions/${body.id}`;
    const read = (await ruby('GET', copy)).body;
    expect(read).toMatchObject({ revision: 1, access: 'own', owner: 'ruby', editor: null });
    const images = await imagesOf('ruby');
    expect(images.map(({ content }) => content)).toEqual(contents);
    expect(images[1]?.id).toBe(known);
    const ids = images.map(({ id }) => id);
    expect(read.definition).toEqual(withImages('Un (copie)', [...ids, ids[0] as string]));
    // Neither its shares nor its versions.
    expect((await ruby('GET', `${copy}/shares`)).body).toEqual({ shares: [] });
    expect((await ruby('GET', `${copy}/versions`)).body.items).toEqual([]);
    for (const who of ['amber', 'both']) expect((await service.as(who)('GET', copy)).status).toBe(404);
    await sql`delete from definitions where id = ${idOf(url)}::uuid`.execute(database);
    await sql`delete from assets where owner = 'amber'`.execute(database);
    expect(await see('ruby', copy, ids[0] as string)).toBe('a');
  });
  test('a copy of the longest title is still a title', async () => {
    const url = await shared(titled('é'.repeat(200)));
    const { body } = await ruby('POST', `${url}/copy`);
    const { title } = (await ruby('GET', `/api/definitions/${body.id}`)).body.definition;
    expect(title.text).toBe(`${'é'.repeat(192)} (copie)`);
  });
  test('the owner who copies keeps the same images, and gets those of an editor', async () => {
    const [mine, theirs] = [await image('amber', 'mine'), await image('coral', 'theirs')];
    const url = await shared(withImages('Un', ['not-a-uuid', mine]));
    await amber('DELETE', `${url}/lock`);
    await coral('PUT', `${url}/lock`, {});
    await coral('PATCH', url, place(1, theirs));
    const { body } = await amber('POST', `${url}/copy`);
    const blocks = (await amber('GET', `/api/definitions/${body.id}`)).body.definition.pages[0].blocks;
    expect(blocks[1].asset).toBe(mine);
    expect(blocks[0].asset).not.toBe(theirs);
    expect(await see('amber', `/api/definitions/${body.id}`, blocks[0].asset)).toBe('theirs');
  });
  /** The first image of a copy that this person makes and shares with a group of theirs. */
  async function copyOf(call: Call, url: string) {
    const { body } = await call('POST', `${url}/copy`);
    const copy = `/api/definitions/${body.id}`;
    const shares = [{ group: call === ruby ? TWO : ONE, canEdit: false }];
    expect((await call('PUT', `${copy}/shares`, { shares })).status).toBe(200);
    const blocks = (await call('GET', copy)).body.definition.pages[0].blocks;
    return { copy, image: blocks[0].asset as string | null };
  }
  test('a page names the private image of whoever copies it: the copy does not have it', async () => {
    const secret = await image('ruby', 'secret');
    const trap = await shared(withImages('Un', [secret]));
    const { copy, image: named } = await copyOf(ruby, trap);
    expect(named).toBeNull();
    for (const who of ['amber', 'both']) expect(await see(who, copy, secret)).toBe(404);
    // Nor an image that is gone.
    expect((await copyOf(ruby, await shared(withImages('Un', [randomUUID()])))).image).toBeNull();
  });
  test('an editor names the private image of the owner: neither a copy nor a version gives it', async () => {
    const [shown, secret] = [await image('amber', 'shown'), await image('amber', 'secret')];
    const url = await shared(withImages('Un', [shown]));
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    await jade('PATCH', url, place(1, secret));
    const { body: version } = await jade('POST', `${url}/versions`, { name: 'V' });
    const { copy, image: named } = await copyOf(amber, url);
    expect(named).toBeNull();
    expect(await see('jade', copy, secret)).toBe(404);
    await jade('DELETE', `${url}/lock`);
    await amber('PUT', `${url}/lock`, {});
    expect((await amber('POST', `${url}/versions/${version.id}/restore`)).status).toBe(200);
    expect(await see('jade', url, secret)).toBe(404);
  });
  test('whoever put their image in a page keeps it in their copy', async () => {
    const [ofAmber, ofJade] = [await image('amber', 'of amber'), await image('jade', 'of jade')];
    const url = await shared(withImages('Un', [ofAmber]));
    const first = await copyOf(amber, url);
    expect(first.image).toBe(ofAmber);
    expect(await see('jade', first.copy, ofAmber)).toBe('of amber');
    await amber('DELETE', `${url}/lock`);
    await jade('PUT', `${url}/lock`, {});
    await jade('PATCH', url, place(1, ofJade));
    const second = await copyOf(jade, url);
    expect(second.image).toBe(ofJade);
    expect(await see('coral', second.copy, ofJade)).toBe('of jade');
  });
  test('without room for the images, nothing is created', async () => {
    const url = await shared(withImages('Un', [await image('amber', 'x1'), await image('amber', 'x2')]));
    await sql`insert into assets (id, owner, type, width, height, bytes, sha256, created_at)
      select gen_random_uuid(), 'jade', 'image/png', 1, 1, 'x', 'full ' || i, now()
      from generate_series(1, 199 - (select count(*)::int from assets where owner = 'jade')) i`.execute(
      database,
    );
    const count = async () =>
      (
        await sql<object>`select (select count(*) from assets) as assets, (select count(*) from definitions) as definitions`.execute(
          database,
        )
      ).rows;
    const before = await count();
    expect(await jade('POST', `${url}/copy`)).toMatchObject({ status: 409, body: { error: 'asset-count' } });
    expect(await count()).toEqual(before);
  });
  test('each person spends their own exports, on the infographic of someone else too', async () => {
    const url = await shared();
    await sql`insert into audit (at, actor, action, target, detail)
      select ${new Date(service.clock.now)}::timestamptz, 'amber', 'export', ${idOf(url)}::uuid, '{}'
      from generate_series(1, 30)`.execute(database);
    expect(await amber('POST', `${url}/exports`, {})).toMatchObject({ body: { error: 'export-quota' } });
    // Past the quota: the body is read, and refused.
    expect(await jade('POST', `${url}/exports`, {})).toMatchObject({ body: { error: 'invalid' } });
  });

  test('a search looks for the text itself, in any case', async () => {
    service.clock.now += MINUTE;
    const lena = service.as('lena');
    for (const title of ['Vélos à 50%', 'Vélos à 500', 'a_b', 'acb', 'c\\d'])
      await lena('POST', '/api/definitions', { definition: titled(title), layout: null });
    const found = async (search: string) =>
      (await lena('GET', `/api/definitions?search=${encodeURIComponent(search)}`)).body.items
        .map(({ title }: { title: string }) => title)
        .sort();
    expect(await found('50%')).toEqual(['Vélos à 50%']);
    expect(await found('vÉLOS')).toEqual(['Vélos à 50%', 'Vélos à 500']);
    expect(await found('a_b')).toEqual(['a_b']);
    expect(await found('\\')).toEqual(['c\\d']);
    expect(await found('nothing')).toEqual([]);
    expect(await found('')).toHaveLength(5);
    for (const query of ['search=%00', `search=${'a'.repeat(201)}`, 'scope=all', 'search=a&search=b'])
      expect(await lena('GET', `/api/definitions?${query}`)).toMatchObject({ status: 400 });
  });
  test('a search needs neither the accents nor the right apostrophe', async () => {
    service.clock.now += MINUTE;
    const nora = service.as('nora');
    const titles = ['École', 'ecole', 'NFD e\u0301cole', 'L’été', "L'été", 'Œuvre', 'ÇA\u00a0ET LÀ', '％'];
    for (const title of titles)
      await nora('POST', '/api/definitions', { definition: titled(title), layout: null });
    const found = async (search: string) =>
      (await nora('GET', `/api/definitions?search=${encodeURIComponent(search)}`)).body.items
        .map(({ title }: { title: string }) => title)
        .sort();
    for (const search of ['ecole', 'École', 'ÉCOLE', 'e\u0301cole'])
      expect(await found(search)).toEqual(['NFD e\u0301cole', 'ecole', 'École']);
    for (const search of ["L'été", 'L’ete', "l'ÉTÉ"]) expect(await found(search)).toEqual(["L'été", 'L’été']);
    for (const search of ['œuvre', 'oeuvre', 'ŒUVRE']) expect(await found(search)).toEqual(['Œuvre']);
    expect(await found('ca et la')).toEqual(['ÇA\u00a0ET LÀ']);
    // Not a pattern, once folded either.
    expect(await found('％')).toEqual(['％']);
    expect(await found("'; drop")).toEqual([]);
    await sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at)
      select gen_random_uuid(), 'nora', 1, 'Fiche été ' || i, 'a4-portrait', '{}', now(), now()
      from generate_series(1, 5000) i`.execute(database);
    const start = performance.now();
    expect(await found('zzz')).toEqual([]);
    expect(performance.now() - start).toBeLessThan(500);
  });
  test('512 groups and 200 shared infographics: one short query', async () => {
    service.clock.now += MINUTE;
    const groups = Array.from({ length: 512 }, (_, i) => i.toString(16).padStart(32, 'b'));
    service.portal.groups.busy = groups;
    await sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at)
      select gen_random_uuid(), 'crowd', 1, 'n' || i, 'a4-portrait', '{}', now(), now() from generate_series(1, 5000) i`.execute(
      database,
    );
    await sql`insert into definition_shares
      select id, (${groups}::text[])[1 + row_number() over () % 512], false, now()
      from definitions where owner = 'crowd' limit 200`.execute(database);
    await sql`analyze`.execute(database);
    const busy = service.as('busy');
    await busy('GET', '/api/definitions?scope=shared');
    const times = [];
    for (let i = 0; i < 9; i++) {
      const start = performance.now();
      const { body } = await busy('GET', '/api/definitions?scope=shared&limit=100');
      times.push(performance.now() - start);
      // All of the same date.
      expect(body.items).toHaveLength(200);
    }
    expect(times.sort((a, b) => a - b)[4]).toBeLessThan(50);
  });
});
