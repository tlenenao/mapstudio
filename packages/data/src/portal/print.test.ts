import { afterEach, expect, test, vi } from 'vitest';
import type { DataError } from '../planner/plan.ts';
import { createPrinter } from './index.ts';

const TASK = 'https://portal.example/server/rest/services/Print/GPServer/Export%20Web%20Map';
const FILE = 'https://portal.example/server/rest/directories/output/map.pdf';
const MAX = 8 * 1024 * 1024;
type Call = { method: string; url: string; params: Record<string, string>; header: string | null };
let calls: Call[];
let tokens: string[];
afterEach(() => vi.unstubAllGlobals());

/** By path after the task, or the whole address. */
function printerOf(answers: Record<string, unknown | ((call: Call) => unknown)>, longest?: number) {
  [calls, tokens] = [[], ['one', 'two']];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    init.signal?.throwIfAborted();
    const call = {
      ...{ method: String(init.method), url: `${url.origin}${url.pathname}` },
      params: Object.fromEntries(new URLSearchParams(String(init.body ?? url.search))),
      header: new Headers(init.headers).get('x-esri-authorization'),
    };
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
    expect(input).not.toMatch(/one|two/);
    calls.push(call);
    const answer = answers[call.url.replace(TASK, '')];
    const given = typeof answer === 'function' ? await answer(call) : answer;
    return given instanceof Response ? given : Response.json(given);
  });
  const source = { freshToken: async () => ({ token: tokens[0] as string }) };
  const refresh = async () => ({ token: tokens[1] as string });
  return createPrinter({
    ...{ tokens: { ...source, refresh }, trustedUrls: ['https://portal.example/server'], pauseMs: 1 },
    ...(longest && { longest }),
  });
}
const never = new AbortController().signal;
const pdf = (size = 3) => new Response(new Uint8Array(size));
const output = (url: string) => ({ paramName: 'Output_File', value: { url } });
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: DataError) => error.code,
  );
const sync = {
  '': { executionType: 'esriExecutionTypeSynchronous' },
  '/execute': { results: [output(FILE)] },
  [FILE]: () => pdf(),
};
const taken = {
  '': { executionType: 'esriExecutionTypeAsynchronous' },
  '/submitJob': { jobId: 'j1', jobStatus: 'esriJobSubmitted' },
};

test('a service that answers at once: the map in the body, the token never in an address', async () => {
  const print = printerOf(sync);
  expect(await print(TASK, (token) => `map of ${token}`, never)).toHaveLength(3);
  expect(calls.map(({ method, url }) => `${method} ${url.replace(TASK, '')}`)).toEqual([
    'GET ',
    'POST /execute',
    `GET ${FILE}`,
  ]);
  expect(calls[1]?.params).toEqual({
    ...{ f: 'json', token: 'one', Web_Map_as_JSON: 'map of one' },
    ...{ Format: 'PDF', Layout_Template: 'MAP_ONLY' },
  });
  expect(calls[2]?.header).toBe('Bearer one');
});
test('a token that is refused: the map is written again with the new one', async () => {
  const print = printerOf({
    ...sync,
    '/execute': ({ params }: Call) => (params.token === 'one' ? { error: { code: 498 } } : sync['/execute']),
  });
  await print(TASK, (token) => `map of ${token}`, never);
  expect(calls.flatMap(({ params }) => params.Web_Map_as_JSON ?? [])).toEqual(['map of one', 'map of two']);
});
test('a service that makes jobs: waited for, and cancelled once nobody waits', async () => {
  let asked = 0;
  const status = () => ({ jobId: 'j1', jobStatus: asked++ ? 'esriJobSucceeded' : 'esriJobExecuting' });
  const done = { '/jobs/j1': status, '/jobs/j1/results/Output_File': output(FILE), [FILE]: () => pdf() };
  expect(await printerOf({ ...taken, ...done })(TASK, String, never)).toHaveLength(3);
  expect(asked).toBe(2);

  const cancel = { '/jobs/j1/cancel': { jobStatus: 'esriJobCancelled' } };
  const stop = new AbortController();
  const running = () => {
    stop.abort();
    return { jobStatus: 'esriJobExecuting' };
  };
  const print = printerOf({ ...taken, ...cancel, '/jobs/j1': running });
  expect(await codeOf(print(TASK, String, stop.signal))).toBe('aborted');
  await vi.waitFor(() => expect(calls.at(-1)?.url).toBe(`${TASK}/jobs/j1/cancel`));

  const late = printerOf({ ...taken, ...cancel, '/jobs/j1': { jobStatus: 'esriJobExecuting' } }, 50);
  expect(await codeOf(late(TASK, String, never))).toBe('timeout');
});
test('what is refused: a failed job, another server, a file too heavy, no file', async () => {
  const failed = printerOf({ ...taken, '/jobs/j1': { jobStatus: 'esriJobFailed' } });
  expect(await codeOf(failed(TASK, String, never))).toBe('query');
  const climbing = printerOf({ ...taken, '/submitJob': { jobId: '../../x' } });
  expect(await codeOf(climbing(TASK, String, never))).toBe('unexpected');
  const other = printerOf({ ...sync, '/execute': { results: [output('https://other.example/map.pdf')] } });
  expect(await codeOf(other(TASK, String, never))).toBe('unexpected');
  expect(calls).toHaveLength(2);
  expect(await codeOf(other('https://other.example/GPServer/x', String, never))).toBe('unexpected');
  expect(calls).toHaveLength(2);
  expect(await printerOf({ ...sync, [FILE]: () => pdf(MAX) })(TASK, String, never)).toHaveLength(MAX);
  expect(await printerOf({ ...sync, [FILE]: () => pdf(MAX + 1) })(TASK, String, never)).toBeNull();
  const none = printerOf({ ...sync, '/execute': { results: [] } });
  expect(await codeOf(none(TASK, String, never))).toBe('unexpected');
});
