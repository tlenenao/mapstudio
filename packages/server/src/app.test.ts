import { afterEach, expect, test, vi } from 'vitest';
import { buildServer } from './app.ts';

const up = async () => {};
const down = async () => {
  throw new Error('postgres://user:pw@host refused');
};

afterEach(() => {
  vi.useRealTimers();
});

test('reports every dependency as up', async () => {
  const r = await buildServer({ ping: up, render: up }).inject('/health');
  expect([r.statusCode, r.json()]).toEqual([200, { status: 'ok', database: 'ok', render: 'ok' }]);
});
test.each([
  ['database', { ping: down, render: up }],
  ['render', { ping: up, render: down }],
])('reports %s as down without leaking the cause', async (name, deps) => {
  const r = await buildServer(deps).inject('/health');
  expect(r.statusCode).toBe(503);
  expect(r.json()).toEqual({ status: 'down', database: 'ok', render: 'ok', [name]: 'down' });
  expect(r.body).not.toContain('postgres://');
});

test('answers even when a dependency hangs', async () => {
  const server = buildServer({ ping: () => new Promise(() => {}), render: up });
  await server.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const response = server.inject('/health');
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(2000);
  expect((await response).json()).toEqual({ status: 'down', database: 'down', render: 'ok' });
});

test.each([
  ['its code', Object.assign(new Error('pw'), { code: 'ECONNREFUSED' }), 'ECONNREFUSED'],
  ['the code of its cause', new TypeError('pw', { cause: { code: 'HTTP_503' } }), 'HTTP_503'],
  ['its name', Object.assign(new TypeError('pw'), { input: 'postgres://user:pw@host' }), 'TypeError'],
])('logs a failure by %s, never its message', async (_label, error, reason) => {
  const lines: string[] = [];
  const stream = { write: (line: string) => lines.push(line) };
  const server = buildServer({ ping: () => Promise.reject(error), render: up }, { stream });
  await server.inject('/health');
  const log = lines.join('');
  expect(log).toContain(`"dependency":"database","reason":"${reason}"`);
  expect(log).not.toContain('pw');
});
