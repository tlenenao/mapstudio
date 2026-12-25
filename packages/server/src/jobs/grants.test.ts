import { createSecretKey, randomBytes, randomUUID } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import { createOAuthServer, type OAuthOptions } from '../../../auth/src/testing/index.ts';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { seriesOf } from '../testing/jobs.ts';
import { config, json, open, startService } from '../testing/service.ts';
import { createGrants } from './grants.ts';
import { createJobs } from './store.ts';

const MINUTE = 60_000;
const key = createSecretKey(randomBytes(32));

describeWithDatabase('the authorisation of a job, and its tokens', () => {
  const context = useDatabase();
  const { pool, database } = context.open();
  afterEach(async () => {
    vi.restoreAllMocks();
    await pool.query('delete from jobs');
  });

  /** A job that `author` has just asked for, and a Portal where they are signed in. */
  async function setup(options: Partial<OAuthOptions> = {}, author = 'amber') {
    const oauth = createOAuthServer({ username: author, ...options });
    const clock = { now: Date.parse('2026-01-15T10:00:00Z') };
    const owners = new Map<string, string>();
    const fetch = (async (input, init) => {
      if (String(input).includes('/oauth2/')) {
        const response = await oauth.fetch(input, init);
        for (const token of oauth.accessTokens)
          if (!owners.has(token)) owners.set(token, oauth.options.username);
        return response;
      }
      const token = new Headers(init?.headers).get('X-Esri-Authorization')?.slice(7) ?? '';
      return json({ username: owners.get(token) ?? token.replace('token-', ''), groups: [] });
    }) as typeof globalThis.fetch;
    const deps = {
      ...{ database, fetch, key, now: () => new Date(clock.now) },
      ...{ portalUrl: config.portalUrl, clientId: config.clientId, publicUrl: 'https://studio.example' },
      wait: async (ms: number) => {
        clock.now += ms;
      },
    };
    const grants = createGrants(deps);
    const jobs = createJobs({ ...deps, newId: randomUUID, destroy: grants.destroy });
    // Only for the job to be accepted: the worker does not start without `listen`.
    const jobKinds = { series: async () => ({}) };
    const service = startService(database, { grants, jobKinds, now: deps.now, fetch });
    const call = service.as(author);
    const asked = await call('POST', '/api/jobs', seriesOf((await open(call)).split('/').at(-1) as string));
    const id = asked.body.id as string;
    const cookie = String(asked.headers['set-cookie']).split(';')[0] as string;
    const visit = (url: string, cookies = cookie) =>
      service.app.inject({ method: 'GET', url, headers: cookies ? { cookie: cookies } : {} });
    /** The person answers the Portal, which sends the browser back here. */
    const answer = (address: string) => oauth.authorize(address).replace('https://studio.example', '');
    return {
      ...{ oauth, clock, grants, jobs, service, call, id, cookie, visit, answer, deps },
      begin: async () => String((await visit(`/api/jobs/${id}/authorize`)).headers.location),
      back: (address: string) => visit(answer(address)),
      view: async () => (await call('GET', `/api/jobs/${id}`)).body,
      secrets: async (): Promise<Buffer[]> =>
        (await pool.query('select secret from job_grants where job_id = $1', [id])).rows.map(
          ({ secret }) => secret,
        ),
    };
  }
  async function granted(options: Partial<OAuthOptions> = {}, author?: string) {
    const made = await setup(options, author);
    expect((await made.back(await made.begin())).body).toContain('Accord reçu');
    return { ...made, lease: await made.grants.lease(made.id) };
  }

  test('the whole way: queued, and no secret in clear in a table, a log or the page', async () => {
    const { begin, visit, oauth, answer, view, id, cookie, service, grants } = await setup();
    const address = await begin();
    const query = new URL(address).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      ...{ client_id: 'mapstudio', response_type: 'code', code_challenge_method: 'S256', expiration: '130' },
      redirect_uri: 'https://studio.example/api/jobs/return',
      state: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
    });
    const dump = async () => {
      const { rows } = await pool.query(
        "select table_name as name from information_schema.tables where table_schema = 'public'",
      );
      const all = await Promise.all(rows.map(({ name }) => pool.query(`select t::text from ${name} t`)));
      return JSON.stringify(all.map((one) => one.rows)).toLowerCase();
    };
    const during = await dump();
    const back = answer(address);
    const page = await visit(back);
    expect([page.statusCode, page.headers['cache-control'], page.headers['referrer-policy']]).toEqual([
      ...[200, 'no-store', 'no-referrer'],
    ]);
    expect((await view()).state).toBe('queued');
    await (await grants.lease(id)).freshToken();
    // In a body, never in an address.
    expect(oauth.calls.map(({ query: sent, method }) => [sent, method])).toEqual([
      ['', 'POST'],
      ['', 'POST'],
    ]);
    const tables = during + (await dump());
    const inBase = (text: string) =>
      [text, Buffer.from(text).toString('hex')].some((form) => tables.includes(form.toLowerCase()));
    const log = service.log();
    // The search works: it finds what is there.
    expect([inBase(id), inBase('amber'), log.includes('/jobs/return'), log.includes(id)]).toEqual([
      ...[true, true, true, true],
    ]);
    const hidden = [
      ...[query.get('state'), oauth.calls[0]?.params.code_verifier, cookie.split('=')[1]],
      ...[new URLSearchParams(back.split('?')[1]).get('code'), ...oauth.accessTokens, ...oauth.refreshTokens],
    ] as string[];
    expect(hidden).toHaveLength(7);
    for (const secret of hidden) {
      expect(secret.length).toBeGreaterThan(5);
      expect([secret, inBase(secret), log.includes(secret), page.body.includes(secret)]).toEqual([
        ...[secret, false, false, false],
      ]);
    }
    expect(log).not.toContain('amber');
  });

  test('a state only works once, even twice at the same moment', async () => {
    const { begin, oauth, visit, answer, view } = await setup();
    const back = answer(await begin());
    const both = await Promise.all([visit(back), visit(back)]);
    expect(both.map(({ statusCode }) => statusCode).toSorted()).toEqual([200, 400]);
    expect((await visit(back)).statusCode).toBe(400);
    expect([(await view()).state, oauth.calls.length]).toEqual(['queued', 1]);
  });
  test('the state of a job works neither with the cookie of another, nor in another browser', async () => {
    const [mine, other] = [await setup(), await setup({}, 'basil')];
    const back = mine.answer(await mine.begin());
    // Also under the name of the first one.
    const renamed = `mapstudio-job-${mine.id}=${other.cookie.split('=')[1]}`;
    for (const cookies of [other.cookie, renamed, '']) {
      expect((await mine.visit(back, cookies)).statusCode).toBe(400);
      expect((await mine.visit(`/api/jobs/${mine.id}/authorize`, cookies)).headers.location).toBeUndefined();
    }
    expect([(await mine.view()).state, mine.oauth.calls]).toEqual(['prepared', []]);
    // The right browser still can, among other cookies.
    expect((await mine.visit(back, `a=b; ${other.cookie}; ${mine.cookie}`)).statusCode).toBe(200);
  });
  test('asked twice, only the last request comes back', async () => {
    const { begin, back, view } = await setup();
    const [first, second] = [await begin(), await begin()];
    expect((await back(first)).statusCode).toBe(400);
    expect((await back(second)).statusCode).toBe(200);
    expect((await view()).state).toBe('queued');
  });
  test('an authorised job cannot be authorised again: its token stays', async () => {
    const { visit, id, secrets, lease } = await granted();
    const before = await secrets();
    expect((await visit(`/api/jobs/${id}/authorize`)).statusCode).toBe(400);
    expect(await secrets()).toEqual(before);
    await lease.freshToken();
  });
  test('HEAD does not use the state', async () => {
    const { begin, answer, service, cookie, visit } = await setup();
    const url = answer(await begin());
    await service.app.inject({ method: 'HEAD', url, headers: { cookie } });
    expect((await visit(url)).statusCode).toBe(200);
  });

  test.each([
    ['the person refuses', { failure: 'denied' }, 'not-authorised', 'Accord refusé'],
    ['the Portal refuses the code', { failure: 'refused' }, 'not-authorised', 'Accord refusé'],
    ['another account answers', { username: 'basil' }, 'other-person', 'Autre compte'],
    ['the case of the name differs', { username: 'Amber' }, 'other-person', 'Autre compte'],
    ['the organisation allows 60 minutes', { maxMinutes: 60 }, 'too-short', '130 minutes'],
    ['the Portal does not tell the duration', { maxMinutes: Number.NaN }, 'too-short', '130 minutes'],
  ] as const)('%s: the job fails, and no token stays', async (_, options, failure, said) => {
    const { begin, oauth, back, view, secrets, service } = await setup();
    const address = await begin();
    Object.assign(oauth.options, options);
    expect((await back(address)).body).toContain(said);
    expect(await view()).toMatchObject({ state: 'failed', failure });
    expect(await secrets()).toEqual([]);
    expect(oauth.calls.some(({ path }) => path === 'revokeToken')).toBe(false);
    expect(service.log()).toContain(failure);
  });
  test.each(['network', 'http-500', 'json-500'] as const)(
    'the Portal is down (%s): the job waits, and the link works again',
    async (failure) => {
      const { begin, back, view, oauth } = await setup();
      const address = await begin();
      oauth.options.failure = failure;
      expect((await back(address)).statusCode).toBe(503);
      expect((await view()).state).toBe('prepared');
      oauth.options.failure = 'none';
      expect((await back(await begin())).statusCode).toBe(200);
    },
  );
  test.each([
    [0, 200],
    [1000, 400],
  ])('comes back ten minutes and %i ms later: %i', async (after, status) => {
    const { begin, back, clock, oauth } = await setup();
    const address = await begin();
    clock.now += 10 * MINUTE + after;
    expect((await back(address)).statusCode).toBe(status);
    expect(oauth.calls).toHaveLength(status === 200 ? 1 : 0);
  });
  test('cancelled while the Portal answers: no token is written', async () => {
    const { begin, back, oauth, call, id, view, secrets } = await setup();
    const address = await begin();
    const ask = oauth.fetch;
    oauth.fetch = (async (input, init) => {
      await call('DELETE', `/api/jobs/${id}`);
      return ask(input, init);
    }) as typeof fetch;
    expect((await back(address)).statusCode).toBe(400);
    expect([(await view()).state, await secrets()]).toEqual(['cancelled', []]);
  });
  test('the database is down: a page all the same, and nothing of the request in the log', async () => {
    const { begin, answer, visit, service } = await setup();
    const back = answer(await begin());
    vi.spyOn(database, 'selectFrom').mockImplementation(() => {
      throw new Error(back);
    });
    const page = await visit(back);
    expect([page.statusCode, page.headers['content-type']]).toEqual([503, 'text/html; charset=utf-8']);
    expect(service.log()).not.toMatch(/state=|code=/);
  });
  test('writes nothing that it received in its page', async () => {
    const { begin, visit, service, view } = await setup();
    const state = new URL(await begin()).searchParams.get('state');
    const attack = encodeURIComponent('<script>alert(1)</script>');
    for (const query of [
      `error=${attack}&error_description=${attack}&state=${attack}`,
      `state=${attack}&state=b&code=${attack}`,
      `error=access_denied&error_description=${attack}&state=${state}`,
    ]) {
      const { body } = await visit(`/api/jobs/return?${query}`);
      expect(body).toContain('Vous pouvez fermer cette fenêtre.');
      expect(body).not.toMatch(/script|alert/);
    }
    expect((await view()).failure).toBe('not-authorised');
    expect(service.log()).not.toContain('alert');
  });

  test.each(['none', 'soft', 'strict'] as const)('gives a token for two hours (%s)', async (rotation) => {
    const { lease, clock, oauth } = await granted({ rotation });
    const seen = new Map<string, number>();
    for (let minute = 0; minute < 120; minute++) {
      const { token } = await lease.freshToken();
      if (!seen.has(token)) seen.set(token, clock.now);
      // Never one that is over.
      expect(clock.now - (seen.get(token) as number)).toBeLessThan(30 * MINUTE);
      // What was asked for in the background arrives.
      await new Promise((done) => setTimeout(done, 5));
      clock.now += MINUTE;
    }
    expect(seen.size).toBeGreaterThanOrEqual(4);
    expect(oauth.calls.length).toBeLessThan(10);
  });
  test('two requests at the same moment make one renewal', async () => {
    const { lease, oauth } = await granted({ rotation: 'strict' });
    const [first, ...others] = await Promise.all([lease.freshToken(), lease.freshToken(), lease.refresh()]);
    expect(others).toEqual([first, first]);
    expect(oauth.calls).toHaveLength(2);
    const [next, same] = await Promise.all([lease.refresh(first.token), lease.refresh(first.token)]);
    expect(next).toEqual(same);
    expect(next).not.toEqual(first);
    // Refused by a server after the renewal of another caller.
    expect(await lease.refresh(first.token)).toEqual(next);
    expect(oauth.calls).toHaveLength(3);
  });
  test('the new refresh token is written first: another process goes on with it', async () => {
    const { lease, id, deps, oauth } = await granted({ rotation: 'strict' });
    // Even when the database fails just after the answer of the Portal.
    vi.spyOn(database, 'transaction').mockImplementationOnce(() => {
      throw new Error('cut');
    });
    await lease.freshToken();
    expect(oauth.calls).toHaveLength(2);
    const next = await createGrants(deps).lease(id);
    expect((await next.freshToken()).token).toMatch(/^access-/);
  });
  test.each([
    [8, true],
    [60, false],
  ])('the Portal is down for %i minutes: goes on is %s', async (minutes, goesOn) => {
    const { lease, clock, oauth } = await granted();
    await lease.freshToken();
    clock.now += 30 * MINUTE;
    const end = clock.now + minutes * MINUTE;
    oauth.options.failure = 'http-500';
    const ask = oauth.fetch;
    oauth.fetch = ((input, init) => {
      if (clock.now >= end) oauth.options.failure = 'none';
      return ask(input, init);
    }) as typeof fetch;
    const asked = lease.freshToken();
    if (goesOn) expect((await asked).token).toMatch(/^access-/);
    else await expect(asked).rejects.toMatchObject({ failure: 'session' });
  });
  test('the Portal refuses to renew: the job stops at once', async () => {
    const { lease, oauth } = await granted();
    await lease.freshToken();
    oauth.options.failure = 'refused';
    await expect(lease.refresh()).rejects.toMatchObject({ failure: 'session' });
    await expect(lease.freshToken()).rejects.toMatchObject({ failure: 'session' });
  });
  test('a secret changed, moved from another job, or closed with another key does not open', async () => {
    const [one, two] = [await granted(), await granted({}, 'basil')];
    const [secret] = (await one.secrets()) as [Buffer];
    const write = (bytes: Buffer) => pool.query('update job_grants set secret = $1', [bytes]);
    const failure = { failure: 'session' };
    const changed = Buffer.from(secret);
    changed[30] = (changed[30] as number) ^ 1;
    await write(changed);
    await expect(one.lease.freshToken()).rejects.toMatchObject(failure);
    await write(secret);
    await expect(two.lease.freshToken()).rejects.toMatchObject(failure);
    const otherKey = createGrants({ ...one.deps, key: createSecretKey(randomBytes(32)) });
    await expect((await otherKey.lease(one.id)).freshToken()).rejects.toMatchObject(failure);
    expect((await one.lease.freshToken()).token).toMatch(/^access-/);
  });
  test('a new run does not take the token that the former run was still asking for', async () => {
    const { lease, id, grants, oauth } = await granted();
    const [ask, asked, answered] = [
      oauth.fetch,
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    oauth.fetch = (async (input, init) => {
      asked.resolve();
      await answered.promise;
      return ask(input, init);
    }) as typeof fetch;
    const former = lease.freshToken();
    await asked.promise;
    await pool.query("update jobs set author = 'basil' where id = $1", [id]);
    const next = grants.lease(id).then((run) => run.freshToken());
    next.catch(() => {});
    answered.resolve();
    await former;
    await expect(next).rejects.toMatchObject({ failure: 'session' });
  });
  test('the author of the job changed in the database: its token does not open, nor stays in memory', async () => {
    const { lease, id, grants, oauth } = await granted();
    await lease.freshToken();
    await pool.query("update jobs set author = 'basil' where id = $1", [id]);
    // A new run of the job, for the person now written there.
    await expect((await grants.lease(id)).freshToken()).rejects.toMatchObject({ failure: 'session' });
    expect(oauth.calls).toHaveLength(2);
  });
  test('a token written late lives no longer: its life started when it was received', async () => {
    const { lease, clock } = await granted();
    const open = database.transaction.bind(database);
    let received = 0;
    vi.spyOn(database, 'transaction').mockImplementation(() => {
      received ||= clock.now;
      if (clock.now < received + 18 * MINUTE) throw new Error('down');
      return open();
    });
    const { token } = await lease.freshToken();
    clock.now = received + 30 * MINUTE;
    expect((await lease.freshToken()).token).not.toBe(token);
  });
  test('a token over before it could be written is not given', async () => {
    const { lease, clock, oauth } = await granted();
    const ask = oauth.fetch;
    oauth.fetch = (async (input, init) => {
      const answer = await (await ask(input, init)).json();
      // The first one only.
      return json(oauth.calls.length === 2 ? { ...answer, expires_in: 60 } : answer);
    }) as typeof fetch;
    const open = database.transaction.bind(database);
    const start = clock.now;
    vi.spyOn(database, 'transaction').mockImplementation(() => {
      if (clock.now < start + 2 * MINUTE) throw new Error('down');
      return open();
    });
    await lease.freshToken();
    expect(oauth.calls).toHaveLength(3);
  });
  test('started again without the key: the jobs fail, and no token is left', async () => {
    const [runs, waits] = [await granted(), await setup({}, 'basil')];
    await waits.begin();
    const off = startService(database, { now: runs.deps.now });
    await off.app.listen({ port: 0, host: '127.0.0.1' });
    await expect.poll(() => off.log()).toContain('jobs stopped: JOBS_KEY is no longer set');
    await off.app.close();
    for (const { view, secrets } of [runs, waits]) {
      expect(await view()).toMatchObject({ state: 'failed', failure: 'switched-off' });
      expect(await secrets()).toEqual([]);
    }
    const { rows } = await pool.query(
      "select person, detail from notifications where kind = 'job-failed' and target = $1",
      [runs.id],
    );
    expect(rows).toEqual([{ person: 'amber', detail: { failure: 'switched-off' } }]);
  });
  test('started again without the key while the database is down: tried again until no token is left', async () => {
    const { deps, view, secrets } = await granted();
    const [select, later] = [database.selectFrom.bind(database), globalThis.setTimeout];
    let isDown = true;
    vi.spyOn(database, 'selectFrom').mockImplementation(((table: 'jobs') => {
      if (isDown) throw new Error('down');
      return select(table);
    }) as typeof database.selectFrom);
    // The minute between two tries.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) =>
      later(run, ms === MINUTE ? 20 : ms)) as typeof setTimeout);
    const off = startService(database, { now: deps.now });
    await off.app.listen({ port: 0, host: '127.0.0.1' });
    await expect.poll(() => off.log()).toContain('jobs not stopped');
    isDown = false;
    await expect.poll(secrets).toEqual([]);
    expect(await view()).toMatchObject({ state: 'failed', failure: 'switched-off' });
    await off.app.close();
  });
  test.each([
    ['done', { state: 'done', result: {} }],
    ['failed', { state: 'failed', failure: 'render' }],
    ['cancelled', { state: 'cancelled' }],
  ] as const)('once %s, no token is left, not even in memory', async (_, outcome) => {
    const { lease, jobs, id, secrets, oauth } = await granted();
    await lease.freshToken();
    await jobs.end(id, outcome);
    expect(await secrets()).toEqual([]);
    await expect(lease.freshToken()).rejects.toMatchObject({ failure: 'session' });
    expect(oauth.calls).toHaveLength(2);
  });
  test('ended while the Portal is down: it is no longer asked', async () => {
    const { lease, jobs, id, oauth } = await granted();
    oauth.options.failure = 'http-500';
    const ask = oauth.fetch;
    oauth.fetch = (async (input, init) => {
      await jobs.end(id, { state: 'cancelled' });
      return ask(input, init);
    }) as typeof fetch;
    await expect(lease.freshToken()).rejects.toMatchObject({ failure: 'session' });
    expect(oauth.calls).toHaveLength(2);
  });
  test('not authorised in time, or two hours after, no token is left', async () => {
    const waits = await setup({}, 'basil');
    await waits.begin();
    waits.clock.now += 11 * MINUTE;
    await waits.jobs.sweep();
    expect([(await waits.view()).failure, await waits.secrets()]).toEqual(['expired', []]);
    const runs = await granted();
    runs.clock.now += 121 * MINUTE;
    await runs.jobs.sweep();
    expect([(await runs.view()).failure, await runs.secrets()]).toEqual(['stopped', []]);
  });
});
