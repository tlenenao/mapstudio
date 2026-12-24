import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createBrowsers, type Making } from './browsers.ts';
import type { Chromium } from './chromium.ts';
import { failure } from './failure.ts';

const APP = 'http://127.0.0.1:21001/render';
const PDF = Buffer.from('%PDF-1.7');
const never = () => new Promise<never>(() => {});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

type Use<T> = (page: Parameters<Parameters<Making['open']>[0]>[0]) => Promise<T>;
// Like Playwright: whatever a page is doing fails when its browser is killed.
function launcher({
  print = async (): Promise<Buffer> => PDF,
  status = 200,
  startup = 0,
  dying = 0,
  connected = true,
} = {}) {
  const launched: {
    killed: boolean;
    printed: boolean;
    url: string | undefined;
    route: Route | undefined;
    options: unknown;
    waitLimit: number | undefined;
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
      options: undefined,
      waitLimit: undefined,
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
      setDefaultTimeout: (ms: number) => {
        state.waitLimit = ms;
      },
      route: async (_pattern: string, route: Route) => {
        state.route = route;
      },
      newPage: async () => page,
    };
    const kill = async () => {
      if (dying > 0) await new Promise((resolve) => setTimeout(resolve, dying));
      state.killed = true;
      death.reject(new Error('Target closed'));
    };
    const on = (_event: 'disconnected', listener: () => void) => {
      state.crash = listener;
    };
    const newContext = async (options: unknown) => {
      state.options = options;
      return context;
    };
    return { kill, browser: { newContext, on, isConnected: () => connected } } as unknown as Chromium;
  });
  const browsers = createBrowsers({ launch, appUrl: APP });
  const exportPage = <T>(use: Use<T>, timeoutMs: number, signal?: AbortSignal) =>
    browsers.make(({ open }) => open(use), { timeoutMs, signal });
  return { launch, launched, browsers, exportPage };
}
const work = (ms: number) => (page: unknown) => (page as { work(ms: number): Promise<string> }).work(ms);
const settle = <T>(promise: Promise<T>) => promise.catch((error: Error) => error);

test('an export has a browser of its own, open on the page, and killed afterwards', async () => {
  const { launched, exportPage } = launcher();
  const exports = [exportPage(work(10), 100), exportPage(work(20), 100)];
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
  const { launched, exportPage } = launcher();
  const ended = settle(exportPage(never, 60_000));
  await vi.advanceTimersByTimeAsync(10);
  launched[0]?.crash();
  await vi.advanceTimersByTimeAsync(0);
  expect(launched[0]?.killed).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await ended).toEqual(new Error('Chromium stopped'));
});
test('a failed export gives its error, and its browser is killed', async () => {
  const { launched, exportPage } = launcher();
  const failing = exportPage(async () => {
    throw new Error('two pages');
  }, 100);
  await expect(failing).rejects.toThrow('two pages');
  expect(launched[0]?.killed).toBe(true);
});
test('a page that is not served fails at once', async () => {
  const use = vi.fn(async () => {});
  await expect(launcher({ status: 404 }).exportPage(use, 100)).rejects.toThrow('404');
  expect(use).not.toHaveBeenCalled();
});
test('the page only reaches its own origin', async () => {
  const { launched, exportPage } = launcher();
  await exportPage(async () => {}, 100);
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
  const { launch, exportPage } = launcher();
  for (let i = 0; i < 3; i++) {
    launch.mockRejectedValueOnce(new Error('no sandbox'));
    await expect(exportPage(work(1), 100)).rejects.toThrow('no sandbox');
  }
  const next = exportPage(work(1), 100);
  await vi.advanceTimersByTimeAsync(1);
  expect(await next).toBe('done');
});

test('a slow export survives the health checks, which print nothing meanwhile', async () => {
  const { browsers, launched, exportPage } = launcher();
  const slow = exportPage(work(6000), 15_000);
  for (let i = 0; i < 3; i++) {
    await vi.advanceTimersByTimeAsync(1900);
    expect(await browsers.probe()).toBe(true);
  }
  await vi.advanceTimersByTimeAsync(300);
  expect(await slow).toBe('done');
  expect(launched).toMatchObject([{ printed: false }]);
});
test('an expired export is killed, its neighbour goes on', async () => {
  const { launched, exportPage } = launcher();
  const expired = settle(exportPage(never, 1000));
  const neighbour = exportPage(work(5000), 15_000);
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
  const { browsers, exportPage } = launcher();
  const run = async (use: Use<unknown>) => {
    const done = settle(exportPage(use, 1000));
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
  const next = exportPage(work(10), 1000);
  expect(await browsers.probe()).toBe(false);
  await vi.advanceTimersByTimeAsync(10);
  await next;
  expect(await browsers.probe()).toBe(true);
});
test('an export that expires once its page is printed says nothing against Chromium', async () => {
  const { browsers } = launcher();
  const expire = async (file: (making: Making) => Promise<unknown>) => {
    const expired = settle(browsers.make(file, { timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await expired).toMatchObject({ statusCode: 504 });
  };
  const heavy = async ({ open, signal }: Making) => {
    await open(work(1));
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  for (let i = 0; i < 3; i++) await expire(heavy);
  expect(await browsers.probe()).toBe(true);
  // It printed: the count starts again.
  await expire(({ open }) => open(never));
  await expire(heavy);
  await expire(({ open }) => open(never));
  expect(await browsers.probe()).toBe(true);
  // Whatever the export says of it.
  const other = ({ open }: Making) => open(never).catch(() => Promise.reject(failure(504, 'other')));
  await expire(other);
  expect(await browsers.probe()).toBe(false);
});
test('two expired exports are reported for two minutes, whatever Chromium prints meanwhile, then forgotten', async () => {
  const { browsers, launched, exportPage } = launcher();
  for (let i = 0; i < 2; i++) {
    const expired = settle(exportPage(never, 1000));
    await vi.advanceTimersByTimeAsync(1000);
    await expired;
  }
  for (let i = 0; i < 4; i++) {
    expect(await browsers.probe()).toBe(false);
    await vi.advanceTimersByTimeAsync(29_999);
  }
  expect(launched).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(4);
  // No export may come to prove that Chromium works.
  expect(await browsers.probe()).toBe(true);
  expect(launched).toMatchObject([{}, {}, { printed: true }]);
});
test('an export that is over is no proof of life for the next one', async () => {
  const { browsers, exportPage } = launcher({ dying: 500 });
  const first = exportPage(work(1), 5000);
  await vi.advanceTimersByTimeAsync(501);
  await first;
  const expired = settle(exportPage(never, 1000));
  await vi.advanceTimersByTimeAsync(1000);
  expect(await browsers.probe()).toBe(false);
  await vi.advanceTimersByTimeAsync(500);
  await expired;
});
test('an export past its time is no proof of life, even when its browser takes long to die', async () => {
  const { browsers, exportPage } = launcher({ dying: 500 });
  const expired = settle(exportPage(never, 1000));
  await vi.advanceTimersByTimeAsync(999);
  expect(await browsers.probe()).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(await browsers.probe()).toBe(false);
  await vi.advanceTimersByTimeAsync(500);
  await expired;
});

// Stands for Ghostscript: obeys the signal, and takes some time to end.
const ghostscript = (state: { running: number; most: number }) => async (signal: AbortSignal) => {
  state.most = Math.max(state.most, ++state.running);
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 1000);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      setTimeout(resolve, 20);
    });
  });
  state.running -= 1;
  signal.throwIfAborted();
  return 'done';
};
test('the limit of two covers what follows the browser, and closing ends it', async () => {
  const { browsers, launched } = launcher();
  const state = { running: 0, most: 0 };
  const convert = ghostscript(state);
  const make = () =>
    browsers.make(
      async ({ open, signal }) => {
        await open(work(10));
        return convert(signal);
      },
      { timeoutMs: 15_000 },
    );
  const all = Array.from({ length: 12 }, () => settle(make()));
  await vi.advanceTimersByTimeAsync(1500);
  // The first two are done, the next two run.
  expect([launched.length, state]).toEqual([4, { running: 2, most: 2 }]);
  const ended = vi.fn();
  void browsers.close().then(ended);
  await vi.advanceTimersByTimeAsync(19);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(ended).toHaveBeenCalled();
  expect(state).toEqual({ running: 0, most: 2 });
  const results = await Promise.all(all);
  expect(results.slice(0, 2)).toEqual(['done', 'done']);
  for (const error of results.slice(2)) expect(error).toMatchObject({ statusCode: 503 });
  expect(launched).toHaveLength(4);
});
test('one timeout covers the browser and what follows it', async () => {
  const { browsers } = launcher();
  const state = { running: 0, most: 0 };
  const late = settle(
    browsers.make(
      async ({ open, signal }) => {
        await open(work(900));
        return ghostscript(state)(signal);
      },
      { timeoutMs: 1000 },
    ),
  );
  await vi.advanceTimersByTimeAsync(1020);
  expect(await late).toMatchObject({ statusCode: 504 });
  expect(state.running).toBe(0);
});
test('a cancelled export is killed, or leaves its rank in the queue', async () => {
  const { browsers, launched, exportPage } = launcher();
  const cancel = Array.from({ length: 5 }, () => new AbortController());
  const reason = new Error('cancelled');
  const order: number[] = [];
  const all = cancel.map(({ signal }, i) =>
    settle(exportPage(work(1000), 15_000, signal).then(() => order.push(i))),
  );
  // Cancelled before it was asked for: it does not even wait.
  expect(await settle(exportPage(work(1), 100, AbortSignal.abort(reason)))).toBe(reason);
  await vi.advanceTimersByTimeAsync(100);
  cancel[2]?.abort(reason);
  expect(await all[2]).toBe(reason);
  expect(launched).toHaveLength(2);
  cancel[0]?.abort(reason);
  expect(await all[0]).toBe(reason);
  await vi.advanceTimersByTimeAsync(0);
  expect(launched).toMatchObject([{ killed: true }, { killed: false }, {}]);
  await vi.advanceTimersByTimeAsync(3000);
  await Promise.all(all);
  expect(order).toEqual([1, 3, 4]);
  expect(launched).toHaveLength(4);
  expect(await browsers.probe()).toBe(true);
});
test('a cancelled rank frees its place in a full queue', async () => {
  const { exportPage } = launcher();
  const cancel = new AbortController();
  const all = Array.from({ length: 12 }, (_, i) =>
    settle(exportPage(work(1), 1000, i === 11 ? cancel.signal : undefined)),
  );
  cancel.abort();
  await vi.advanceTimersByTimeAsync(0);
  all.push(settle(exportPage(work(1), 1000)));
  await vi.advanceTimersByTimeAsync(20);
  expect((await Promise.all(all)).filter((result) => result === 'done')).toHaveLength(12);
});
// At the very moment when the place is given.
test('an export cancelled as its turn comes gives its place back', async () => {
  const { launched, exportPage } = launcher();
  const cancel = new AbortController();
  const first = [1, 2].map(() => exportPage(async () => cancel.abort(), 1000));
  const cancelled = settle(exportPage(work(1), 1000, cancel.signal));
  const others = Array.from({ length: 4 }, () => exportPage(work(1), 1000));
  await vi.advanceTimersByTimeAsync(20);
  await Promise.all([...first, ...others]);
  expect(await cancelled).toMatchObject({ name: 'AbortError' });
  expect(launched).toHaveLength(6);
});
test('cancelling says nothing of Chromium', async () => {
  const { browsers, exportPage } = launcher();
  const expire = async () => {
    const expired = settle(exportPage(never, 1000));
    await vi.advanceTimersByTimeAsync(1000);
    await expired;
  };
  await expire();
  const cancel = new AbortController();
  const cancelled = settle(exportPage(never, 1000, cancel.signal));
  await vi.advanceTimersByTimeAsync(10);
  cancel.abort(Object.assign(new Error('gone'), { statusCode: 504 }));
  await cancelled;
  expect(await browsers.probe()).toBe(true);
  await expire();
  expect(await browsers.probe()).toBe(false);
});
test('nothing but the timeout of the export ends a wait, and the page has no worker of its own', async () => {
  const { launched, exportPage } = launcher();
  await exportPage(async () => {}, 60_000);
  expect(launched).toMatchObject([{ waitLimit: 0, options: { serviceWorkers: 'block' } }]);
  expect(vi.getTimerCount()).toBe(0);
});
test('an export ends once its browser is dead', async () => {
  const { launched, exportPage } = launcher({ dying: 50 });
  const done = exportPage(work(1), 1000);
  const ended = vi.fn();
  void done.then(ended);
  await vi.advanceTimersByTimeAsync(50);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(ended).toHaveBeenCalled();
  expect(launched).toMatchObject([{ killed: true }]);
});
test('a browser already dead when it is given ends its export at once', async () => {
  const { exportPage } = launcher({ connected: false });
  expect(await settle(exportPage(never, 1000))).toEqual(new Error('Chromium stopped'));
});

test('two exports at once, ten that wait in order, and the next one is refused', async () => {
  const { launched, exportPage } = launcher();
  const order: number[] = [];
  const accepted = Array.from({ length: 12 }, (_, i) =>
    exportPage(work(100), 1000).then(() => order.push(i)),
  );
  await expect(exportPage(work(100), 1000)).rejects.toMatchObject({ statusCode: 503 });
  await vi.advanceTimersByTimeAsync(99);
  expect(launched).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  // A place handed over is not free as well.
  const late = exportPage(work(100), 1000);
  await vi.advanceTimersByTimeAsync(0);
  expect(launched).toHaveLength(4);
  // The time spent waiting does not count.
  await vi.advanceTimersByTimeAsync(600);
  await Promise.all([...accepted, late]);
  expect(order).toEqual(Array.from({ length: 12 }, (_, i) => i));
});
test('closing kills every browser and refuses the exports that wait', async () => {
  const { browsers, launched, exportPage } = launcher();
  const running = [1, 2].map(() => settle(exportPage(never, 60_000)));
  const waiting = settle(exportPage(work(1), 1000));
  await vi.advanceTimersByTimeAsync(0);
  await browsers.close();
  for (const error of await Promise.all([...running, waiting]))
    expect(error).toMatchObject({ statusCode: 503 });
  expect(launched).toMatchObject([{ killed: true }, { killed: true }]);
  await expect(exportPage(work(1), 1000)).rejects.toMatchObject({ statusCode: 503 });
  await expect(browsers.probe()).rejects.toMatchObject({ statusCode: 503 });
  expect(launched).toHaveLength(2);
});
test.each(['close', 'expire'])('a browser that is still starting is killed too: %s', async (end) => {
  const { browsers, launched, exportPage } = launcher({ startup: 500 });
  const starting = settle(exportPage(never, 100));
  await vi.advanceTimersByTimeAsync(50);
  const closed = end === 'close' ? browsers.close() : undefined;
  await vi.advanceTimersByTimeAsync(500);
  expect(await starting).toMatchObject({ statusCode: end === 'close' ? 503 : 504 });
  await closed;
  expect(launched).toMatchObject([{ killed: true }]);
});
