import { afterEach, expect, test, vi } from 'vitest';
import { buildRender } from './app.ts';

afterEach(() => {
  vi.useRealTimers();
});

test('is healthy when the probe succeeds', async () => {
  const r = await buildRender({ probe: async () => true }).inject('/health');
  expect(r.statusCode).toBe(200);
});
test.each([
  ['answers false', async () => false],
  [
    'fails',
    async () => {
      throw new Error('crash');
    },
  ],
])('is unhealthy when the probe %s', async (_label, probe) => {
  const r = await buildRender({ probe }).inject('/health');
  expect(r.statusCode).toBe(503);
  expect(r.body).not.toContain('crash');
});
test('concurrent checks share one probe', async () => {
  let probes = 0;
  const app = buildRender({
    probe: async () => {
      probes += 1;
      await new Promise((resolve) => setImmediate(resolve));
      return true;
    },
  });
  await app.ready();
  const responses = await Promise.all([app.inject('/health'), app.inject('/health')]);
  expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
  expect(probes).toBe(1);
  await app.inject('/health');
  expect(probes).toBe(2);
});
test('answers even when the probe hangs', async () => {
  const app = buildRender({ probe: () => new Promise(() => {}) });
  await app.ready();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const response = app.inject('/health');
  await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
  await vi.advanceTimersByTimeAsync(2000);
  expect((await response).statusCode).toBe(503);
});
