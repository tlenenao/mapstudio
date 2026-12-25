import { newDefinition } from '@mapstudio/core';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { createStore } from './definitions/store.ts';
import { migrate } from './migrate.ts';
import { migrations } from './migrations/index.ts';
import { asAdmin, describeWithDatabase, useDatabase } from './testing/database.ts';

const user = { username: 'amber', rights: [], groups: [] };

describeWithDatabase('migrations', () => {
  const context = useDatabase(false);
  const { database, pool } = context.open();
  const catalogue = async () =>
    (
      await sql`select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name not like 'kysely%' order by 1, 2`.execute(database)
    ).rows;
  const constraints = async () =>
    (
      await sql`select conrelid::regclass::text as relation, pg_get_constraintdef(oid) as definition from pg_constraint
        where connamespace = 'public'::regnamespace order by 1, 2`.execute(database)
    ).rows;
  const store = createStore({ database, now: () => new Date(), newId: () => crypto.randomUUID() });

  test('two services that start at once migrate once', async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.all([1, 2, 3].map(() => migrate(context.url, 'up')));
      expect((await sql`select name from kysely_migration`.execute(database)).rows).toEqual([
        { name: '0001-definitions' },
        { name: '0002-exports' },
        { name: '0003-catalogue' },
        { name: '0004-assets' },
        { name: '0005-map-styles' },
        { name: '0006-assistant-changes' },
      ]);
      await sql`drop schema public cascade`.execute(database);
      await sql`create schema public`.execute(database);
    }
  });
  test('up, down, up gives the same tables, and down leaves none', async () => {
    await migrate(context.url, 'up');
    const before = [await catalogue(), await constraints()];
    expect(before[0]).toContainEqual(
      expect.objectContaining({ table_name: 'definitions', column_name: 'layout', is_nullable: 'YES' }),
    );
    for (const _ of Object.keys(migrations)) await migrate(context.url, 'down');
    expect(await catalogue()).toEqual([]);
    await migrate(context.url, 'up');
    expect([await catalogue(), await constraints()]).toEqual(before);
  });

  const second = {
    ...migrations,
    '9999-later': {
      up: async (db: typeof database) => {
        await sql`alter table definitions add column later text`.execute(db);
      },
      down: async (db: typeof database) => {
        await sql`alter table definitions drop column later`.execute(db);
      },
    },
  };
  test('an older service refuses a newer base, and starts again after down', async () => {
    const created = await store.create(user, { definition: newDefinition('page-1'), layout: null });
    await migrate(context.url, 'up', second);
    await expect(migrate(context.url, 'up')).rejects.toThrow('9999-later is missing');
    await migrate(context.url, 'down', second);
    await migrate(context.url, 'up');
    expect(await store.read(user, created.id)).toEqual(created);
  });
  test('the last two migrations undone and done again leave the work of everyone as it was', async () => {
    const created = await store.create(user, { definition: newDefinition('page-1'), layout: null });
    const policy = sql`select content from catalogue_entries where kind = 'layer-policy'`;
    await sql`insert into catalogue_entries (kind, id, version, content, retired, created_at)
      values ('layer-policy', 'repairs', 1, '{"id":"repairs"}', false, now())`.execute(database);
    for (let i = 0; i < 2; i++) await migrate(context.url, 'down');
    expect(
      (await catalogue()).some((row) => (row as { table_name: string }).table_name === 'map_styles'),
    ).toBe(false);
    await migrate(context.url, 'up');
    expect(await store.read(user, created.id)).toEqual(created);
    expect((await policy.execute(database)).rows).toEqual([{ content: { id: 'repairs' } }]);
  });
  test('the changes stored before keep their rows, and are those of the person', async () => {
    const { id } = await store.create(user, { definition: newDefinition('page-1'), layout: null });
    await sql`insert into definition_changes (definition_id, revision, change_id, author, label, patches, created_at)
      values (${id}::uuid, 2, ${crypto.randomUUID()}::uuid, 'amber', 'Avant', '[]', now())`.execute(database);
    for (const direction of ['down', 'up'] as const) await migrate(context.url, direction);
    const { rows } = await sql`select author, label, assistant from definition_changes
      where definition_id = ${id}::uuid`.execute(database);
    expect(rows).toEqual([{ author: 'amber', label: 'Avant', assistant: false }]);
  });
  test('a migration that fails halfway leaves nothing behind, and the next start repairs it', async () => {
    const broken = {
      ...migrations,
      '9999-later': {
        ...second['9999-later'],
        up: async (db: typeof database) => {
          await second['9999-later'].up(db);
          await sql`select 1 / 0`.execute(db);
        },
      },
    };
    const before = await catalogue();
    await expect(migrate(context.url, 'up', broken)).rejects.toThrow('9999-later failed: 22012');
    expect(await catalogue()).toEqual(before);
    await migrate(context.url, 'up', second);
    expect(await catalogue()).toContainEqual(expect.objectContaining({ column_name: 'later' }));
    await migrate(context.url, 'down', second);
  });
  test('a migration may last longer than a request', async () => {
    const slow = {
      ...migrations,
      '9999-later': {
        ...second['9999-later'],
        up: async (db: typeof database) => {
          await sql`select pg_sleep(6)`.execute(db);
        },
        down: async () => {},
      },
    };
    await migrate(context.url, 'up', slow);
    await migrate(context.url, 'down', slow);
  }, 15_000);
  test('a cut during a migration leaves the previous state', async () => {
    const before = await catalogue();
    const cut = {
      ...migrations,
      '9999-later': {
        ...second['9999-later'],
        up: async (db: typeof database) => {
          await second['9999-later'].up(db);
          await context.cut();
          await sql`select 1`.execute(db);
        },
      },
    };
    await expect(migrate(context.url, 'up', cut)).rejects.toThrow();
    // The connection of this test is cut too: it must be dropped before the next request.
    await expect.poll(() => pool.idleCount).toBe(0);
    expect(await catalogue()).toEqual(before);
    await migrate(context.url, 'up');
  });
  test('an address that cannot be reached is not repeated in the error', async () => {
    const error = await migrate('postgres://someone:hidden@127.0.0.1:1/x', 'up').catch((e) => e);
    expect(`${error.stack}${JSON.stringify(error)}`).toContain('ECONNREFUSED');
    expect(`${error.stack}${JSON.stringify(error)}`).not.toContain('hidden');
  });
  test('the database refuses a revision below 1', async () => {
    await expect(
      asAdmin(async () => {
        await sql`update definitions set revision = 0`.execute(database);
      }),
    ).rejects.toThrow('definitions_revision_check');
  });
});
