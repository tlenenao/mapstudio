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

  /** This one, and all that follow. */
  async function undoFrom(name: string) {
    const names = Object.keys(migrations);
    for (const _ of names.slice(names.indexOf(name))) await migrate(context.url, 'down');
  }

  test('two services that start at once migrate once', async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.all([1, 2, 3].map(() => migrate(context.url, 'up')));
      expect((await sql`select name from kysely_migration`.execute(database)).rows).toEqual(
        Object.keys(migrations).map((name) => ({ name })),
      );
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
  test('the styles of the maps undone, with all that follows, and done again leave the work of everyone as it was', async () => {
    const created = await store.create(user, { definition: newDefinition('page-1'), layout: null });
    const policy = sql`select content from catalogue_entries where kind = 'layer-policy'`;
    await sql`insert into catalogue_entries (kind, id, version, content, retired, created_at)
      values ('layer-policy', 'repairs', 1, '{"id":"repairs"}', false, now())`.execute(database);
    await undoFrom('0005-map-styles');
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
    await undoFrom('0006-assistant-changes');
    await migrate(context.url, 'up');
    const { rows } = await sql`select author, label, assistant from definition_changes
      where definition_id = ${id}::uuid`.execute(database);
    expect(rows).toEqual([{ author: 'amber', label: 'Avant', assistant: false }]);
  });
  test('a base in use before the kept files keeps every row, up and down', async () => {
    await undoFrom('0009-files');
    await sql`truncate definitions, catalogue_entries, assets cascade`.execute(database);
    const { id } = await store.create(user, { definition: newDefinition('page-1'), layout: null });
    const [day, at] = [sql`'2026-01-15'::date`, sql`'2026-01-15T10:00:00Z'::timestamptz`];
    for (const row of [
      sql`definition_changes values (${id}::uuid, 2, gen_random_uuid(), 'amber', 'Avant', '[]', ${at}, true)`,
      sql`definition_versions values (gen_random_uuid(), ${id}::uuid, 1, 'V', 'amber', '{}', null, ${at})`,
      sql`edit_locks values (${id}::uuid, 'amber', gen_random_uuid(), ${at})`,
      sql`exports values (gen_random_uuid(), ${id}::uuid, 'pdf', 'amber', 1, 'x', ${at})`,
      sql`catalogue_entries values ('indicator', 'repairs', 1, '{}', false, null, null, ${at})`,
      sql`assets values (gen_random_uuid(), 'amber', 'image/png', 1, 1, 'a', 'x', ${at})`,
      sql`map_styles values ('style', 1, 'amber', 'layer', '{}', '{}', false, ${at})`,
      sql`counters values (${day}, 'open', 1, 3)`,
      sql`quotas values ('', 'exports', 10)`,
    ])
      await sql`insert into ${row}`.execute(database);
    const columns = Map.groupBy(
      (await catalogue()) as { table_name: string; column_name: string }[],
      (column) => column.table_name,
    );
    expect(columns.size).toBe(10);
    // Of the tables and the columns of that time.
    const rows = async () => {
      const all = [];
      for (const [table, of] of columns)
        all.push([
          table,
          (
            await sql`select ${sql.join(of.map((one) => sql.ref(one.column_name)))} from ${sql.table(table)}`.execute(
              database,
            )
          ).rows,
        ]);
      return all;
    };
    const before = await rows();
    for (const [table, some] of before) expect([table, some?.length]).toEqual([table, 1]);
    await migrate(context.url, 'up');
    expect(await rows()).toEqual(before);
    await undoFrom('0009-files');
    expect(await rows()).toEqual(before);
    await migrate(context.url, 'up');
    expect(await rows()).toEqual(before);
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
