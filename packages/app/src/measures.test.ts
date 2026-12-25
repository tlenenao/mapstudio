import type { Auth } from '@mapstudio/auth';
import { measuresRequestSchema } from '@mapstudio/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type Observe = (entries: { interactionId: number; duration: number }[]) => void;
type Sent = { path: string; init: RequestInit; body: unknown };

let page: EventTarget & { visibilityState: string };
let frame: EventTarget;
let observed: Observe;
let sent: Sent[];
let answer: () => Promise<Response>;
let module: typeof import('./measures.ts');
let stop: () => void;

const token = { token: 'held', username: 'demo', expiresAt: 1 };
const auth = {
  heldToken: vi.fn((): typeof token | null => token),
  // Either could end the session, before the eyes of the person.
  freshToken: vi.fn(),
  refresh: vi.fn(),
};

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  auth.heldToken.mockReturnValue(token);
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  frame = new EventTarget();
  sent = [];
  answer = async () => new Response(null, { status: 204 });
  vi.stubGlobal('document', page);
  vi.stubGlobal('addEventListener', frame.addEventListener.bind(frame));
  vi.stubGlobal('removeEventListener', frame.removeEventListener.bind(frame));
  vi.stubGlobal('location', { origin: 'https://app.example', pathname: '/e/1' });
  vi.stubGlobal('performance', { now: () => 1234 });
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      constructor(callback: (list: { getEntries: () => unknown[] }) => void) {
        observed = (entries) => callback({ getEntries: () => entries });
      }
      observe() {}
      takeRecords = () => [];
      disconnect() {
        observed = () => {};
      }
    },
  );
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    sent.push({ path, init, body: JSON.parse(init.body as string) });
    return answer();
  });
  module = await import('./measures.ts');
  stop = module.measureSession(auth as unknown as Auth);
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

const settle = () => new Promise((resolve) => setTimeout(resolve));
async function turn(visibilityState: 'hidden' | 'visible') {
  page.visibilityState = visibilityState;
  page.dispatchEvent(new Event('visibilitychange'));
  await settle();
}
const fail = (filename: string, message = 'Bilan') =>
  frame.dispatchEvent(Object.assign(new Event('error'), { message, filename, lineno: 3, colno: 14 }));

test('the page goes to the background: one request holds everything, and is only sent once', async () => {
  module.note('query', 12.5);
  module.note('variants', 900);
  expect(sent).toEqual([]);
  await turn('hidden');
  expect(sent).toMatchObject([{ path: '/api/measures', init: { method: 'POST', keepalive: true } }]);
  const [{ init, body } = {} as Sent] = sent;
  expect(body).toEqual({
    measures: [
      { name: 'query', ms: 12.5 },
      { name: 'variants', ms: 900 },
    ],
    errors: [],
  });
  expect(new Headers(init.headers).get('X-Esri-Authorization')).toBe('Bearer held');
  // It would tell which requests come from the same tab.
  expect(new Headers(init.headers).get('X-Tab')).toBe('');
  await turn('visible');
  await turn('hidden');
  expect(sent).toHaveLength(1);
});
test('nothing measured, nothing sent', async () => {
  await turn('hidden');
  expect(sent).toEqual([]);
});
test('80 measures: the last 50, and what the service takes', async () => {
  for (let i = 0; i < 80; i++) module.note('query', i);
  module.note('query', Number.NaN);
  module.note('query', -1);
  module.note('query', 9e9);
  await turn('hidden');
  const { measures } = measuresRequestSchema.parse(sent[0]?.body);
  expect(measures.map(({ ms }) => ms)).toEqual([...Array.from({ length: 49 }, (_, i) => i + 31), 600_000]);
});
test('the worst interaction of the visit, once', async () => {
  observed([
    { interactionId: 1, duration: 40 },
    { interactionId: 2, duration: 240 },
    { interactionId: 2, duration: 16 },
    // The pointer passes: no interaction.
    { interactionId: 0, duration: 900 },
  ]);
  observed([{ interactionId: 3, duration: 80 }]);
  await turn('hidden');
  await turn('visible');
  await turn('hidden');
  expect(sent.map(({ body }) => body)).toEqual([
    { measures: [{ name: 'interaction', ms: 240 }], errors: [] },
  ]);
});
test('an error: where in our code, on which kind of screen, and no word of it', async () => {
  fail('https://app.example/assets/Editor-a1_b.js?x=Bilan');
  await turn('hidden');
  expect(sent[0]?.body).toEqual({
    measures: [],
    errors: [{ screen: 'editor', file: 'Editor-a1_b.js', line: 3, column: 14 }],
  });
  expect(measuresRequestSchema.safeParse(sent[0]?.body).success).toBe(true);
});
test.each([
  'chrome-extension://abc/assets/x.js',
  'https://other.example/assets/x.js',
  'https://app.example/e/1',
  '',
])('an error of %j is not ours', async (filename) => {
  fail(filename);
  await turn('hidden');
  expect(sent).toEqual([]);
});
test('an error that comes back at each image: the first 10', async () => {
  for (let i = 0; i < 1000; i++) fail('https://app.example/assets/x.js');
  await turn('hidden');
  expect(measuresRequestSchema.parse(sent[0]?.body).errors).toHaveLength(10);
});
test.each([
  ['/', 'library'],
  ['/e/1', 'editor'],
  ['/E/1', 'editor'],
  ['/admin', 'admin'],
  ['/elsewhere', 'other'],
])('%s is %s', async (pathname, screen) => {
  vi.stubGlobal('location', { origin: 'https://app.example', pathname });
  fail('https://app.example/assets/x.js');
  await turn('hidden');
  expect(sent[0]?.body).toMatchObject({ errors: [{ screen }] });
});
test('the opening is that of a page asked for by its address, once', async () => {
  module.noteOpen();
  module.noteOpen();
  await turn('hidden');
  expect(sent[0]?.body).toEqual({ measures: [{ name: 'open', ms: 1234 }], errors: [] });
});
test('a page opened from the library, perhaps an hour later, has no opening', async () => {
  vi.stubGlobal('location', { origin: 'https://app.example', pathname: '/e/2' });
  module.noteOpen();
  await turn('hidden');
  expect(sent).toEqual([]);
});
test.each([
  ['silent', () => Promise.reject(new TypeError('down'))],
  ['down', async () => Response.json({ error: 'unavailable' }, { status: 503 })],
  ['refusing the token', async () => Response.json({ error: 'unauthenticated' }, { status: 401 })],
])('a service %s: said nowhere, never tried again', async (_, down) => {
  answer = down;
  const said = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')];
  module.note('query', 1);
  await turn('hidden');
  await turn('visible');
  await turn('hidden');
  expect(sent).toHaveLength(1);
  expect(auth.refresh).not.toHaveBeenCalled();
  for (const spy of said) expect(spy).not.toHaveBeenCalled();
});
test('a session that is over: nothing leaves, and nothing asks for another one', async () => {
  auth.heldToken.mockReturnValue(null);
  module.note('query', 1);
  await turn('hidden');
  expect(sent).toEqual([]);
  expect(auth.freshToken).not.toHaveBeenCalled();
  expect(auth.refresh).not.toHaveBeenCalled();
});
test('each request carries the token of the moment, and none once the session is over', async () => {
  for (const held of [token, { ...token, token: 'renewed' }, null]) {
    auth.heldToken.mockReturnValue(held);
    module.note('query', 1);
    await turn('hidden');
    await turn('visible');
  }
  expect(sent.map(({ init }) => new Headers(init.headers).get('X-Esri-Authorization'))).toEqual([
    'Bearer held',
    'Bearer renewed',
  ]);
});
test('a page drawn after its tab was hidden has no opening: nobody waited', async () => {
  await turn('hidden');
  await turn('visible');
  module.noteOpen();
  await turn('hidden');
  expect(sent).toEqual([]);
});
test('signed out: it listens no more', async () => {
  stop();
  module.note('query', 1);
  fail('https://app.example/assets/x.js');
  await turn('hidden');
  expect(sent).toEqual([]);
});
