import { afterEach, expect, test, vi } from 'vitest';
import { buildRender } from './app.ts';

afterEach(() => {
  vi.useRealTimers();
});

test('is healthy when Chromium prints a PDF', async () => {
  const r = await buildRender({ print: async () => Buffer.from('%PDF-1.7') }).inject('/health');
  expect(r.statusCode).toBe(200);
});
test.each([
  ['prints something else', async () => Buffer.from('<html>')],
  [
    'fails',
    async () => {
      throw new Error('crash');
    },
  ],
])('is unhealthy when Chromium %s', async (_label, print) => {
  const r = await buildRender({ print }).inject('/health');
  expect(r.statusCode).toBe(503);
  expect(r.body).not.toContain('crash');
});
test('concurrent checks share one print', async () => {
  let prints = 0;
  const app = buildRender({
    print: async () => {
      prints += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return Buffer.from('%PDF-1.7');
    },
  });
  await app.ready();
  const responses = await Promise.all([app.inject('/health'), app.inject('/health')]);
  expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
  expect(prints).toBe(1);
  await app.inject('/health');
  expect(prints).toBe(2);
});
test('answers even when Chromium hangs', async () => {
  const app = buildRender({ print: () => new Promise(() => {}) });
  await app.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const response = app.inject('/health');
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(2000);
  expect((await response).statusCode).toBe(503);
});
