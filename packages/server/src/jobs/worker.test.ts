import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { asAdmin, describeWithDatabase, useDatabase } from '../testing/database.ts';
import { jobsFor, seriesOf } from '../testing/jobs.ts';
import { JobFailed } from './store.ts';
import { createWorker, type JobKinds, type JobRun } from './worker.ts';

const MINUTE = 60_000;

describeWithDatabase('the worker of the long jobs', () => {
  const context = useDatabase();
  const { pool, database } = context.open();
  const clock = { now: Date.parse('2026-01-15T10:00:00Z') };
  const { jobs, grants, queued } = jobsFor(database, () => new Date(clock.now));
  const lines: string[] = [];
  const write = (fields: object, message: string) => void lines.push(JSON.stringify({ ...fields, message }));
  const log = { info: write, warn: write, error: write };
  const workers: ReturnType<typeof createWorker>[] = [];
  const work = (kinds: JobKinds, more: object = {}) => {
    const worker = createWorker({ jobs, lease: grants.lease, log, tickMs: 20, kinds, ...more });
    workers.push(worker);
    worker.start();
    return worker;
  };
  const row = async (id: string) =>
    (await pool.query('select state, failure, attempts, done, step, result from jobs where id = $1', [id]))
      .rows[0];
  const reaches = (id: string, expected: object) =>
    vi.waitFor(async () => expect(await row(id)).toMatchObject(expected), { timeout: 10_000, interval: 20 });
  /** A kind that waits for the test. */
  const held = () => {
    const runs: (JobRun & { finish: () => void; fail: (error: Error) => void })[] = [];
    const kind = (run: JobRun) =>
      new Promise<object>((finish, fail) => runs.push({ ...run, finish: () => finish({}), fail }));
    return { runs, kinds: { series: kind } };
  };
  beforeAll(() => pool.query('create table pages (id uuid, job uuid, n int)'));
  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.stop()));
    await pool.query('truncate jobs, files, file_pieces, notifications cascade');
    lines.length = 0;
  });

  /** As if the processes at work had given no sign of life for so long. */
  const silence = (ms: number) =>
    pool.query(
      "update jobs set beat_at = beat_at - $1 * interval '1 millisecond' where beat_at is not null",
      [ms],
    );

  test('two jobs at once, the third waits its turn', async () => {
    const { runs, kinds } = held();
    const ids: string[] = [];
    for (const author of ['amber', 'basil', 'coral']) {
      ids.push(await queued(author));
      clock.now += 1;
    }
    work(kinds);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    await new Promise((done) => setTimeout(done, 100));
    expect(runs.map(({ id }) => id)).toEqual(ids.slice(0, 2));
    expect((await row(ids[2] as string)).state).toBe('queued');
    runs[0]?.finish();
    await reaches(ids[0] as string, { state: 'done', failure: null, result: {} });
    await reaches(ids[2] as string, { state: 'running' });
    expect(grants.destroyed).toEqual([ids[0]]);
  });
  test('two workers never take the same job', async () => {
    const ids = await Promise.all(Array.from({ length: 12 }, (_, i) => queued(`person-${i}`)));
    const other = jobsFor(context.open().database, () => new Date(clock.now)).jobs;
    const taken = await Promise.all(
      Array.from({ length: 30 }, (_, i) => (i % 2 ? jobs : other).take(['series'])),
    );
    const found = taken.flatMap((job) => (job ? [job.id] : []));
    expect(new Set(found).size).toBe(found.length);
    // `skip locked` may miss one: the next round takes it.
    for (let job = await jobs.take(['series']); job; job = await other.take(['series'])) found.push(job.id);
    expect(found.toSorted()).toEqual(ids.toSorted());
  });
  test('takes only the kinds that it can make', async () => {
    await queued('amber');
    expect(await jobs.take(['export'])).toBeNull();
    expect(await jobs.take([])).toBeNull();
  });

  test('a cancelled job stops in less than two seconds, even cancelled by another process', async () => {
    const { runs, kinds } = held();
    const id = await queued('amber');
    work(kinds, { tickMs: 1000 });
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    const start = performance.now();
    await jobs.cancel('amber', id);
    expect(grants.destroyed).toContain(id);
    await vi.waitFor(() => expect(runs[0]?.signal.aborted).toBe(true), { timeout: 3000 });
    expect(performance.now() - start).toBeLessThan(2000);
    // Whatever the run does then: neither the token nor the state are its own.
    await expect(runs[0]?.lease.freshToken()).rejects.toThrow();
    await expect(runs[0]?.step(3, 'page')).rejects.toThrow();
    runs[0]?.finish();
    await new Promise((done) => setTimeout(done, 50));
    expect(await row(id)).toMatchObject({ state: 'cancelled', done: 0, result: null });
  });
  test('a step tells a cancelled run at once', async () => {
    const { runs, kinds } = held();
    const id = await queued('amber');
    work(kinds, { tickMs: 60_000 });
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    await runs[0]?.step(2, 'maps');
    expect(await row(id)).toMatchObject({ done: 2, step: 'maps' });
    await jobs.cancel('amber', id);
    await expect(runs[0]?.step(3, 'page')).rejects.toThrow();
    expect(runs[0]?.signal.aborted).toBe(true);
  });

  test('killed in the middle of a series, it goes on after the pages already made', async () => {
    const real = jobsFor(database);
    const id = await real.queued('amber', seriesOf(randomUUID()));
    const child = spawn(process.execPath, [
      resolve(import.meta.dirname, '../testing/job-process.ts'),
      context.url,
    ]);
    try {
      await reaches(id, { state: 'running', done: 7 });
    } finally {
      child.kill('SIGKILL');
    }
    await once(child, 'exit');
    const pages: number[] = [];
    const kinds: JobKinds = {
      series: async ({ done, plan, step }) => {
        const total = plan.kind === 'series' ? plan.entities.length : 0;
        for (let page = done + 1; page <= total; page++) {
          pages.push(page);
          await pool.query('insert into pages values ($1, $2, $3)', [randomUUID(), id, page]);
          await step(page, 'page');
        }
        return { series: id };
      },
    };
    // Not at once: from here, a process that is only slow looks the same.
    const early = createWorker({ jobs: real.jobs, lease: grants.lease, log, tickMs: 20, kinds });
    early.start();
    await new Promise((done) => setTimeout(done, 100));
    await early.stop();
    expect(await row(id)).toMatchObject({ state: 'running', done: 7, attempts: 0 });
    await silence(61_000);
    work(kinds, { jobs: real.jobs });
    await reaches(id, { state: 'done', done: 20, attempts: 1, result: { series: id } });
    expect(pages[0]).toBe(8);
    const { rows } = await pool.query('select n from pages where job = $1 order by n', [id]);
    expect(rows.map(({ n }) => n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  test('killed three times, it is lost and its token destroyed', async () => {
    const id = await queued('amber');
    for (const attempts of [0, 1, 2]) {
      expect(await jobs.take(['series'])).toMatchObject({ id });
      expect(await row(id)).toMatchObject({ state: 'running', attempts });
      await silence(MINUTE + 1);
      await jobs.sweep();
    }
    expect(await row(id)).toMatchObject({ state: 'failed', failure: 'lost' });
    expect(grants.destroyed).toContain(id);
    expect(await jobs.take(['series'])).toBeNull();
  });
  test('a service whose clock is ahead does not take the job that another one is making', async () => {
    const id = await queued('amber');
    const taken = await jobs.take(['series']);
    const ahead = jobsFor(database, () => new Date(clock.now + 70_000)).jobs;
    await ahead.sweep();
    expect(await ahead.take(['series'])).toBeNull();
    expect(await jobs.step(taken?.run as string, 1, 'page')).toBe(true);
    expect(await row(id)).toMatchObject({ state: 'running', attempts: 0 });
  });
  test('a process that froze cannot write over the one that took its job again', async () => {
    const id = await queued('amber');
    const frozen = await jobs.take(['series']);
    await silence(MINUTE + 1);
    const next = await jobs.take(['series']);
    expect([frozen?.id, next?.id]).toEqual([id, id]);
    const [old, current] = [frozen?.run as string, next?.run as string];
    expect(await jobs.step(old, 9, 'page')).toBe(false);
    expect(await jobs.end(id, { state: 'done', result: {} }, { run: old })).toBe(false);
    expect(await jobs.beat([old, current])).toEqual(new Set([current]));
    await jobs.release([old]);
    expect(await row(id)).toMatchObject({ state: 'running', done: 0 });
  });

  test('neither keeps nor logs what an error says', async () => {
    const id = await queued('amber');
    work({ series: async () => Promise.reject(new Error('Atelier de Coral')) });
    await reaches(id, { state: 'failed', failure: 'render' });
    const { rows } = await pool.query('select jobs::text from jobs');
    expect(JSON.stringify(rows)).toContain(id);
    expect(JSON.stringify(rows)).not.toContain('Atelier');
    await vi.waitFor(() => expect(lines.join('')).toContain('render'));
    expect(lines.join('')).not.toMatch(/Atelier|Titre|amber|Zone 1/);
  });
  test('keeps the reason that a kind gives', async () => {
    const id = await queued('amber');
    work({ series: async () => Promise.reject(new JobFailed('print')) });
    await reaches(id, { state: 'failed', failure: 'print', result: null });
    // The code of the entity, for the author: never in the logs.
    const other = await queued('basil');
    await workers[0]?.stop();
    work({ series: async () => Promise.reject(new JobFailed('page', 'Z05')) });
    await reaches(other, { state: 'failed', failure: 'page', result: { entity: 'Z05' } });
    expect(lines.join('')).not.toContain('Z05');
  });
  test('a session refused by the Portal is told, whatever the reader of the layers makes of it', async () => {
    const id = await queued('amber');
    const refused = async () => Promise.reject(new JobFailed('session'));
    const lease = async () => ({ freshToken: refused, refresh: refused });
    const series = async (run: JobRun) => {
      await run.lease.freshToken().catch(() => Promise.reject(new Error('token')));
      return {};
    };
    work({ series }, { lease });
    await reaches(id, { state: 'failed', failure: 'session' });
  });

  test('waits for a database that is cut, and ends the job', async () => {
    const { runs, kinds } = held();
    const id = await queued('amber');
    work(kinds);
    await vi.waitFor(() => expect(runs).toHaveLength(1));
    await asAdmin((client) => client.query(`alter database ${context.name} allow_connections false`));
    await context.cut();
    const step = runs[0]?.step(5, 'page');
    await new Promise((done) => setTimeout(done, 1000));
    expect(runs[0]?.signal.aborted).toBe(false);
    await asAdmin((client) => client.query(`alter database ${context.name} allow_connections true`));
    await step;
    runs[0]?.finish();
    await reaches(id, { state: 'done', done: 5, attempts: 0 });
    // Once, not at each round.
    expect(lines.filter((line) => line.includes('unreachable'))).toHaveLength(1);
  });
  test('two hours at most from the authorisation, in the queue or not', async () => {
    const { runs, kinds } = held();
    const ids = [await queued('amber'), await queued('basil'), await queued('coral')];
    work(kinds);
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    clock.now += 120 * MINUTE;
    await new Promise((done) => setTimeout(done, 200));
    expect((await Promise.all(ids.map(row))).map(({ state }) => state).toSorted()).toEqual([
      ...['queued', 'running', 'running'],
    ]);
    clock.now += 1;
    for (const id of ids) await reaches(id, { state: 'failed', failure: 'stopped' });
    await vi.waitFor(() => expect(runs.every(({ signal }) => signal.aborted)).toBe(true));
  });
  test('stopped with the service, a job is queued again and nobody counts it as a crash', async () => {
    const id = await queued('amber');
    // It does not even listen to the signal.
    const worker = work({ series: () => new Promise(() => {}) });
    await reaches(id, { state: 'running' });
    const start = performance.now();
    await worker.stop();
    expect(performance.now() - start).toBeLessThan(5000);
    expect(await row(id)).toMatchObject({ state: 'queued', attempts: 0 });
    expect(grants.destroyed).not.toContain(id);
    await worker.stop();
    worker.wake();
    await new Promise((done) => setTimeout(done, 60));
    expect(await row(id)).toMatchObject({ state: 'queued' });
  });
  test('what a cancelled or failed job had already made goes, what another one made stays', async () => {
    const ids = [await queued('amber'), await queued('basil'), await queued('coral')];
    for (const id of ids)
      await pool.query(
        `insert into files (id, owner, job_id, output, type, size, sha256, created_at)
          values (gen_random_uuid(), 'amber', $1, 'pdf', 'application/pdf', 1, 'a', now())`,
        [id],
      );
    await jobs.cancel('amber', ids[0] as string);
    await jobs.end(ids[1] as string, { state: 'failed', failure: 'render' });
    await jobs.end(ids[2] as string, { state: 'done', result: {} });
    await jobs.sweep();
    expect((await pool.query('select job_id from files')).rows).toEqual([{ job_id: ids[2] }]);
  });
  test('the author is told once how a job ended, and nothing of one that they cancelled', async () => {
    const ids = [await queued('amber'), await queued('basil'), await queued('coral')];
    await jobs.cancel('amber', ids[0] as string);
    for (const _ of [1, 2]) {
      await jobs.end(ids[1] as string, { state: 'failed', failure: 'lost' });
      await jobs.end(ids[2] as string, { state: 'done', result: {} });
    }
    const { rows } = await pool.query(
      'select person, kind, target, detail from notifications order by person',
    );
    expect(rows).toEqual([
      { person: 'basil', kind: 'job-failed', target: ids[1], detail: { failure: 'lost' } },
      { person: 'coral', kind: 'job-done', target: ids[2], detail: {} },
    ]);
  });
  test('its token is neither in the base nor in the log, even when an error repeats it', async () => {
    const id = await queued('amber');
    work({
      series: async ({ lease }) => {
        const { token } = await lease.freshToken();
        throw Object.assign(new Error(token), { url: `https://server.example/0?token=${token}` });
      },
    });
    await reaches(id, { state: 'failed', failure: 'render' });
    await vi.waitFor(() => expect(lines.join('')).toContain('job failed'));
    expect(lines.join('')).not.toContain('token-of-the-job');
    const tables = await pool.query("select tablename from pg_tables where schemaname = 'public'");
    expect(tables.rows.length).toBeGreaterThan(10);
    for (const { tablename } of tables.rows) {
      const { rows } = await pool.query(`select t::text from "${tablename}" t`);
      expect(JSON.stringify(rows), tablename).not.toContain('token-of-the-job');
    }
  });
});
