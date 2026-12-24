import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { connect, createServer, type Socket } from 'node:net';
import { sql } from 'kysely';
import { afterEach, expect, test, vi } from 'vitest';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { open, retitle, startService } from './testing/service.ts';

const range = (count: number) => Array.from({ length: count }, (_, i) => i);

describeWithDatabase('several requests at once', () => {
  const context = useDatabase();
  const { database, pool } = context.open();
  const service = startService(database);
  const tab = randomUUID();
  const amber = service.as('amber', tab);
  const idOf = (url: string) => url.split('/').at(-1) as string;
  /** Every revision after the first has one row, in order, and the last is that of the infographic. */
  const expectNoHole = async (url: string, revision: number) => {
    const { rows } = await sql<{ revision: number }>`select revision from definition_changes
      where definition_id = ${idOf(url)}::uuid order by revision`.execute(database);
    expect(rows.map((row) => row.revision)).toEqual(range(revision - 1).map((i) => i + 2));
    expect((await amber('GET', url)).body.revision).toBe(revision);
  };
  afterEach(async () => {
    // Another minute for the limit of requests.
    service.clock.now += 60_000;
    await vi.waitFor(async () => expect(await context.transactions()).toBe(0));
    expect(pool.waitingCount).toBe(0);
    expect(pool.idleCount).toBe(pool.totalCount);
  });

  test('two changes of one revision: one is written, the other is told', async () => {
    for (const _ of range(10)) {
      const url = await open(amber);
      const answers = await Promise.all([
        amber('PATCH', url, retitle('A', 1)),
        amber('PATCH', url, retitle('B', 1)),
      ]);
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(answers.find(({ status }) => status === 409)?.body).toEqual({ error: 'conflict', revision: 2 });
      const written = answers[0]?.status === 200 ? 'A' : 'B';
      expect((await amber('GET', url)).body.definition.title.text).toBe(written);
      await expectNoHole(url, 2);
    }
  });
  test('one change sent several times at once is written once', async () => {
    for (const _ of range(10)) {
      const url = await open(amber);
      const change = retitle('A', 1);
      const answers = await Promise.all(range(5).map(() => amber('PATCH', url, change)));
      expect(answers.map(({ status, body }) => [status, body])).toEqual(
        range(5).map(() => [200, { revision: 2 }]),
      );
      await expectNoHole(url, 2);
    }
  });
  test('a change and a restoration at once follow one another', async () => {
    for (const _ of range(10)) {
      const url = await open(amber);
      const { body: version } = await amber('POST', `${url}/versions`, { name: 'V' });
      await amber('PATCH', url, retitle('A', 1));
      const [change, restored] = await Promise.all([
        amber('PATCH', url, retitle('B', 2)),
        amber('POST', `${url}/versions/${version.id}/restore`),
      ]);
      const last = change.status === 200 ? 4 : 3;
      if (change.status !== 200) expect(change).toMatchObject({ status: 409, body: { revision: 3 } });
      expect(restored).toMatchObject({ status: 200, body: { revision: last } });
      await expectNoHole(url, last);
      expect((await amber('GET', url)).body.definition.title.text).toBe('Un');
    }
  });
  test('a change and a take-over at once: written before, or refused after', async () => {
    const other = service.as('amber');
    for (const _ of range(10)) {
      const url = await open(amber);
      const [change, taken] = await Promise.all([
        amber('PATCH', url, retitle('A', 1)),
        other('PUT', `${url}/lock`, { takeOver: true }),
      ]);
      expect(taken.body.holder).toBe('you');
      expect([200, 423]).toContain(change.status);
      await expectNoHole(url, change.status === 200 ? 2 : 1);
      // Whatever the order, the lock is now that of the other tab.
      const { revision } = (await other('GET', url)).body;
      expect((await amber('PATCH', url, retitle('B', revision))).status).toBe(423);
      expect((await other('PATCH', url, retitle('C', revision))).status).toBe(200);
    }
  });
  test('two tabs that ask for a free lock at once: one gets it', async () => {
    for (const _ of range(10)) {
      const url = await open(amber);
      await amber('DELETE', `${url}/lock`);
      const answers = await Promise.all(range(4).map(() => service.as('amber')('PUT', `${url}/lock`, {})));
      expect(answers.filter(({ body }) => body.holder === 'you')).toHaveLength(1);
    }
  });
  test('a change and a deletion at once: never an answer that hides a loss', async () => {
    for (const _ of range(10)) {
      const url = await open(amber);
      const [change, deleted] = await Promise.all([
        amber('PATCH', url, retitle('A', 1)),
        amber('DELETE', url),
      ]);
      expect(deleted.status).toBe(204);
      expect([200, 404]).toContain(change.status);
      const { rows } = await sql`select revision from definitions where id = ${idOf(url)}::uuid`.execute(
        database,
      );
      expect(rows).toEqual([{ revision: change.status === 200 ? 2 : 1 }]);
    }
  });
  test('a version named during changes holds one whole revision', async () => {
    const url = await open(amber);
    const versions: { id: string; revision: number }[] = [];
    for (const i of range(10)) {
      const [, version] = await Promise.all([
        amber('PATCH', url, retitle(`T${i + 2}`, i + 1)),
        amber('POST', `${url}/versions`, { name: 'V' }),
      ]);
      versions.push(version.body);
    }
    for (const { id, revision } of versions) {
      const { body } = await amber('GET', `${url}/versions/${id}`);
      expect(body.definition.title.text).toBe(revision === 1 ? 'Un' : `T${revision}`);
    }
  });

  test('a transaction that fails at its last step writes nothing', async () => {
    const url = await open(amber);
    await sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'hidden detail'; end $$`.execute(
      database,
    );
    await sql`create trigger refuse before insert on definition_changes for each row execute function refuse()`.execute(
      database,
    );
    const change = retitle('A', 1);
    expect(await amber('PATCH', url, change)).toMatchObject({ status: 503, body: { error: 'unavailable' } });
    await sql`drop function refuse cascade`.execute(database);
    expect(service.log()).not.toContain('hidden detail');
    await expectNoHole(url, 1);
    expect(await amber('PATCH', url, change)).toMatchObject({ status: 200, body: { revision: 2 } });
  });

  test('an exhausted pool answers 503, then everything works again', async () => {
    const url = await open(amber);
    const held = await Promise.all(range(10).map(() => pool.connect()));
    try {
      const start = performance.now();
      const answers = await Promise.all(range(10).map(() => amber('PATCH', url, retitle('A', 1))));
      expect(answers.every(({ status, body }) => status === 503 && body.error === 'unavailable')).toBe(true);
      expect(performance.now() - start).toBeLessThan(3000);
    } finally {
      for (const client of held) client.release();
    }
    expect((await amber('PATCH', url, retitle('A', 1))).status).toBe(200);
  });
  test('a row held by another transaction gives 503 and leaves no transaction', async () => {
    const url = await open(amber);
    const holder = await pool.connect();
    await holder.query('begin');
    await holder.query('select 1 from definitions where id = $1 for update', [idOf(url)]);
    const change = retitle('A', 1);
    expect((await amber('PATCH', url, change)).status).toBe(503);
    await holder.query('rollback');
    holder.release();
    expect(await amber('PATCH', url, change)).toMatchObject({ status: 200, body: { revision: 2 } });
    await expectNoHole(url, 2);
  }, 10_000);

  test('a restart of the database loses no accepted change', async () => {
    const url = await open(amber);
    let revision = 1;
    let refused = 0;
    let stop = false;
    const cuts = (async () => {
      while (!stop) {
        await context.cut();
        await new Promise((next) => setTimeout(next, 15));
      }
    })();
    for (const i of range(60)) {
      const change = retitle(`T${i}`, revision);
      // As the application does: the same change again until it gets an answer.
      for (;;) {
        service.clock.now += 1000;
        const answer = await amber('PATCH', url, change);
        if (answer.status === 200) {
          expect(answer.body.revision).toBe(revision + 1);
          break;
        }
        expect(answer.status).toBe(503);
        refused++;
      }
      revision++;
    }
    stop = true;
    await cuts;
    expect(refused).toBeGreaterThan(0);
    await vi.waitFor(() => expectNoHole(url, 61));
  }, 30_000);
  test('a change whose commit got no answer is found again, not written twice', async () => {
    // Between the service and PostgreSQL: once armed, lets a commit through and cuts before its answer.
    let armed = false;
    const sockets = new Set<Socket>();
    const target = new URL(context.url);
    const databasePort = Number(target.port || 5432);
    const proxy = createServer((client) => {
      const server = connect(databasePort, target.hostname);
      let cutting = false;
      client.on('data', (data) => {
        if (armed && data.includes('commit')) cutting = true;
        server.write(data);
      });
      server.on('data', (data) => {
        if (!cutting) return void client.write(data);
        armed = false;
        client.destroy();
        server.destroy();
      });
      for (const socket of [client, server]) {
        sockets.add(socket);
        socket
          .on('error', () => {})
          .on('close', () => {
            client.destroy();
            server.destroy();
          });
      }
    }).listen(0, '127.0.0.1');
    await new Promise((ready) => proxy.once('listening', ready));
    target.port = String((proxy.address() as AddressInfo).port);
    const through = startService(context.open({}, target.href).database).as('amber', tab);
    const url = await open(amber);
    const change = retitle('A', 1);
    armed = true;
    expect(await through('PATCH', url, change)).toMatchObject({
      status: 503,
      body: { error: 'unavailable' },
    });
    expect(armed).toBe(false);
    await expectNoHole(url, 2);
    expect(await through('PATCH', url, change)).toMatchObject({ status: 200, body: { revision: 2 } });
    await expectNoHole(url, 2);
    for (const socket of sockets) socket.destroy();
    proxy.close();
  });

  // Of a service that froze in the middle of a transaction, too.
  test('PostgreSQL itself bounds every wait', async () => {
    const { rows } = await sql`select name, setting from pg_settings where name in
      ('lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout') order by name`.execute(
      database,
    );
    expect(rows).toEqual([
      { name: 'idle_in_transaction_session_timeout', setting: '10000' },
      { name: 'lock_timeout', setting: '2000' },
      { name: 'statement_timeout', setting: '4000' },
    ]);
  });
  test('a client that leaves halfway changes nothing, or everything', async () => {
    const live = startService(database);
    await live.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = live.app.server.address() as AddressInfo;
    const url = await open(amber);
    const change = retitle('A', 1);
    const body = JSON.stringify(change);
    const send = (sent: string, wait: number) =>
      new Promise<void>((done) => {
        const leaving = request(`http://127.0.0.1:${port}${url}`, {
          method: 'PATCH',
          headers: {
            'x-esri-authorization': 'Bearer token-amber',
            'x-tab': tab,
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          },
        });
        leaving.on('error', () => done()).on('close', () => done());
        leaving.write(sent, () => setTimeout(() => leaving.destroy(), wait));
      });
    await send(body.slice(0, 50), 20);
    await expectNoHole(url, 1);
    // The whole body, without waiting for the answer.
    await send(body, 0);
    await live.app.close();
    // Written already, in progress or never read: sent again, it is there once.
    expect(await amber('PATCH', url, change)).toMatchObject({ status: 200, body: { revision: 2 } });
    await expectNoHole(url, 2);
  });
});
