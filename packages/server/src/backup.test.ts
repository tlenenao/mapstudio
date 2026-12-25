import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from './testing/database.ts';

const SECRET = 'token|grant|secret|credential|password|cipher|sealed';
const script = readFileSync(resolve(import.meta.dirname, '../../../deploy/backup.sh'), 'utf8');
const excluded = [...script.matchAll(/--exclude-table-data (\w+)/g)].map(([, name]) => name);

describeWithDatabase('the backup', () => {
  const { database } = useDatabase().open();
  // pg_dump says nothing of an excluded table that is not there: one renamed would enter the file.
  const saved = async () => {
    const { rows } = await sql<{
      name: string;
    }>`select distinct table_name as name from information_schema.columns
      where table_schema = 'public' and (table_name ~ ${SECRET} or column_name ~ ${SECRET}) order by 1`.execute(
      database,
    );
    return rows.map(({ name }) => name).filter((name) => !excluded.includes(name));
  };
  test('holds no table of tokens', async () => {
    expect(await saved()).toEqual([]);
  });
  test('would be caught with one under another name', async () => {
    await sql`create table job_grants (id int); create table job_keys (sealed_token bytea)`.execute(database);
    expect(await saved()).toEqual(['job_keys']);
  });
});
