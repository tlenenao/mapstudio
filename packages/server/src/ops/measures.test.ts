import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
} from 'kysely';
import { describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../database.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { startService } from '../testing/service.ts';
import { createCounters } from './counters.ts';

const URL = '/api/measures';
const measure = (ms: number, name = 'interaction') => ({ name, ms });
const failure = { screen: 'editor', file: 'main.js', line: 3, column: 14 };
const body = (measures: object[], errors: object[] = []) => ({ measures, errors });

/** Writes nothing: keeps the queries that it would send. */
function recorded() {
  const queries: { sql: string; parameters: readonly unknown[] }[] = [];
  const database = new Kysely<Database>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
    log: ({ query }) => void queries.push(query),
  });
  const service = startService(database);
  return { ...service, queries, inserts: () => queries.filter(({ sql }) => sql.startsWith('insert')) };
}

describe('the route', () => {
  test('one query for each request, whatever it holds', async () => {
    const { as, inserts } = recorded();
    const measures = [measure(180), measure(200), measure(201), measure(70_000, 'open')];
    const { status, body: answer } = await as('amber')('POST', URL, body(measures, [failure, failure]));
    expect([status, answer]).toEqual([204, null]);
    expect(inserts()).toHaveLength(1);
    // In one order, so that two requests never wait for each other.
    expect(inserts()[0]?.parameters.slice(0, 16)).toEqual([
      ...['2026-01-15', 'error-editor', 0, 2],
      ...['2026-01-15', 'interaction', 3, 2],
      ...['2026-01-15', 'interaction', 4, 1],
      ...['2026-01-15', 'open', 15, 1],
    ]);
  });
  test('nothing to count, no query', async () => {
    const { as, queries } = recorded();
    expect((await as('amber')('POST', URL, body([]))).status).toBe(204);
    expect(queries).toEqual([]);
  });
  test.each([
    ['51 measures', body(Array.from({ length: 51 }, () => measure(1)))],
    ['an unknown name', body([measure(1, 'Bilan')])],
    ['one more field', { ...body([]), title: 'Bilan' }],
    ['a negative duration', body([measure(-1)])],
    ['an address', body([], [{ ...failure, file: 'https://app.example/x.js' }])],
    ['a path', body([], [{ ...failure, file: '../x.js' }])],
    ['a list', []],
  ])('refuses %s, and writes nothing', async (_, payload) => {
    const { as, queries, log } = recorded();
    const { status, body: answer } = await as('amber')('POST', URL, payload);
    expect([status, answer]).toEqual([400, { error: 'invalid' }]);
    expect(queries).toEqual([]);
    expect(log()).not.toContain('Bilan');
  });
  test('refuses a heavy body before it is read', async () => {
    const { as, queries } = recorded();
    expect((await as('amber')('POST', URL, { text: 'a'.repeat(20_000) })).status).toBe(413);
    expect(queries).toEqual([]);
  });
  test('needs a session', async () => {
    const { app, queries } = recorded();
    const response = await app.inject({ method: 'POST', url: URL, payload: body([measure(1)]) });
    expect(response.statusCode).toBe(401);
    expect(queries).toEqual([]);
  });
  test('an error is one line of the log: where, and nothing else', async () => {
    const { as, lines, log, queries } = recorded();
    await as('amber')('POST', URL, body([], [failure]));
    const line = lines.map((text) => JSON.parse(text)).find(({ msg }) => msg === 'browser error');
    const { level, time, pid, hostname, reqId, ...rest } = line;
    expect(rest).toEqual({ msg: 'browser error', ...failure });
    expect(log() + JSON.stringify(queries)).not.toContain('amber');
  });
  test('a file that the build does not hold is not named: it could be any word', async () => {
    const { as, log } = recorded();
    await as('amber')('POST', URL, body([], [{ ...failure, file: 'someone.js' }]));
    expect(log()).toContain('"file":null');
    expect(log()).not.toContain('someone');
  });
  test('a flood of errors does not fill the log, and is still counted', async () => {
    const { as, lines, clock, inserts } = recorded();
    const count = () => lines.filter((line) => line.includes('browser error')).length;
    const send = () => as('amber')('POST', URL, body([], Array(10).fill(failure)));
    for (let i = 0; i < 20; i++) await send();
    expect(count()).toBe(100);
    expect(inserts()).toHaveLength(20);
    clock.now += 3_600_000;
    await send();
    expect(count()).toBe(110);
  });
});

test('a base that is down stops nothing, and is only told in the log', async () => {
  const { pool, database } = openDatabase('postgres://someone:hidden@127.0.0.1:1/x');
  const { app, as, log } = startService(database);
  await createCounters({ database, now: () => new Date() }, app.log).add('export-pdf', 900);
  expect((await as('amber')('POST', URL, body([measure(1)]))).status).toBe(204);
  expect(log()).toContain('ECONNREFUSED');
  expect(log()).not.toMatch(/hidden|request failed/);
  await pool.end();
});

describeWithDatabase('the counters', () => {
  const context = useDatabase();
  const { database } = context.open();
  const rows = async () =>
    (
      await sql`select day::text, name, bucket, count from counters order by day, name, bucket`.execute(
        database,
      )
    ).rows;

  test('adds up, also two requests at once, and keeps nobody', async () => {
    const { as, log } = startService(database);
    const sent = body([measure(180), measure(200), measure(201), measure(70_000, 'open')], [failure]);
    const answers = await Promise.all([as('amber')('POST', URL, sent), as('jade')('POST', URL, sent)]);
    expect(answers.map(({ status }) => status)).toEqual([204, 204]);
    const day = '2026-01-15';
    expect(await rows()).toEqual([
      { day, name: 'error-editor', bucket: 0, count: 2 },
      { day, name: 'interaction', bucket: 3, count: 4 },
      { day, name: 'interaction', bucket: 4, count: 2 },
      { day, name: 'open', bucket: 15, count: 2 },
    ]);
    expect(log()).not.toMatch(/amber|jade/);
    expect(log()).not.toContain('not counted');
  });
  test('a flood adds no row, and a full counter stays full', async () => {
    const { as } = startService(database);
    const before = (await rows()).length;
    for (let i = 0; i < 20; i++) await as('amber')('POST', URL, body(Array(50).fill(measure(180))));
    expect(await rows()).toHaveLength(before);
    await sql`update counters set count = 2147483647 where name = 'open'`.execute(database);
    await as('amber')('POST', URL, body([measure(70_000, 'open')]));
    expect(await rows()).toContainEqual(expect.objectContaining({ name: 'open', count: 2147483647 }));
  });
  test('the first writing of a day erases what is older than 400 days', async () => {
    await sql`truncate counters`.execute(database);
    // 400 and 401 days before.
    await sql`insert into counters values ('2024-12-11', 'open', 1, 1), ('2024-12-10', 'open', 1, 1)`.execute(
      database,
    );
    const { as } = startService(database);
    await as('amber')('POST', URL, body([measure(1)]));
    expect((await rows()).map((row) => (row as { day: string }).day)).toEqual(['2024-12-11', '2026-01-15']);
  });
});
