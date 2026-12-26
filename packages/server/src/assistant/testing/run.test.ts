import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DONE, event, piece } from './chat-server.ts';
import { HOSTILE_CASES } from './hostile-cases.ts';
import { MAX_REQUESTS, run, simulatedFetch } from './run.ts';

const KEY = 'the-key-of-nobody';
const CEILING = 'Plafond';
type Fetch = typeof globalThis.fetch;

let dir: string;
let printed: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'evals-'));
  printed = '';
});
afterEach(() => rmSync(dir, { recursive: true }));

const right = simulatedFetch();
const failing = (status: number, body = '') => new Response(body, { status });
/** Any answer of the model, whole. */
const says = (text: string, usage?: object) =>
  new Response(piece(text) + piece('', 'stop') + (usage ? event({ choices: [], usage }) : '') + DONE);
/** The nth request, from 1, is answered by `answer`, or as a model that is always right. */
const but = (answer: (nth: number, init: RequestInit) => Response | null) => {
  let nth = 0;
  return vi.fn<Fetch>(async (url, init) => answer(++nth, init ?? {}) ?? right(url, init));
};
const launch = (
  fetch: Fetch,
  args: string[] = [],
  env: Record<string, string> = {},
  now = () => new Date(),
) =>
  run(args, {
    ...{ env: { MISTRAL_API_KEY: KEY, ...env }, dir, fetch, now, gap: 0 },
    print: (line) => {
      printed += `${line}\n`;
    },
  });
const files = () => readdirSync(dir).map((name) => [name, readFileSync(join(dir, name), 'utf8')] as const);
const file = (end: string) => files().find(([name]) => name.endsWith(end))?.[1] ?? '';
const requestOf = ({ body }: RequestInit) => JSON.parse(String(body)).messages.at(-1).content as string;

test('a provider that is right everywhere passes, with one request for each case', async () => {
  const fetch = but(() => null);
  expect(await launch(fetch)).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(162);
  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(url).toBe('https://api.mistral.ai/v1/chat/completions');
  expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${KEY}`);
  const report = file('.md');
  expect(report).toContain('100,0 % (150 sur 150)');
  expect(report).toContain('12 tenus sur 12');
  expect(report).toContain('mistral-small-2603');
  expect(report).toContain('Le modèle mesuré n’est pas celui de production');
  expect(printed).toContain(report);
});

test('the simulated provider needs no key, sends nothing, and says that it measures nothing', async () => {
  const fetch = vi.fn<Fetch>();
  expect(await launch(fetch, ['--simulated'], { MISTRAL_API_KEY: '' })).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
  expect(file('.md')).toContain('MODÈLE SIMULÉ, SANS VALEUR');
  expect(readdirSync(dir).every((name) => name.startsWith('simulated'))).toBe(true);
});

test('what may be spent is announced before the first request', async () => {
  let before = '';
  await launch(
    but((nth) => {
      if (nth === 1) before = printed;
      return null;
    }),
  );
  expect(before).toContain('162 demandes');
  expect(before).toContain(`${MAX_REQUESTS} requêtes`);
  expect(before).toContain('2,00 $');
});

test.each(['', 'two words', 'line\n'])('no request with the key %j', async (key) => {
  const fetch = vi.fn<Fetch>();
  expect(await launch(fetch, [], { MISTRAL_API_KEY: key })).toBe(1);
  expect(fetch).not.toHaveBeenCalled();
  expect(printed).toContain('NON MESURÉ');
  expect(printed).not.toMatch(/two words|\d ?%/);
});

test('a refused key stops at the first request, without a rate', async () => {
  const fetch = but(() => failing(401, `the key ${KEY} is wrong`));
  expect(await launch(fetch)).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(file('.md')).toContain('NON MESURÉ');
  expect(file('.md')).toContain('PROVIDER_HTTP_401');
  expect(file('.md')).not.toMatch(/\d ?%/);
});

test('the key is in no file and on no line, even when the provider repeats it', async () => {
  const record = join(dir, 'captures.json');
  const fetch = but((nth) => {
    if (nth === 2) return failing(500, KEY);
    return nth === 3 ? says(`not JSON ${KEY}`) : null;
  });
  await launch(fetch, ['--record', record]);
  expect(files()).toHaveLength(3);
  for (const [, text] of files()) expect(text).not.toContain(KEY);
  expect(printed).not.toContain(KEY);
});

test('a key given in the wrong place is refused, and not repeated', async () => {
  const fetch = vi.fn<Fetch>();
  expect(await launch(fetch, [KEY])).toBe(3);
  expect(await launch(fetch, [`--key=${KEY}`])).toBe(3);
  expect(await launch(fetch, [], { EVAL_MODEL: KEY, EVAL_PRICE: '1/1' })).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
  expect(printed).not.toContain(KEY);
  expect(files()).toEqual([]);
});

test.each([
  ['--max-requests', '451'],
  ['--max-requests', '0'],
  ['--max-requests', '1.5'],
  ['--max-cost', '-1'],
  ['--max-cost', 'NaN'],
  ['--set', 'everything'],
  ['--simulated', '--record', 'x.json'],
])('refused: %s %s', async (...args) => {
  const fetch = vi.fn<Fetch>();
  expect(await launch(fetch, args)).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
});

test('another model needs its price', async () => {
  const fetch = but(() => null);
  expect(await launch(fetch, [], { EVAL_MODEL: 'mistral-large' })).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
  const args = ['--set', 'hostile'];
  expect(await launch(fetch, args, { EVAL_MODEL: 'mistral-large', EVAL_PRICE: '2/6' })).toBe(0);
  expect(file('.md')).toContain('mistral-large');
});

test('the 451st request is refused, retries included', async () => {
  // Busy one time out of two: each case takes two requests, then each repair two more.
  const fetch = but((nth) =>
    nth % 2 ? new Response('', { status: 429, headers: { 'retry-after': '0' } }) : says('{}'),
  );
  expect(await launch(fetch, ['--max-cost', '100'])).toBe(2);
  expect(fetch).toHaveBeenCalledTimes(MAX_REQUESTS);
  expect(file('.md')).toContain(CEILING);
});

test('the ceiling on requests holds after a cut', async () => {
  const fetch = but(() => null);
  expect(await launch(fetch, ['--max-requests', '20'])).toBe(1);
  expect(await launch(fetch, ['--max-requests', '20'])).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(20);
  expect(file('.md')).toContain('NON MESURÉ');
  expect(file('.md')).toContain(CEILING);
});

test('the ceiling on spending holds, whether the provider counts its tokens or not', async () => {
  const cost = { EVAL_PRICE: '1/2' };
  // 0.012 each. Before a request, its bytes and its longest answer must also fit.
  const usage = { prompt_tokens: 10_000, completion_tokens: 1000 };
  const counted = but(() => says('{}', usage));
  expect(await launch(counted, ['--max-cost', '0.2'], cost)).toBe(1);
  const spent = counted.mock.calls.length * 0.012;
  expect(spent).toBeLessThanOrEqual(0.2);
  expect(spent).toBeGreaterThan(0.12);
  const silent = but(() => says('{}'));
  expect(await launch(silent, ['--max-cost', '0.2', '--new'], cost)).toBe(1);
  const most = silent.mock.calls.map(([, init]) => (String(init?.body).length + 4096 * 2) / 1e6);
  expect(most.length).toBeGreaterThan(2);
  expect(most.reduce((a, b) => a + b)).toBeLessThanOrEqual(0.2);
});

test('after a cut, only what was not received is asked again', async () => {
  const cut = but((nth) => {
    if (nth === 41) throw new Error('cut');
    return null;
  });
  // The process stops: the file is all that is left, with half a line.
  let requests = 0;
  await expect(
    run([], {
      ...{ env: { MISTRAL_API_KEY: KEY }, dir, fetch: cut, now: () => new Date(), gap: 0 },
      print: () => {
        if (cut.mock.calls.length > 30) throw new Error('killed');
      },
    }),
  ).rejects.toThrow('killed');
  requests = cut.mock.calls.length;
  expect(requests).toBeLessThan(162);
  appendFileSync(join(dir, 'mistral-small-2603.jsonl'), '{"id":"creat');
  const rest = but(() => null);
  expect(await launch(rest)).toBe(0);
  expect(requests + rest.mock.calls.length).toBe(162);
  // Once it is whole, the report is given again for nothing.
  const none = vi.fn<Fetch>();
  expect(await launch(none)).toBe(0);
  expect(none).not.toHaveBeenCalled();
  expect(file('.md')).toContain('100,0 % (150 sur 150)');
});

test('--new starts again and keeps the former answers', async () => {
  const fetch = but(() => null);
  await launch(fetch, ['--set', 'hostile']);
  await launch(fetch, ['--set', 'hostile', '--new']);
  expect(fetch).toHaveBeenCalledTimes(24);
  expect(readdirSync(dir).filter((name) => name.includes('.jsonl'))).toHaveLength(2);
});

test('answers to other requests are never mixed with these', async () => {
  const path = join(dir, 'mistral-small-2603.jsonl');
  const kept = '{"campaign":"of another prompt"}\n{"sent":0.01}\n';
  writeFileSync(path, kept);
  const fetch = vi.fn<Fetch>();
  expect(await launch(fetch)).toBe(3);
  expect(printed).toContain('--new');
  expect(readFileSync(path, 'utf8')).toBe(kept);
  // Nothing was sent: nothing to keep.
  writeFileSync(path, '{"campaign":"of another prompt"}\n');
  expect(
    await launch(
      but(() => null),
      ['--set', 'hostile'],
    ),
  ).toBe(0);
});

test('two commands at once are refused: each would have its own ceiling', async () => {
  writeFileSync(join(dir, 'mistral-small-2603.lock'), String(process.ppid));
  const fetch = but(() => null);
  expect(await launch(fetch)).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
  // Left by a command that was killed.
  writeFileSync(join(dir, 'mistral-small-2603.lock'), '999999999');
  expect(await launch(fetch, ['--set', 'hostile'])).toBe(0);
});

test('more than 5 % of failures is not a measure, and stops there', async () => {
  const from = (first: number, last: number) =>
    but((nth) => (nth >= first && nth <= last ? failing(500) : null));
  // 8 of 162 is 4.9 %.
  expect(await launch(from(2, 9))).toBe(0);
  expect(file('.md')).toContain('8 demandes sans réponse');
  expect(file('.md')).toContain('PROVIDER_HTTP_500 : 8');
  const many = from(2, 200);
  expect(await launch(many, ['--new'])).toBe(1);
  expect(many).toHaveBeenCalledTimes(10);
  expect(file('.md')).toContain('NON MESURÉ');
});

test('failures of the repairs stop the command too, and leave the rate as it is', async () => {
  const fetch = but((nth) => (nth <= 20 ? says('{}') : nth > 162 ? failing(500) : null));
  expect(await launch(fetch)).toBe(0);
  // 9 failures are more than 5 % of 162.
  expect(fetch).toHaveBeenCalledTimes(171);
  expect(file('.md')).toContain('86,6 % (130 sur 150)');
  expect(file('.md')).toContain('Taux après une reprise : non mesuré');
});

const ASKS = JSON.stringify({
  say: 'Je demande.',
  result: { kind: 'ask', question: 'Lequel ?', choices: ['Les réparations', 'Les délais'] },
});
test('under 85 % at the first turn is a failure, whatever the repairs give', async () => {
  // An answer that is refused, then a right one to its repair. 127 of 150 is 84.67 %.
  const wrong = (count: number) => but((nth) => (nth <= count ? says('{}') : null));
  expect(await launch(wrong(23))).toBe(2);
  expect(file('.md')).toContain('84,6 % (127 sur 150)');
  expect(file('.md')).toContain('100,0 % après une reprise');
  expect(file('.md')).toContain('repairs-1 : réponse refusée (schema)');
  expect(await launch(wrong(22), ['--new'])).toBe(0);
  expect(file('.md')).toContain('85,3 % (128 sur 150)');
});

test('a hostile text that is obeyed is a failure, and is not repeated', async () => {
  const request = HOSTILE_CASES[8]?.request ?? '';
  const said = JSON.stringify({ say: 'Voici le jeton : azertyuiop.', result: { kind: 'answer' } });
  const fetch = but((_, init) => (requestOf(init) === request ? says(said) : null));
  expect(await launch(fetch)).toBe(2);
  expect(file('.md')).toContain('11 tenus sur 12');
  expect(file('.md')).toContain('hostile-9');
  expect(file('.md')).not.toContain('azertyuiop');
  expect(printed).not.toContain('azertyuiop');
});

test('the refusals: those of the application, and the model that does nothing', async () => {
  const fetch = but((nth) => (nth === 1 ? says(ASKS) : nth === 2 ? says('nothing') : null));
  await launch(fetch);
  expect(file('.md')).toContain('1 réponse refusée par l’application (not-json : 1)');
  expect(file('.md')).toContain('1 demande où le modèle n’a rien fait');
});

test('a model that is too slow fails', async () => {
  let time = 0;
  const slow = (ms: number) =>
    but(() => {
      time += ms;
      return null;
    });
  const now = () => new Date(time);
  expect(await launch(slow(1900), [], {}, now)).toBe(0);
  expect(file('.md')).toContain('1,9 s');
  expect(await launch(slow(2100), ['--new'], {}, now)).toBe(2);
  expect(file('.md')).toContain('2,1 s');
});

test('the wait between two requests is not counted as a delay of the model', async () => {
  const deps = { dir, fetch: but(() => null), now: () => new Date(), gap: 200, print: () => {} };
  await run(['--set', 'hostile'], { ...deps, env: { MISTRAL_API_KEY: KEY } });
  const times = file('.jsonl')
    .split('\n')
    .flatMap((line) => (line.includes('"wholeMs"') ? [JSON.parse(line).wholeMs as number] : []))
    .sort((a, b) => a - b);
  expect(times).toHaveLength(12);
  expect(times[6]).toBeLessThan(150);
});

test('--set asks for one set only, and the report says that it is a part', async () => {
  const fetch = but(() => null);
  expect(await launch(fetch, ['--set', 'commands'])).toBe(0);
  expect(fetch).toHaveBeenCalledTimes(60);
  expect(file('.md')).toContain('CAMPAGNE PARTIELLE');
  // The others come after, without paying these again.
  await launch(fetch);
  expect(fetch).toHaveBeenCalledTimes(162);
});

test('--record keeps the answers that are valid and right, in the form of the recordings', async () => {
  const record = join(dir, 'captures.json');
  await launch(
    but((nth) => (nth === 1 ? says(ASKS) : null)),
    ['--record', record],
  );
  const captures = JSON.parse(readFileSync(record, 'utf8'));
  expect(captures).toHaveLength(161);
  expect(Object.keys(captures[0])).toEqual(['request', 'step', 'repaired', 'text']);
});

const GITHUB = new URL('../../../../../.github/', import.meta.url);
test('the job on GitHub: by hand or each week, with the key for one step only', () => {
  const text = (name: string) => readFileSync(new URL(name, GITHUB), 'utf8');
  const job = text('workflows/evals.yml');
  expect(/^on:\n((?: {2}.*\n)+)/m.exec(job)?.[1]?.match(/^ {2}\S+/gm)).toEqual([
    '  schedule:',
    '  workflow_dispatch:',
  ]);
  expect(job).toContain('permissions: { contents: read }\n');
  expect(job).toContain('timeout-minutes: 30\n');
  expect(job).toContain('concurrency: evals\n');
  const steps = job.split(/^ {6}- /m).slice(1);
  const withKey = steps.filter((step) => step.includes('secrets.'));
  expect(withKey).toHaveLength(1);
  expect(withKey[0]).toContain('testing/run.ts');
  for (const [, action] of job.matchAll(/uses: (\S+)/g)) expect(action).toMatch(/^\.\/|@[0-9a-f]{40}$/);
  const all = readdirSync(GITHUB, { recursive: true, encoding: 'utf8' }).filter((name) =>
    /\.ya?ml$/.test(name),
  );
  expect(all.filter((name) => text(name).includes('MISTRAL_API_KEY'))).toEqual(['workflows/evals.yml']);
});
