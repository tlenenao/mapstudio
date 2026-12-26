import { randomUUID } from 'node:crypto';
import { type MapStyle, neutralSpec, styleListSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { type Call, startService } from '../testing/service.ts';

const LAYER = 'https://server.example:6443/arcgis/rest/services/Repairs/FeatureServer/0';
const [WORKSHOP, OFFICE] = ['1'.repeat(32), '2'.repeat(32)];

describeWithDatabase('the shared styles', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database);
  // Amber and jade work together. Rita does not.
  Object.assign(service.portal.groups, { amber: [WORKSHOP, OFFICE], jade: [WORKSHOP], rita: [] });
  const [amber, jade, rita] = [service.as('amber'), service.as('jade'), service.as('rita')];
  const style = (changes: Partial<MapStyle> = {}): MapStyle => ({
    ...{ id: `s-${randomUUID()}`, version: 1, name: 'Par état', layer: LAYER, spec: neutralSpec('single') },
    renderer: {
      type: 'simple',
      symbol: { type: 'esriSMS', style: 'esriSMSCircle', color: [0, 0, 0, 255], size: 8 },
    },
    ...{ edited: false, labels: null, groups: [], ...changes },
  });
  const publish = (call: Call, content: MapStyle) =>
    call('POST', '/api/styles', {
      base: content.version === 1 ? null : { id: content.id, version: content.version - 1 },
      content,
    });
  const retire = (call: Call, id: string, base: number) => call('POST', `/api/styles/${id}/retire`, { base });
  const items = async (call: Call, layer = LAYER) => {
    const { status, body } = await call('GET', `/api/styles?layer=${encodeURIComponent(layer)}`);
    expect(status).toBe(200);
    return styleListSchema.parse(body).items;
  };
  const find = async (call: Call, id: string, layer?: string) =>
    (await items(call, layer)).find((item) => item.style.id === id);

  test('a style is seen by its author alone, then by the members of its groups', async () => {
    const one = style();
    expect(await publish(amber, one)).toMatchObject({ status: 200, body: { version: 1 } });
    expect(await find(amber, one.id)).toEqual({ style: one, mine: true, owner: 'amber' });
    expect(await find(jade, one.id)).toBe(undefined);
    const shared = { ...one, version: 2, groups: [WORKSHOP, OFFICE] };
    expect(await publish(amber, shared)).toMatchObject({ status: 200, body: { version: 2 } });
    expect(await find(amber, one.id)).toEqual({ style: shared, mine: true, owner: 'amber' });
    // Without the groups that this member is not in.
    expect(await find(jade, one.id)).toEqual({
      style: { ...shared, groups: [WORKSHOP] },
      ...{ mine: false, owner: 'amber' },
    });
    expect(await find(rita, one.id)).toBe(undefined);
    // Shared no more: the older version does not come back.
    expect((await publish(amber, { ...one, version: 3 })).status).toBe(200);
    expect(await find(jade, one.id)).toBe(undefined);
  });
  test('only the styles of the layer', async () => {
    const one = style();
    await publish(amber, one);
    expect(await find(amber, one.id, LAYER.replace('server.', 'SERVER.'))).toBeDefined();
    expect(await find(amber, one.id, LAYER.replace('/0', '/1'))).toBe(undefined);
    for (const query of [
      '',
      '?layer=',
      `?layer=${encodeURIComponent(`${LAYER}?token=x`)}`,
      `?layer=${LAYER}&all=1`,
    ])
      expect([query, (await amber('GET', `/api/styles${query}`)).status]).toEqual([query, 400]);
  });
  test('only with a group of the person', async () => {
    const wrong = style({ groups: [WORKSHOP, OFFICE] });
    expect(await publish(jade, wrong)).toMatchObject({
      status: 400,
      body: { error: 'invalid', path: '/content/groups/1' },
    });
    expect(await find(jade, wrong.id)).toBe(undefined);
  });
  test('only its author changes or retires it, and nobody else learns that it exists', async () => {
    const one = style();
    await publish(amber, one);
    const missing = { status: 404, body: { error: 'not-found' } };
    expect(await publish(jade, { ...one, version: 2 })).toMatchObject(missing);
    expect(await retire(jade, one.id, 1)).toMatchObject(missing);
    expect(await retire(jade, style().id, 1)).toMatchObject(missing);
    // A member sees it, and cannot change it either.
    await publish(amber, { ...one, version: 2, groups: [WORKSHOP] });
    expect(await publish(jade, { ...one, version: 3 })).toMatchObject(missing);
    expect(await retire(jade, one.id, 2)).toMatchObject(missing);
    // An identifier already taken is only refused.
    expect(await publish(jade, { ...one, name: 'Le mien' })).toMatchObject({
      status: 400,
      body: { error: 'invalid', path: '/content/id' },
    });
    expect((await find(amber, one.id))?.style.name).toBe('Par état');
  });
  test('retired, a style is offered to nobody, and published no more', async () => {
    const one = style({ groups: [WORKSHOP] });
    await publish(amber, one);
    await publish(amber, { ...one, version: 2 });
    expect(await retire(amber, one.id, 1)).toMatchObject({ status: 409, body: { revision: 2 } });
    expect(await retire(amber, one.id, 2)).toMatchObject({ status: 200, body: { version: 2 } });
    for (const call of [amber, jade]) expect(await find(call, one.id)).toBe(undefined);
    expect((await publish(amber, { ...one, version: 3 })).status).toBe(404);
    expect((await retire(amber, one.id, 2)).status).toBe(404);
  });
  test('of publications at once, one wins', async () => {
    for (let i = 0; i < 5; i++) {
      const one = style();
      for (const version of [1, 2]) {
        const answers = await Promise.all(
          ['A', 'B', 'C'].map((name) => publish(amber, { ...one, version, name })),
        );
        expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409, 409]);
        const won = answers.findIndex(({ status }) => status === 200);
        expect((await find(amber, one.id))?.style.name).toBe('ABC'[won]);
        expect(answers.find(({ status }) => status === 409)?.body).toEqual({
          error: 'conflict',
          revision: version,
        });
      }
    }
  });
  test('refuses what is not a style, and says where', async () => {
    for (const [content, path] of [
      [style({ name: '' }), '/content/name'],
      [style({ version: 2 }), '/content/version'],
      [style({ layer: 'https://server.example/x' }), '/content/layer'],
    ] as const)
      expect(await amber('POST', '/api/styles', { base: null, content })).toMatchObject({
        status: 400,
        body: { error: 'invalid', path },
      });
    const [one, two] = [style({ version: 2 }), style()];
    expect(
      await amber('POST', '/api/styles', { base: { id: two.id, version: 1 }, content: one }),
    ).toMatchObject({ status: 400, body: { path: '/content/id' } });
    expect((await publish(amber, one)).status).toBe(404);
  });
  test('an unreadable row is left out, and named once in the log without its content', async () => {
    const { id } = style();
    await sql`insert into map_styles (id, version, owner, layer, groups, content, retired, created_at)
      values (${id}, 1, 'amber', ${LAYER}, '{}', '{"name":"hidden-value"}', false, now())`.execute(database);
    service.lines.length = 0;
    for (let i = 0; i < 2; i++) expect(await find(amber, id)).toBe(undefined);
    expect(service.log().split('unreadable style').length - 1).toBe(1);
    expect(service.log()).not.toMatch(/hidden-value|token-|amber/);
  });
  test('a member who left the group sees it for 5 minutes at most', async () => {
    const one = style({ groups: [WORKSHOP] });
    await publish(amber, one);
    expect(await find(jade, one.id)).toBeDefined();
    service.portal.groups.jade = [];
    service.clock.now += 5 * 60_000;
    expect(await find(jade, one.id)).toBe(undefined);
  });
});
