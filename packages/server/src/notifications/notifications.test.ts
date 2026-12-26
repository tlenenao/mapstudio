import { randomUUID } from 'node:crypto';
import { noticeListSchema } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { startService, titled } from '../testing/service.ts';
import { notify } from './store.ts';

describeWithDatabase('the notifications', () => {
  const { database } = useDatabase().open();
  const service = startService(database);
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 15, 10, minute));
  const give = async (person: string, minute = 0) => {
    const id = randomUUID();
    await notify(database, { id, person, kind: 'job-done', target: null, at: at(minute) });
    return id;
  };
  const listOf = async (person: string) =>
    noticeListSchema.parse((await service.as(person)('GET', '/api/notifications')).body).items;
  const read = (person: string, ids: unknown) =>
    service.as(person)('POST', '/api/notifications/read', { ids });

  test('each person has their own, the most recent first', async () => {
    const [first, second, target] = [await give('amber', 1), randomUUID(), randomUUID()];
    await give('jade');
    const detail = { failure: 'too-many-rows' };
    await notify(database, { id: second, person: 'amber', kind: 'job-failed', target, detail, at: at(2) });
    expect(await listOf('amber')).toEqual([
      {
        id: second,
        kind: 'job-failed',
        target,
        detail,
        createdAt: at(2).toISOString(),
        read: false,
        result: null,
      },
      {
        id: first,
        kind: 'job-done',
        target: null,
        detail: {},
        createdAt: at(1).toISOString(),
        read: false,
        result: null,
      },
    ]);
  });
  test('tells the title and the file of a job, as long as they are there', async () => {
    const { id: definition } = (
      await service.as('nora')('POST', '/api/definitions', { definition: titled('Vélos'), layout: null })
    ).body;
    const [job, file] = [randomUUID(), randomUUID()];
    const run = { kind: 'atlas' as const, plan: '{}', done: 1, total: 1, created_at: at(0), ended_at: at(1) };
    await database
      .insertInto('jobs')
      .values({
        id: job,
        author: 'nora',
        state: 'done',
        title: 'Vélos',
        result: JSON.stringify({ file }),
        ...run,
      })
      .execute();
    await notify(database, { id: randomUUID(), person: 'nora', kind: 'job-done', target: job, at: at(2) });
    const resultOf = async () => (await listOf('nora'))[0]?.result;
    expect(await resultOf()).toEqual({ title: 'Vélos', file: null, series: null });
    const kept = { output: 'pdf', type: 'application/pdf', size: 1, edition_id: null, job_id: job };
    await database
      .insertInto('files')
      .values({
        ...{ id: file, owner: 'nora', definition_id: definition, sha256: 'a'.repeat(64), ...kept },
        ...{ created_at: at(1), expires_at: new Date(service.clock.now + 60_000) },
      })
      .execute();
    expect(await resultOf()).toEqual({ title: 'Vélos', file, series: null });
    // As the file itself: not while its infographic is in the bin.
    await service.as('nora')('DELETE', `/api/definitions/${definition}`);
    expect(await resultOf()).toEqual({ title: 'Vélos', file: null, series: null });
    await service.as('nora')('POST', `/api/bin/${definition}/restore`);
    expect(await resultOf()).toEqual({ title: 'Vélos', file, series: null });
    service.clock.now += 60_000;
    expect(await resultOf()).toEqual({ title: 'Vélos', file: null, series: null });
    // That of someone else tells nothing.
    await notify(database, { id: randomUUID(), person: 'otto', kind: 'job-done', target: job, at: at(2) });
    expect((await listOf('otto'))[0]?.result).toBeNull();
    await database.deleteFrom('jobs').where('id', '=', job).execute();
    expect(await resultOf()).toBeNull();
  });
  test('is read once: its date does not move', async () => {
    const id = await give('lena');
    expect(await read('lena', [id])).toMatchObject({ status: 204, body: null });
    expect(await listOf('lena')).toMatchObject([{ id, read: true }]);
    const date = () =>
      database.selectFrom('notifications').select('read_at').where('id', '=', id).executeTakeFirst();
    const before = await date();
    service.clock.now += 60_000;
    expect((await read('lena', [id])).status).toBe(204);
    expect(await date()).toEqual(before);
  });
  test('that of another person does not change, and nothing tells it', async () => {
    const id = await give('rita');
    const [other, unknown] = [await read('dana', [id]), await read('dana', [randomUUID()])];
    expect([other.status, other.body]).toEqual([unknown.status, unknown.body]);
    expect(other.status).toBe(204);
    expect(await listOf('rita')).toMatchObject([{ id, read: false }]);
  });
  test.each([[[]], [['x']], ['x'], [Array.from({ length: 101 }, () => randomUUID())]])(
    'refuses the identifiers %#',
    async (ids) => expect((await read('amber', ids)).status).toBe(400),
  );
  test('100 at most, and a detail that its schema knows', async () => {
    for (let i = 0; i < 101; i++) await give('emile', i);
    const items = await listOf('emile');
    expect([items.length, items[0]?.createdAt]).toEqual([100, at(100).toISOString()]);
    const wrong = { id: randomUUID(), person: 'emile', kind: 'job-done', target: null, at: at(0) } as const;
    await expect(notify(database, { ...wrong, detail: { title: 'Titre' } as never })).rejects.toThrow();
  });
});
