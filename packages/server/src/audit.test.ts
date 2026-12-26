import { randomUUID } from 'node:crypto';
import { type AuditAction, auditPageSchema } from '@mapstudio/core';
import { sql } from 'kysely';
import { beforeEach, expect, test } from 'vitest';
import { audit } from './audit.ts';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { config, open, startService } from './testing/service.ts';

describeWithDatabase('the audit', () => {
  const { database } = useDatabase().open();
  const service = startService(database);
  service.portal.groups.jade = [config.adminGroupId as string];
  service.portal.groups.dana = [config.dataGroupId as string];
  const [amber, jade] = [service.as('amber'), service.as('jade')];
  const at = new Date('2026-01-15T10:00:00Z');
  const lines = () => database.selectFrom('audit').selectAll().orderBy('id').execute();
  beforeEach(() => sql`truncate audit restart identity`.execute(database));

  test('tells who, what and when, to the administrator', async () => {
    const target = randomUUID();
    const detail = { output: 'pdf', revision: 3 } as const;
    await audit(database, { at, actor: 'amber', action: 'export', target, detail });
    await audit(database, {
      at,
      actor: 'amber',
      action: 'model-promote',
      target: null,
      detail: { version: 2 },
    });
    const { status, body } = await jade('GET', '/api/audit');
    expect(status).toBe(200);
    expect(auditPageSchema.parse(body).items).toEqual([
      {
        id: '2',
        at: at.toISOString(),
        actor: 'amber',
        action: 'model-promote',
        target: null,
        detail: { version: 2 },
      },
      { id: '1', at: at.toISOString(), actor: 'amber', action: 'export', target, detail },
    ]);
  });
  test('is closed to everyone else, and has no other route', async () => {
    for (const call of [amber, service.as('dana')])
      expect(await call('GET', '/api/audit')).toMatchObject({ status: 403, body: { error: 'forbidden' } });
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const)
      expect((await jade(method, '/api/audit')).status).toBe(404);
  });
  test('100 lines a page, without one lost or told twice, and by act', async () => {
    await sql`insert into audit (at, actor, action, target, detail)
      select ${at}::timestamptz, 'amber', case when i % 2 = 0 then 'share' else 'unshare' end, null, '{}'
      from generate_series(1, 250) i`.execute(database);
    const seen: string[] = [];
    let before = '';
    for (const size of [100, 100, 50]) {
      const { body } = await jade('GET', `/api/audit?${before}`);
      expect(body.items).toHaveLength(size);
      seen.push(...body.items.map(({ id }: { id: string }) => id));
      before = `before=${seen.at(-1)}`;
    }
    expect(seen.map(Number)).toEqual(Array.from({ length: 250 }, (_, i) => 250 - i));
    const { body } = await jade('GET', '/api/audit?action=share&before=11');
    expect(body.items.map(({ id }: { id: string }) => id)).toEqual(['10', '8', '6', '4', '2']);
  });
  test.each(['before=0', 'before=x', `before=${'9'.repeat(19)}`, 'action=read', 'actor=amber'])(
    'refuses the query %s',
    async (query) => expect((await jade('GET', `/api/audit?${query}`)).status).toBe(400),
  );
  test('a detail that its schema does not know is not written', async () => {
    for (const [action, detail] of [
      ['export', { output: 'pdf', revision: 1, title: 'Titre' }],
      ['share', { group: 'Atelier du nord', canEdit: true }],
      ['export', undefined],
      ['read', {}],
    ] as const) {
      const entry = {
        at,
        actor: 'amber',
        action: action as AuditAction,
        target: null,
        detail: detail as never,
      };
      await expect(audit(database, entry)).rejects.toThrow();
    }
    expect(await lines()).toEqual([]);
  });
  test('the act and its line are written together, or not at all', async () => {
    const id = (await open(amber)).split('/').at(-1) as string;
    const act = (detail: object) =>
      database.transaction().execute(async (trx) => {
        await trx.updateTable('definitions').set({ title: 'Autre' }).where('id', '=', id).execute();
        await audit(trx, { at, actor: 'amber', action: 'unshare', target: id, detail: detail as never });
      });
    await expect(act({ group: 'x' })).rejects.toThrow();
    const title = () => database.selectFrom('definitions').select('title').where('id', '=', id).execute();
    expect([await title(), await lines()]).toEqual([[{ title: 'Un' }], []]);
    await act({ group: 'a'.repeat(32) });
    expect([await title(), await lines()]).toMatchObject([[{ title: 'Autre' }], [{ target: id }]]);
  });
  test('a line never changes, and stays when its infographic goes', async () => {
    const id = (await open(amber)).split('/').at(-1) as string;
    await audit(database, { at, actor: 'amber', action: 'edition', target: id, detail: { revision: 1 } });
    await expect(sql`update audit set actor = 'jade'`.execute(database)).rejects.toThrow('audit');
    await database.deleteFrom('definitions').where('id', '=', id).execute();
    expect(await lines()).toMatchObject([{ actor: 'amber', target: id }]);
  });
});
