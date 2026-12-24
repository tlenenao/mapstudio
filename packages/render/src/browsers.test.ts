import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBrowsers } from './browsers.ts';
import type { Chromium } from './chromium.ts';

const APP = 'http://127.0.0.1:21001/render';
const PDF = Buffer.from('%PDF-1.7');
const never = () => new Promise<never>(() => {});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// Like Playwright: whatever a page is doing fails when its browser is killed.
function launcher({ print = async (): Promise<Buffer> => PDF, status = 200, startup = 0 } = {}) {
  const launched: {
    killed: boolean;
    printed: boolean;
    url: string | undefined;
    route: Route | undefined;
    crash: () => void;
  }[] = [];
  type Route = (route: unknown) => void;
  const launch = vi.fn(async (): Promise<Chromium> => {
    if (startup > 0) await new Promise((resolve) => setTimeout(resolve, startup));
    const state: (typeof launched)[number] = {
      killed: false,
      printed: false,
      url: undefined,
      route: undefined,
      crash: () => {},
    };
    launched.push(state);
    const death = Promise.withResolvers<never>();
    death.promise.catch(() => {});
    const page = {
      setContent: async () => {},
      goto: async (url: string) => {
        state.url = url;
        return { ok: () => status === 200, status: () => status };
      },
      pdf: () => {
        state.printed = true;
        return Promise.race([print(), death.promise]);
      },
      work: (ms: number) =>
        Promise.race([new Promise((resolve) => setTimeout(resolve, ms, 'done')), death.promise]),
    };
    const context = {
      route: async (_pattern: string, route: Route) => {
        state.route = route;
      },
      newPage: async () => page,
    };
    const kill = async () => {
      state.killed = true;
      death.reject(new Error('Target closed'));
    };
    const on = (_event: 'disconnected', listener: () => void) => {
      state.crash = listener;
    };
    return { kill, browser: { newContext: async () => context, on } } as unknown as Chromium;
  });
  return { launch, launched, browsers: createBrowsers({ launch, appUrl: APP }) };
}
const work = (ms: number) => (page: unknown) => (page as { work(ms: number): Promise<string> }).work(ms);
const settle = <T>(promise: Promise<T>) => promise.catch((error: Error) => error);

test('an export has a browser of its own, open on the page, and killed afterwards', async () => {
  const { browsers, launched } = launcher();
  const exports = [browsers.exportPage(work(10), 100), browsers.exportPage(work(20), 100)];
  await vi.advanceTimersByTimeAsync(10);
  expect(launched).toMatchObject([
    { url: APP, killed: true },
    { url: APP, killed: false },
  ]);
  await vi.advanceTimersByTimeAsync(10);
  expect(launched[1]?.killed).toBe(true);
  expect(await Promise.all(exports)).toEqual(['done', 'done']);
});
// Playwright may leave the opening of a page without an answer when Chromium dies during it.
test('a browser that dies ends its export at once, whatever the page waits for', async () => {
  const { browsers, launched } = launcher();
  const ended = settle(browsers.exportPage(never, 60_000));
  await vi.advanceTimersByTimeAsync(10);
  launched[0]?.crash();
  await vi.advanceTimersByTimeAsync(0);
  expect(launched[0]?.killed).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await ended).toEqual(new Error('Chromium stopped'));
});
test('a failed export gives its error, and its browser is killed', async () => {
  const { browsers, launched } = launcher();
  const failing = browsers.exportPage(async () => {
    throw new Error('two pages');
  }, 100);
  await expect(failing).rejects.toThrow('two pages');
  expect(launched[0]?.killed).toBe(true);
});
test('a page that is not served fails at once', async () => {
  const use = vi.fn(async () => {});
  await expect(launcher({ status: 404 }).browsers.exportPage(use, 100)).rejects.toThrow('404');
  expect(use).not.toHaveBeenCalled();
});
test('the page only reaches its own origin', async () => {
  const { browsers, launched } = launcher();
  await browsers.exportPage(async () => {}, 100);
  const answer = (url: string) => {
    const route = { request: () => ({ url: () => url }), continue: () => 'continue', abort: () => 'abort' };
    return launched[0]?.route?.(route);
  };
  expect(answer('http://127.0.0.1:21001/assets/a.js')).toBe('continue');
  for (const url of [
    'http://127.0.0.1:21002/',
    'https://127.0.0.1:21001/',
    'http://127.0.0.1.example:21001/',
    'file:///etc/passwd',
  ])
    expect([url, answer(url)]).toEqual([url, 'abort']);
});
test('a browser that does not start leaves its place to the next export', async () => {
  const { browsers, launch } = launcher();
  for (let i = 0; i < 3; i++) {
    launch.mockRejectedValueOnce(new Error('no sandbox'));
    await expect(browsers.exportPage(work(1), 100)).rejects.toThrow('no sandbox');
  }
  const next = browsers.exportPage(work(1), 100);
  await vi.advanceTimersByTimeAsync(1);
  expect(await next).toBe('done');
});

test('a slow export survives the health checks, which print nothing meanwhile', async () => {
  const { browsers, launched } = launcher();
  const slow = browsers.exportPage(work(6000), 15_000);
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(1900);
    expect(await browsers.probe()).toBe(true);
  }
  await vi.advanceTimersByTimeAsync(300);
  expect(await slow).toBe('done');
  expect(launched).toMatchObject([{ printed: false }]);
});
test('an expired export is killed, its neighbour goes on', async () => {
  const { browsers, launched } = launcher();
  const expired = settle(browsers.exportPage(never, 1000));
  const neighbour = browsers.exportPage(work(5000), 15_000);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await expired).toMatchObject({ statusCode: 504 });
  expect(launched.map(({ killed }) => killed)).toEqual([true, false]);
  await vi.advanceTimersByTimeAsync(4000);
  expect(await neighbour).toBe('done');
  expect(launched).toHaveLength(2);
});

test('the health check prints in a browser of its own, then kills it', async () => {
  const { browsers, launched } = launcher();
  expect(await browsers.probe()).toBe(true);
  expect(launched).toMatchObject([{ printed: true, killed: true, url: undefined }]);
});
test('the health check fails when Chromium prints something else, crashes or hangs', async () => {
  expect(await launcher({ print: async () => Buffer.from('<html>') }).browsers.probe()).toBe(false);
  const crash = async () => {
    throw new Error('crash');
  };
  await expect(launcher({ print: crash }).browsers.probe()).rejects.toThrow('crash');
  const { browsers, launched } = launcher({ print: never });
  const hung = settle(browsers.probe());
  await vi.advanceTimersByTimeAsync(5000);
  expect(await hung).toBeInstanceOf(Error);
  expect(launched[0]?.killed).toBe(true);
});
test('two exports in a row that expire make the health check fail', async () => {
  const { browsers } = launcher();
  const run = async (use: Parameters<typeof browsers.exportPage>[0]) => {
    const done = settle(browsers.exportPage(use, 1000));
    await vi.advanceTimersByTimeAsync(1000);
    await done;
  };
  await run(never);
  expect(await browsers.probe()).toBe(true);
  await run(work(1));
  await run(never);
  expect(await browsers.probe()).toBe(true);
  await run(never);
  // Another one in flight does not hide them.
  const next = browsers.exportPage(work(10), 1000);
  expect(await browsers.probe()).toBe(false);
  await vi.advanceTimersByTimeAsync(10);
  await next;
  expect(await browsers.probe()).toBe(true);
});
test('after two expired exports, a print that works makes the service healthy again without any export', async () => {
  const { browsers } = launcher();
  for (let i = 0; i < 2; i++) {
    const expired = settle(browsers.exportPage(never, 1000));
    await vi.advanceTimersByTimeAsync(1000);
    await expired;
  }
  expect(await browsers.probe()).toBe(false);
  expect(await browsers.probe()).toBe(true);
});

test('two exports at once, ten that wait in order, and the next one is refused', async () => {
  const { browsers, launched } = launcher();
  const order: number[] = [];
  const accepted = Array.from({ length: 12 }, (_, i) =>
    browsers.exportPage(work(100), 1000).then(() => order.push(i)),
  );
  await expect(browsers.exportPage(work(100), 1000)).rejects.toMatchObject({ statusCode: 503 });
  await vi.advanceTimersByTimeAsync(99);
  expect(launched).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(launched).toHaveLength(4);
  // The time spent waiting does not count.
  await vi.advanceTimersByTimeAsync(500);
  await Promise.all(accepted);
  expect(order).toEqual(Array.from({ length: 12 }, (_, i) => i));
});
test('closing kills every browser and refuses the exports that wait', async () => {
  const { browsers, launched } = launcher();
  const running = [1, 2].map(() => settle(browsers.exportPage(never, 60_000)));
  const waiting = settle(browsers.exportPage(work(1), 1000));
  await vi.advanceTimersByTimeAsync(0);
  await browsers.close();
  for (const error of await Promise.all([...running, waiting]))
    expect(error).toMatchObject({ statusCode: 503 });
  expect(launched).toMatchObject([{ killed: true }, { killed: true }]);
  await expect(browsers.exportPage(work(1), 1000)).rejects.toMatchObject({ statusCode: 503 });
  await expect(browsers.probe()).rejects.toMatchObject({ statusCode: 503 });
  expect(launched).toHaveLength(2);
});
test.each(['close', 'expire'])('a browser that is still starting is killed too: %s', async (end) => {
  const { browsers, launched } = launcher({ startup: 500 });
  const starting = settle(browsers.exportPage(never, 100));
  await vi.advanceTimersByTimeAsync(50);
  const closed = end === 'close' ? browsers.close() : undefined;
  await vi.advanceTimersByTimeAsync(500);
  expect(await starting).toMatchObject({ statusCode: end === 'close' ? 503 : 504 });
  await closed;
  expect(launched).toMatchObject([{ killed: true }]);
});
