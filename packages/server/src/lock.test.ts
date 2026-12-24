import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { open, retitle, startService } from './testing/service.ts';

const MINUTE = 60_000;

describeWithDatabase('the edit lock', () => {
  const context = useDatabase();
  const service = startService(context.open().database);
  const locked = { status: 423, body: { error: 'locked' } };
  const inMinutes = (minutes: number) => new Date(service.clock.now + minutes * MINUTE).toISOString();
  const twoTabs = async () => {
    const [first, second] = [service.as('amber'), service.as('amber')];
    return { first, second, url: await open(first) };
  };

  test('holds the second tab back for 15 minutes', async () => {
    const { first, second, url } = await twoTabs();
    const until = inMinutes(15);
    expect(await first('PUT', `${url}/lock`)).toMatchObject({
      status: 200,
      body: { holder: 'you', expiresAt: until },
    });
    const refused = { status: 200, body: { holder: 'other-tab', expiresAt: until } };
    expect(await second('PUT', `${url}/lock`, {})).toMatchObject(refused);
    expect(await second('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
    service.clock.now += 15 * MINUTE - 1;
    expect(await second('PUT', `${url}/lock`, {})).toMatchObject(refused);
    service.clock.now += 1001;
    expect(await second('PUT', `${url}/lock`, {})).toMatchObject({ body: { holder: 'you' } });
    expect(await second('PATCH', url, retitle('Deux', 1))).toMatchObject({ status: 200 });
    expect(await first('PATCH', url, retitle('Trois', 2))).toMatchObject(locked);
  });
  test('is given at once to the tab that takes over', async () => {
    const { first, second, url } = await twoTabs();
    expect(await second('PUT', `${url}/lock`, { takeOver: true })).toMatchObject({ body: { holder: 'you' } });
    expect(await first('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
    // Asking again without taking over changes nothing.
    expect(await first('PUT', `${url}/lock`, { takeOver: false })).toMatchObject({
      body: { holder: 'other-tab' },
    });
    expect(await second('PATCH', url, retitle('Deux', 1))).toMatchObject({ status: 200 });
  });
  test('is extended by a write, even after 20 minutes if nobody took it', async () => {
    const { first, second, url } = await twoTabs();
    service.clock.now += 20 * MINUTE;
    expect(await first('PATCH', url, retitle('Deux', 1))).toMatchObject({ status: 200 });
    expect(await second('PUT', `${url}/lock`, {})).toMatchObject({
      body: { holder: 'other-tab', expiresAt: inMinutes(15) },
    });
  });
  test('a refused write does not extend it', async () => {
    const { first, second, url } = await twoTabs();
    const until = inMinutes(15);
    service.clock.now += 10 * MINUTE;
    expect(await first('PATCH', url, retitle('Deux', 7))).toMatchObject({ status: 409 });
    expect(await second('PUT', `${url}/lock`, {})).toMatchObject({ body: { expiresAt: until } });
  });
  test('is required by a write and by a restoration', async () => {
    const tab = service.as('amber');
    const { body } = await tab('POST', '/api/definitions', {
      definition: (await tab('GET', await open(tab))).body.definition,
      layout: null,
    });
    const url = `/api/definitions/${body.id}`;
    const { body: version } = await tab('POST', `${url}/versions`, { name: 'V' });
    const restore = `${url}/versions/${version.id}/restore`;
    expect(await tab('PATCH', url, retitle('Deux', 1))).toMatchObject(locked);
    // The tab has to take the lock before it hears of a conflict.
    expect(await tab('PATCH', url, retitle('Deux', 7))).toMatchObject(locked);
    expect(await tab('POST', restore)).toMatchObject(locked);
    await tab('PUT', `${url}/lock`, {});
    expect(await tab('POST', restore)).toMatchObject({ status: 200, body: { revision: 2 } });
    expect(await tab('DELETE', `${url}/lock`)).toMatchObject({ status: 204 });
    expect(await tab('PATCH', url, retitle('Deux', 2))).toMatchObject(locked);
    expect(await tab('POST', restore)).toMatchObject(locked);
  });
  test('does not stop a change already known, which gets its first answer', async () => {
    const { first, second, url } = await twoTabs();
    const change = retitle('Deux', 1);
    await first('PATCH', url, change);
    await second('PUT', `${url}/lock`, { takeOver: true });
    expect(await first('PATCH', url, change)).toMatchObject({ status: 200, body: { revision: 2 } });
    // That answer did not give the lock back.
    expect(await first('PATCH', url, retitle('Trois', 2))).toMatchObject(locked);
    expect(await second('PATCH', url, retitle('Trois', 2))).toMatchObject({ status: 200 });
  });
  test('is not returned by another tab', async () => {
    const { first, second, url } = await twoTabs();
    expect(await second('DELETE', `${url}/lock`)).toMatchObject({ status: 204 });
    expect(await first('PATCH', url, retitle('Deux', 1))).toMatchObject({ status: 200 });
  });
  test('knows a tab whatever the case of its identifier', async () => {
    const tab = randomUUID();
    const url = await open(service.as('amber', tab.toUpperCase()));
    expect(await service.as('amber', tab)('PATCH', url, retitle('Deux', 1))).toMatchObject({ status: 200 });
  });
  test.each(['', 'x', `${randomUUID()}, ${randomUUID()}`])('refuses the tab %j', async (tab) => {
    const url = await open(service.as('amber'));
    const { body: version } = await service.as('amber')('POST', `${url}/versions`, { name: 'V' });
    const call = service.as('amber', tab);
    for (const [method, path, body] of [
      ['PATCH', url, retitle('Deux', 1)],
      ['PUT', `${url}/lock`, {}],
      ['DELETE', `${url}/lock`],
      ['POST', `${url}/versions/${version.id}/restore`],
    ] as const)
      expect(await call(method, path, body)).toMatchObject({ status: 400, body: { error: 'invalid' } });
  });
});
