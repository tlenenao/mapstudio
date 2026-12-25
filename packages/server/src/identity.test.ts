import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createIdentity } from './identity.ts';
import { INVALID_TOKEN, json } from './testing/service.ts';

const MINUTE = 60_000;
const portalUrl = 'https://portal.example/portal';
const [adminGroupId, dataGroupId] = ['a'.repeat(32), 'd'.repeat(32)];
let now = 0;
let fetchPortal = vi.fn<typeof fetch>();
const identify = (url = portalUrl, fetch: typeof globalThis.fetch = fetchPortal) =>
  createIdentity({ portalUrl: url, fetch, now: () => new Date(now), adminGroupId, dataGroupId });

beforeEach(() => {
  now = 1_000_000;
  fetchPortal = vi.fn<typeof fetch>(async () => json({ username: 'amber', fullName: 'A' }));
});
afterEach(() => {
  vi.useRealTimers();
});

test('asks the Portal who holds the token, which goes in a header only', async () => {
  expect(await identify()('secret-token')).toEqual({ username: 'amber', rights: [], groups: [] });
  const [url, init] = fetchPortal.mock.calls[0] ?? [];
  expect(url).toBe('https://portal.example/portal/sharing/rest/community/self?f=json');
  expect(init).toMatchObject({
    headers: { 'X-Esri-Authorization': 'Bearer secret-token' },
    redirect: 'error',
  });
});
test('asks once in 5 minutes, then again', async () => {
  const whoIs = identify();
  await whoIs('a');
  now += 5 * MINUTE - 1;
  await whoIs('a');
  expect(fetchPortal).toHaveBeenCalledTimes(1);
  now += 1;
  await whoIs('a');
  expect(fetchPortal).toHaveBeenCalledTimes(2);
});
test('the 5 minutes start with the question, not with a slow answer', async () => {
  const whoIs = identify();
  fetchPortal.mockImplementationOnce(async () => {
    now += 4000;
    return json({ username: 'amber' });
  });
  await whoIs('a');
  now += 5 * MINUTE - 4000;
  await whoIs('a');
  expect(fetchPortal).toHaveBeenCalledTimes(2);
});
test('a clock set back does not extend an answer', async () => {
  const whoIs = identify();
  await whoIs('a');
  now -= 60 * MINUTE;
  await whoIs('a');
  expect(fetchPortal).toHaveBeenCalledTimes(2);
});
test('a revoked token is refused at the first question after the 5 minutes', async () => {
  const whoIs = identify();
  await whoIs('a');
  fetchPortal.mockImplementation(async () => json(INVALID_TOKEN));
  now += 5 * MINUTE - 1;
  expect(await whoIs('a')).toEqual({ username: 'amber', rights: [], groups: [] });
  now += 1;
  expect(await whoIs('a')).toBe(null);
  expect(await whoIs('a')).toBe(null);
});
test('never mixes two tokens', async () => {
  const whoIs = identify();
  fetchPortal.mockImplementation(async (_, init) =>
    json({ username: new Headers(init?.headers).get('X-Esri-Authorization')?.slice(-1) }),
  );
  expect(await Promise.all(['a', 'b', 'a', 'b'].map(whoIs))).toEqual(
    ['a', 'b', 'a', 'b'].map((username) => ({ username, rights: [], groups: [] })),
  );
  // The same token asked twice at once is one question.
  expect(fetchPortal).toHaveBeenCalledTimes(2);
});
test('does not keep a refusal', async () => {
  const whoIs = identify();
  fetchPortal.mockImplementationOnce(async () => json(INVALID_TOKEN));
  expect(await whoIs('a')).toBe(null);
  expect(await whoIs('a')).toEqual({ username: 'amber', rights: [], groups: [] });
});
test('keeps 1,000 answers, and forgets the oldest', async () => {
  const whoIs = identify();
  for (let i = 0; i <= 1000; i++) await whoIs(`token-${i}`);
  await whoIs('token-1');
  expect(fetchPortal).toHaveBeenCalledTimes(1001);
  await whoIs('token-0');
  expect(fetchPortal).toHaveBeenCalledTimes(1002);
});
test('many unknown tokens at once neither flood the Portal nor push out those already known', async () => {
  const whoIs = identify();
  await whoIs('known');
  const answers: ((response: Response) => void)[] = [];
  fetchPortal.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const flood = Array.from({ length: 5000 }, (_, i) => whoIs(`bad-${i}`).catch((error) => error.code));
  await vi.waitFor(() => expect(answers.length).toBeGreaterThan(0));
  expect(answers.length).toBeLessThanOrEqual(50);
  expect(await whoIs('known')).toEqual({ username: 'amber', rights: [], groups: [] });
  for (const answer of answers) answer(json(INVALID_TOKEN));
  const results = await Promise.all(flood);
  expect(new Set(results)).toEqual(new Set([null, 'unavailable']));
  // The places are free again.
  fetchPortal.mockImplementation(async () => json({ username: 'jade' }));
  expect(await whoIs('late')).toEqual({ username: 'jade', rights: [], groups: [] });
});

const group = (id: unknown) => ({ id, title: 'Atelier', userMembership: { memberType: 'member' } });
const other = 'b'.repeat(32);
test.each<[string, unknown, string[]]>([
  ['the group of the settings', [group(other), group(adminGroupId)], ['indicators', 'settings']],
  ['the group of the data', [group(dataGroupId)], ['indicators']],
  ['both groups', [group(dataGroupId), group(adminGroupId)], ['indicators', 'settings']],
  ['another group', [group(other)], []],
  ['no group', [], []],
  ['an answer without groups', undefined, []],
  ['null', null, []],
  ['a text', adminGroupId, []],
  ['an object', { id: adminGroupId, 0: group(adminGroupId), length: 1 }, []],
  ['identifiers alone', [adminGroupId], []],
  ['a list of lists', [[group(adminGroupId)]], []],
  ['identifiers of another type', [group([adminGroupId]), group(null), group(undefined), group(1)], []],
  ['the title of a group', [{ id: other, title: adminGroupId }], []],
  ['a longer identifier', [group(`${adminGroupId}a`)], []],
  ['one good group among anything else', [null, 1, 'x', [], group(dataGroupId)], ['indicators']],
])('rights from %s', async (_, groups, rights) => {
  fetchPortal.mockImplementation(async () => json({ username: 'amber', groups }));
  const user = await identify()('a');
  expect(user).toEqual({ username: 'amber', rights, groups: expect.any(Array) });
  // Nothing else of the groups is kept.
  expect(user?.groups.every((id) => /^[0-9a-f]{32}$/.test(id))).toBe(true);
});
test('of the groups, 512 identifiers at most, well formed and once each', async () => {
  const groupsOf = async (groups: unknown) => {
    fetchPortal.mockImplementation(async () => json({ username: 'amber', groups }));
    return (await identify()('a'))?.groups;
  };
  const id = (n: number) => n.toString(16).padStart(32, '0');
  expect(await groupsOf([group(id(1)), group(id(2)), group(id(1))])).toEqual([id(1), id(2)]);
  const wrong = ['', 'b'.repeat(31), 'B'.repeat(32), `${id(1)}\n`, [id(1)], 1, null].map(group);
  expect(await groupsOf([...wrong, null, 'x', [], id(1), group(other)])).toEqual([other]);
  expect(await groupsOf({ 0: group(other), length: 1 })).toEqual([]);
  const many = Array.from({ length: 10_000 }, (_, n) => group(id(n)));
  expect(await groupsOf(many)).toEqual(Array.from({ length: 512 }, (_, n) => id(n)));
  // The rights do not depend on the place of their group.
  fetchPortal.mockImplementation(async () =>
    json({ username: 'amber', groups: [...many, group(dataGroupId)] }),
  );
  expect((await identify()('a'))?.rights).toEqual(['indicators']);
});
test('a group that is not set gives no right, whatever the Portal says', async () => {
  const groups = [null, '', 'null', 'undefined', undefined].map(group);
  fetchPortal.mockImplementation(async () => json({ username: 'amber', groups: [...groups, null, {}] }));
  const whoIs = createIdentity({
    ...{ portalUrl, fetch: fetchPortal, now: () => new Date(now) },
    ...{ adminGroupId: null, dataGroupId: null },
  });
  expect(await whoIs('a')).toEqual({ username: 'amber', rights: [], groups: [] });
});
test('a right is lost 5 minutes after the group, at most', async () => {
  const whoIs = identify();
  fetchPortal.mockImplementationOnce(async () => json({ username: 'amber', groups: [group(adminGroupId)] }));
  await whoIs('a');
  now += 5 * MINUTE - 1;
  expect((await whoIs('a'))?.rights).toEqual(['indicators', 'settings']);
  now += 1;
  expect((await whoIs('a'))?.rights).toEqual([]);
});

const portalError = (code: number) => json({ error: { code, message: 'secret-token' } });
test.each([
  ['an invalid token, with status 200', () => json(INVALID_TOKEN)],
  ['a missing token, with status 200', () => portalError(499)],
  ['a forbidden account', () => portalError(403)],
  ['an invalid token, with status 401', () => json(INVALID_TOKEN, 401)],
])('refuses %s', async (_, answer) => {
  fetchPortal.mockImplementation(async () => answer());
  expect(await identify()('a')).toBe(null);
});
test.each([
  ['an error 500 with status 200', async () => portalError(500)],
  ['too many requests with status 200', async () => portalError(429)],
  ['an error without a code', async () => json({ error: {} })],
  ['status 503', async () => json(INVALID_TOKEN, 503)],
  ['status 429', async () => json({}, 429)],
  ['a page of a proxy', async () => new Response('<html>secret-token</html>')],
  ['a page of a proxy with status 401', async () => new Response('<html></html>', { status: 401 })],
  ['no username', async () => json({ fullName: 'A' })],
  ['an empty username', async () => json({ username: '' })],
  ['a username that is not a text', async () => json({ username: { a: 1 } })],
  ['a username that the database refuses', async () => json({ username: 'a\u0000' })],
  ['null', async () => json(null)],
  ['a failure of the network', async () => Promise.reject(new TypeError('secret-token'))],
])('is unavailable, not refused, after %s', async (_, answer) => {
  fetchPortal.mockImplementation(answer);
  const error = await identify()('secret-token').catch((e) => e);
  expect(error).toMatchObject({ code: 'unavailable' });
  expect(error.message).not.toContain('secret-token');
});
// Exact text, as the Portal gives it. An identity store may tell two accounts apart by the case alone.
test.each(['Amber', 'h\u00e9l', 'he\u0301l', 'someone@example.com', ' a'])(
  'keeps the username %j as it is',
  async (username) => {
    fetchPortal.mockImplementation(async () => json({ username }));
    expect(await identify()('a')).toEqual({ username, rights: [], groups: [] });
  },
);

test('gives up on a silent Portal after 5 seconds', async () => {
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    expect(ms).toBe(5000);
    return AbortSignal.abort(new DOMException('late', 'TimeoutError'));
  });
  await serve(
    () => {},
    async (url) => {
      await expect(identify(url, fetch)('a')).rejects.toMatchObject({ code: 'unavailable' });
    },
  );
  vi.restoreAllMocks();
});
async function serve(answer: RequestListener, use: (url: string) => Promise<void>) {
  const server = createServer(answer).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
test('does not follow a redirection, which would carry the token elsewhere', async () => {
  const received: unknown[] = [];
  await serve(
    (request, response) => {
      received.push(request.headers['x-esri-authorization']);
      response.end('{"username":"mallory"}');
    },
    async (elsewhere) => {
      await serve(
        (_, response) => response.writeHead(302, { location: elsewhere }).end(),
        async (url) => {
          await expect(identify(url, fetch)('secret-token')).rejects.toMatchObject({ code: 'unavailable' });
        },
      );
    },
  );
  expect(received).toEqual([]);
});
