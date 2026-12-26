import { once } from 'node:events';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TurnEvent, turnEventSchema } from '@mapstudio/core';
import { CAPTURED, sampleContext } from '@mapstudio/core/testing';
import { sql } from 'kysely';
import { afterEach, expect, test, vi } from 'vitest';
import { takeTurn } from './assistant/gateway.ts';
import { type AssistantConfig, withBeats } from './assistant/routes.ts';
import { DONE, piece } from './assistant/testing/chat-server.ts';
import { ApiFailure } from './failure.ts';
import { describeWithDatabase, useDatabase } from './testing/database.ts';
import { config, fakePortal, startService } from './testing/service.ts';

const URL_OF_TURNS = '/api/assistant/turns';
const DAY = 24 * 3_600_000;
const PROVIDER = 'http://model:11434/v1';
const SIMULATED: AssistantConfig = {
  ...{ provider: 'simulated', url: null, key: null, model: '', openPortals: [], agreement: false },
  perDay: 200,
};
const MODEL: AssistantConfig = { ...SIMULATED, provider: 'ollama', url: PROVIDER, model: 'small' };
const turnOf = (changes: object = {}) => ({
  ...{ request: 'ce graphique en barres triées', context: sampleContext(), history: [], step: 1 },
  repair: null,
  ...changes,
});
const REPLY = JSON.stringify({ say: 'Voici la page.', result: { kind: 'answer' } });
const chat = (...parts: string[]) => new Response(parts.join(''));
const whole = () => chat(piece(REPLY), piece('', 'stop'), DONE);
const eventsOf = (body: string): TurnEvent[] =>
  body
    .trimEnd()
    .split('\n')
    .map((line) => turnEventSchema.parse(JSON.parse(line)));

afterEach(() => void vi.useRealTimers());

test('a silent provider: signs of life, then given up', async () => {
  vi.useFakeTimers();
  const silent = {
    ...({ name: 'ollama', model: 'small' } as const),
    ask: async function* () {
      await new Promise(() => {});
      return null;
    },
  };
  const turn = { ...turnOf(), step: 1, repair: null, history: [] } as const;
  const pieces = withBeats(takeTurn(turn, silent, new AbortController().signal));
  for (let i = 0; i < 3; i++) {
    const next = pieces.next();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await next).toEqual({ done: false, value: '' });
  }
  const last = expect(pieces.next()).rejects.toMatchObject({ code: 'unavailable', reason: 'timeout' });
  await vi.advanceTimersByTimeAsync(5000);
  await last;
  expect(vi.getTimerCount()).toBe(0);
});

describeWithDatabase('the assistant', () => {
  const context = useDatabase();
  const { database } = context.open();
  const portal = fakePortal();
  const asked: { headers: string; body: string; signal: AbortSignal }[] = [];
  const model = { answer: async (_: AbortSignal): Promise<Response> => whole() };
  const fetch = async (url: URL | string, init: RequestInit) => {
    if (!String(url).startsWith(PROVIDER)) return portal.fetch(url, init);
    const signal = init.signal as AbortSignal;
    asked.push({ headers: JSON.stringify([...new Headers(init.headers)]), body: String(init.body), signal });
    return model.answer(signal);
  };
  const serviceOf = (assistant: AssistantConfig | null, changes: object = {}) =>
    startService(database, { fetch, config: { ...config, assistant, ...changes } });
  const rows = () => database.selectFrom('assistant_calls').selectAll().orderBy('created_at').execute();
  type Service = ReturnType<typeof startService>;
  const send = async (service: Service, body: unknown = turnOf(), username = 'amber') => {
    const { statusCode, body: text } = await service.app.inject({
      ...{ method: 'POST', url: URL_OF_TURNS, payload: body as object },
      headers: { 'x-esri-authorization': `Bearer token-${username}` },
    });
    return { status: statusCode, text };
  };
  /** Over the network, for what a client does in the middle of an answer. */
  const listening = async (service: Service) => {
    const { app } = service;
    if (!app.server.listening) await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    const request = httpRequest({
      ...{ host: '127.0.0.1', port, method: 'POST', path: URL_OF_TURNS },
      headers: { 'content-type': 'application/json', 'x-esri-authorization': 'Bearer token-amber' },
    });
    request.on('error', () => {});
    request.end(JSON.stringify(turnOf()));
    const [response] = (await once(request, 'response')) as [IncomingMessage];
    response.on('error', () => {});
    await once(response, 'data');
    return { request, response };
  };
  const release = new AbortController();
  /** Until it is told to stop. */
  const hanging = (signal: AbortSignal) =>
    new Promise<Response>((_, reject) => {
      const either = AbortSignal.any([signal, release.signal]);
      either.addEventListener('abort', () => reject(either.reason), { once: true });
    });

  afterEach(async () => {
    asked.length = 0;
    model.answer = async () => whole();
    await database.deleteFrom('assistant_calls').execute();
  });

  test('off: no route, and the settings say nothing', async () => {
    const service = serviceOf(null);
    expect(await send(service)).toEqual({ status: 404, text: '{"error":"not-found"}' });
    expect((await service.as('amber')('GET', '/api/settings')).body.assistant).toBeNull();
  });
  test('the settings say whether a model answers, and nothing more', async () => {
    const settings = async (assistant: AssistantConfig) =>
      (await serviceOf(assistant).as('amber')('GET', '/api/settings')).body.assistant;
    expect(await settings(SIMULATED)).toEqual({ provider: 'simulated' });
    expect(await settings(MODEL)).toEqual({ provider: 'model' });
  });
  test('a provider that lacks something stops the service', async () => {
    await expect(serviceOf({ ...MODEL, model: '' }).app.ready()).rejects.toThrow('Configuration refused');
  });
  test('simulated: the words in pieces, then the whole text, and one row', async () => {
    const service = serviceOf(SIMULATED);
    const response = await service.app.inject({
      ...{ method: 'POST', url: URL_OF_TURNS, payload: turnOf() },
      headers: { 'x-esri-authorization': 'Bearer token-amber' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      ...{ 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
    });
    const events = eventsOf(response.body);
    expect(events[0]).toEqual({ say: '' });
    const said = events.map((event) => ('say' in event ? event.say : '')).join('');
    expect(JSON.parse((events.at(-1) as { text: string }).text).say).toBe(said);
    expect(await rows()).toEqual([
      {
        ...{ id: expect.any(String), author: 'amber', provider: 'simulated', model: 'recordings' },
        ...{ prompt_version: expect.any(String), step: 1, repaired: false, status: 'valid' },
        ...{ input_units: null, output_units: null, ms: 0, created_at: new Date(service.clock.now) },
      },
    ]);
  });
  test('the row tells the repair, the tokens, and an answer that is not valid', async () => {
    model.answer = async () =>
      chat(
        piece('{"say":"Voici."}'),
        `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 70, completion_tokens: 9 } })}\n\n`,
        DONE,
      );
    const repair = { answer: '{}', problems: [{ code: 'not-json', path: '' }] };
    const { text } = await send(serviceOf(MODEL), turnOf({ step: 2, repair }));
    expect(eventsOf(text).at(-1)).toEqual({ text: '{"say":"Voici."}' });
    expect(await rows()).toMatchObject([
      { step: 2, repaired: true, status: 'invalid', input_units: 70, output_units: 9 },
    ]);
  });
  test('refused before any call: a stranger, a field of too much, an address with a token', async () => {
    const service = serviceOf(MODEL);
    const { statusCode } = await service.app.inject({
      ...{ method: 'POST', url: URL_OF_TURNS, payload: '{"never read' },
      headers: { 'content-type': 'application/json' },
    });
    expect(statusCode).toBe(401);
    const page = sampleContext();
    const [block, ...blocks] = page.blocks;
    for (const body of [
      { ...turnOf(), token: 'token-amber' },
      turnOf({ context: { ...page, token: 'token-amber' } }),
      turnOf({ context: { ...page, blocks: [{ ...block, token: 'token-amber' }, ...blocks] } }),
      turnOf({ history: [{ request: 'a', say: 'b', token: 'token-amber' }] }),
      turnOf({ request: '' }),
    ])
      expect(await send(service, body)).toEqual({ status: 400, text: '{"error":"invalid"}' });
    for (const request of [
      'ouvre https://portal.example/data?f=json&token=token-amber',
      'https://portal.example/#access_token=token-amber',
      'https://portal.example/?u=%3Ftoken%3Dtoken-amber',
      'avec Bearer token-amber',
      ...['Bearer%20token-amber', 'Bearer: token-amber', '{"token":"token-amber"}', 'token: token-amber'],
      ...['to\u200bken=token-amber', 'token%253Dtoken-amber', 'mot de passe: token-amber'],
      'http://192.0.2.3:6080/arcgis/admin',
    ]) {
      const refused = { status: 400, text: '{"error":"invalid","path":"/request"}' };
      expect(await send(service, turnOf({ request }))).toEqual(refused);
      const history = [{ request, say: 'Voici.' }];
      expect(await send(service, turnOf({ history }))).toEqual({
        ...refused,
        text: '{"error":"invalid","path":"/history"}',
      });
    }
    for (const [changes, path] of [
      [{ history: [{ request: 'a', say: 'x?token=token-amber' }] }, '/history'],
      [{ repair: { answer: '{}', problems: [{ code: 'schema', path: 'token=token-amber' }] } }, '/repair'],
    ] as const) {
      const text = JSON.stringify({ error: 'invalid', path });
      expect(await send(service, turnOf(changes))).toEqual({ status: 400, text });
    }
    expect((await send(service, turnOf({ context: 'x'.repeat(384 * 1024) }))).status).toBe(413);
    expect(asked).toEqual([]);
    expect(await rows()).toEqual([]);
  });
  test('no token and no word of the person anywhere but in the call', async () => {
    const service = serviceOf(MODEL);
    const answers = [
      async () => whole(),
      async () => chat(piece('nothing')),
      async () => new Response('token-amber secret-7', { status: 500 }),
      async () => Promise.reject(new Error('token-amber secret-7')),
    ];
    for (let i = 0; i < 100; i++) {
      model.answer = answers[i % answers.length] as typeof model.answer;
      const step = (i % 3) + 1;
      const history = i % 2 ? [{ request: 'peins le secret-7', say: 'Voici.' }] : [];
      const shape = i % 10 === 9 ? { token: 'token-amber' } : {};
      await send(service, {
        ...turnOf({ request: `peins en vert le secret-7, ${i}`, step, history }),
        ...shape,
      });
    }
    expect(asked).toHaveLength(90);
    expect(asked.every(({ body }) => body.includes('secret-7'))).toBe(true);
    expect(JSON.stringify(asked)).not.toContain('token-amber');
    const all = await rows();
    expect(all).toHaveLength(90);
    for (const kept of [service.log(), JSON.stringify(all)]) {
      expect(kept).not.toContain('token-amber');
      expect(kept).not.toContain('secret-7');
    }
  });
  test('a model that was captured: nothing of its answers is kept', async () => {
    const service = serviceOf(MODEL);
    for (const { text } of CAPTURED) {
      model.answer = async () => chat(piece(text), piece('', 'stop'), DONE);
      // Refused, then the same once more.
      await send(service, turnOf({ request: 'peins en vert le secret-7' }));
      const repair = { answer: text.slice(0, 16_000), problems: [{ code: 'schema', path: '' }] };
      await send(service, turnOf({ request: 'peins en vert le secret-7', repair }));
    }
    const all = await rows();
    expect(all.length).toBeGreaterThan(CAPTURED.length);
    expect(asked.every(({ headers, body }) => !`${headers}${body}`.includes('token-amber'))).toBe(true);
    for (const kept of [service.log(), JSON.stringify(all)])
      expect(kept).not.toMatch(/token-amber|secret-7|kestrel/i);
  });
  test.each([
    ['500', async () => new Response('hidden', { status: 500 }), 'unavailable'],
    ['401', async () => new Response('hidden', { status: 401 }), 'unavailable'],
    ['429', async () => new Response('hidden', { status: 429 }), 'busy'],
    ['a cut', async () => chat(piece('{"say":"hidden')), 'unavailable'],
  ])('a provider that fails, %s: a last line says so', async (_, answer, error) => {
    model.answer = answer;
    const service = serviceOf(MODEL);
    const { status, text } = await send(service);
    expect(status).toBe(200);
    expect(eventsOf(text).at(-1)).toEqual({ error });
    expect(await rows()).toMatchObject([{ status: error }]);
    expect(service.log()).toContain('PROVIDER_');
    expect(service.log()).not.toContain('hidden');
    // The place is free again.
    expect((await send(service)).status).toBe(200);
  });
  test('the quota of the day, that of the time zone', async () => {
    const service = serviceOf({ ...SIMULATED, perDay: 3 }, { timeZone: 'Pacific/Auckland' });
    // 23:30 there.
    service.clock.now = Date.parse('2026-01-15T10:30:00Z');
    for (let i = 0; i < 3; i++) expect((await send(service)).status).toBe(200);
    expect(await send(service)).toEqual({ status: 429, text: '{"error":"assistant-quota"}' });
    expect((await send(service, turnOf(), 'jade')).status).toBe(200);
    expect(await rows()).toHaveLength(4);
    service.clock.now += 3_600_000;
    expect((await send(service)).status).toBe(200);
  });
  test('a row is erased after 90 days', async () => {
    const service = serviceOf(SIMULATED);
    await send(service, turnOf(), 'old');
    service.clock.now += 2 * DAY;
    await send(service, turnOf(), 'recent');
    service.clock.now += 89 * DAY;
    await send(service);
    expect((await rows()).map(({ author }) => author)).toEqual(['recent', 'amber']);
  });
  test('one call at once for each person, ten in all, and an unfinished one counts', async () => {
    model.answer = hanging;
    const service = serviceOf(MODEL);
    await service.app.ready();
    const first = await listening(service);
    expect(await send(service)).toEqual({ status: 503, text: '{"error":"busy"}' });
    expect(await rows()).toMatchObject([{ author: 'amber', status: 'open' }]);

    const others = Array.from({ length: 9 }, (_, i) => send(service, turnOf(), `person-${i}`));
    await expect.poll(async () => (await rows()).length).toBe(10);
    expect((await send(service, turnOf(), 'jade')).status).toBe(503);

    await expect.poll(() => asked.length).toBe(10);
    first.request.destroy();
    await expect.poll(() => asked.filter(({ signal }) => signal.aborted).length).toBe(1);
    await expect
      .poll(async () => (await rows()).filter(({ status }) => status === 'left'))
      .toMatchObject([{ author: 'amber' }]);
    model.answer = async () => whole();
    expect((await send(service, turnOf(), 'jade')).status).toBe(200);
    release.abort();
    for (const { text } of await Promise.all(others)) expect(text).toContain('unavailable');
    await service.app.close();
  }, 30_000);
  test('the last line comes once the row is written: the next call may follow at once', async () => {
    const gate = Promise.withResolvers<void>();
    model.answer = async () => {
      await gate.promise;
      return whole();
    };
    const service = serviceOf(MODEL);
    const { response } = await listening(service);
    let text = '';
    response.on('data', (part) => {
      text += part;
    });
    await expect.poll(() => asked.length).toBe(1);
    await database.transaction().execute(async (locked) => {
      await sql`lock table assistant_calls in share mode`.execute(locked);
      gate.resolve();
      await expect.poll(() => text).toContain('Voici');
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(text).not.toContain('"text"');
    });
    await once(response, 'end');
    expect(eventsOf(text).at(-1)).toEqual({ text: REPLY });
    expect(await rows()).toMatchObject([{ status: 'valid' }]);
    await service.app.close();
  });
  test('a refused answer goes back without the address or the token that it holds', async () => {
    const repair = {
      answer: '{"say": "Voir http://192.0.2.3/x?token=token-amber ici"}',
      problems: [{ code: 'schema', path: '/say' }],
    };
    expect((await send(serviceOf(MODEL), turnOf({ repair }))).status).toBe(200);
    expect(asked[0]?.body).toContain('Voir … ici');
    expect(asked[0]?.body).not.toMatch(/token-amber|192\.0\.2\.3/);
  });
  test('the largest context goes through, with a repair, in signs of several bytes', async () => {
    const page = sampleContext();
    const [first] = page.offer.indicators;
    const dimensions = Array.from({ length: 20 }, (_, j) => ({ key: `d${j}`, name: '€'.repeat(35) }));
    const long = { ...first, name: '€'.repeat(120), about: '€'.repeat(200), dimensions };
    const indicators = Array.from({ length: 40 }, (_, i) => ({ ...long, key: `i${i}@1` }));
    const body = turnOf({
      context: { ...page, offer: { ...page.offer, indicators } },
      repair: { answer: '€'.repeat(16_000), problems: [{ code: 'schema', path: '/result/actions/0/block' }] },
    });
    expect(JSON.stringify(body.context).length).toBeGreaterThan(60_000);
    expect((await send(serviceOf(MODEL), body)).status).toBe(200);
  });
  test('left while the database answers: the place is free at once', async () => {
    const service = serviceOf(MODEL);
    await service.app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = service.app.server.address() as AddressInfo;
    const post = (signal: AbortSignal | null = null) =>
      globalThis.fetch(`http://127.0.0.1:${port}${URL_OF_TURNS}`, {
        ...{ method: 'POST', body: JSON.stringify(turnOf()), signal },
        headers: { 'content-type': 'application/json', 'x-esri-authorization': 'Bearer token-amber' },
      });
    const waiting = async () => {
      const { rows } = await sql`select 1 from pg_locks where not granted`.execute(database);
      return rows.length;
    };
    const first = new AbortController();
    let second: Promise<Response> | undefined;
    await database.transaction().execute(async (locked) => {
      await sql`lock table assistant_calls in access exclusive mode`.execute(locked);
      const cut = post(first.signal).catch(() => {});
      await expect.poll(waiting).toBe(1);
      first.abort();
      await cut;
      await new Promise((resolve) => setTimeout(resolve, 100));
      second = post();
      await expect.poll(waiting).toBe(2);
    });
    const response = await second;
    expect(response?.status).toBe(200);
    expect(await response?.text()).toContain('Voici la page.');
    // The first one never went to the provider.
    expect(asked).toHaveLength(1);
    await expect
      .poll(async () => (await rows()).map(({ status }) => status).sort())
      .toEqual(['left', 'valid']);
    await service.app.close();
  });
  test('a row whose end was not written is closed by a later call', async () => {
    const service = serviceOf(MODEL);
    await send(service);
    await database.updateTable('assistant_calls').set({ status: 'open' }).execute();
    service.clock.now += 9 * 60_000;
    await send(service, turnOf(), 'jade');
    expect((await rows())[0]).toMatchObject({ status: 'open' });
    service.clock.now += 2 * 60_000;
    await send(service, turnOf(), 'jade');
    expect((await rows())[0]).toMatchObject({ author: 'amber', status: 'unavailable' });
  });
  test('a base that does not answer: no call, and the place is free again', async () => {
    const service = serviceOf(MODEL);
    await database.schema.alterTable('assistant_calls').renameTo('away').execute();
    expect((await send(service)).status).toBe(503);
    await database.schema.alterTable('away').renameTo('assistant_calls').execute();
    expect(asked).toEqual([]);
    expect((await send(service)).status).toBe(200);
  });
});

test('its own code for the quota', () => {
  expect(new ApiFailure('assistant-quota').status).toBe(429);
});
