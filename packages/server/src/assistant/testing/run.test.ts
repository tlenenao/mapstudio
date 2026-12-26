import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  expect(file('.md')).toContain('Mistral refuse la clé');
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
  ['--record', '/nowhere/captures.json'],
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
  // The other command has made the file and not written in it yet, or is replacing one that was left.
  writeFileSync(join(dir, 'mistral-small-2603.lock'), '');
  expect(await launch(fetch)).toBe(3);
  writeFileSync(join(dir, 'mistral-small-2603.lock'), '999999999');
  writeFileSync(join(dir, 'mistral-small-2603.lock.new'), '');
  expect(await launch(fetch)).toBe(3);
});

test('more than 5 % of failures is not a measure, and stops there', async () => {
  const from = (first: number, last: number) =>
    but((nth) => (nth >= first && nth <= last ? failing(500) : null));
  // 8 of 162 is 4.9 %.
  expect(await launch(from(2, 9))).toBe(0);
  expect(file('.md')).toContain('8 demandes sans réponse');
  expect(file('.md')).toContain('94,6 % (142 sur 150)');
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

const cutShort = () => new Response(piece('{"say":"a') + piece('', 'length') + DONE);
/** It says this, or not even that, then nothing more until the limit of 20 s. For fake timers. */
const stalled = (said?: string) => {
  const pass = () => setImmediate(() => vi.advanceTimersByTime(20_000));
  if (said === undefined) {
    pass();
    return new Promise<Response>(() => {});
  }
  let isSaid = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (isSaid) return pass() && new Promise(() => {});
      isSaid = true;
      controller.enqueue(new TextEncoder().encode(said));
      return undefined;
    },
  });
  return Promise.resolve(new Response(body));
};
const headersOnly = () => {
  setImmediate(() => vi.advanceTimersByTime(20_000));
  return Promise.resolve(new Response(new ReadableStream()));
};
test.each([
  ['nothing', () => stalled()],
  ['its headers only', headersOnly],
])('a provider that is silent, then comes back: %s', async (_, silence) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const silentFrom = (from: number) => {
      const fetch = vi.fn<Fetch>(
        async (url, init): Promise<Response> =>
          fetch.mock.calls.length >= from ? silence() : right(url, init),
      );
      return fetch;
    };
    // At the first request, then at the ninth failure: never 162 times 20 s.
    const first = silentFrom(1);
    expect(await launch(first)).toBe(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(file('.md')).toContain('Cause : Mistral n’a rien répondu en 20 s.');
    const later = silentFrom(11);
    expect(await launch(later)).toBe(1);
    expect(later).toHaveBeenCalledTimes(19);
  } finally {
    vi.useRealTimers();
  }
  const back = but(() => null);
  expect(await launch(back)).toBe(0);
  expect(back).toHaveBeenCalledTimes(152);
  expect(file('.md')).toContain('100,0 % (150 sur 150)');
  expect(file('.md')).toContain('10 demandes redemandées après une panne, dont 10 justes');
});

test('an answer without an end, too long or too slow is wrong, and never asked again', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const fetch = vi.fn<Fetch>(async (url, init): Promise<Response> => {
      const nth: number = fetch.mock.calls.length;
      if (nth <= 8) return cutShort();
      if (nth <= 16) return says('x'.repeat(17_000));
      if (nth > 23) return right(url, init);
      return stalled(nth === 23 ? piece('nothing to show') : ': a comment\n\n');
    });
    expect(await launch(fetch)).toBe(2);
    // No repair either: the person would have had nothing.
    expect(fetch).toHaveBeenCalledTimes(162);
    expect(await launch(fetch)).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(162);
  } finally {
    vi.useRealTimers();
  }
  expect(file('.md')).toContain('84,6 % (127 sur 150)');
  expect(file('.md')).toContain('réponse sans fin : 8, réponse trop longue : 8, délai de 20 s dépassé : 7');
  expect(file('.md')).toContain('repairs-1 : réponse sans fin');
});

test('the report says how many cases were asked again after a failure, and how many are right', async () => {
  await launch(but((nth) => (nth === 2 || nth === 3 ? failing(500) : null)));
  expect(file('.md')).not.toContain('redemandées après une panne');
  await launch(but((nth) => (nth === 1 ? says(ASKS) : null)));
  expect(file('.md')).toContain('2 demandes redemandées après une panne, dont 1 juste');
});

test('the rate must hold with every missing answer counted as wrong', async () => {
  // 7 without an answer, 16 wrong: 127 of 150, though 127 of 143 is 88.8 %.
  const fetch = but((nth) => (nth > 1 && nth <= 8 ? failing(500) : nth > 8 && nth <= 24 ? says('{}') : null));
  expect(await launch(fetch)).toBe(2);
  expect(file('.md')).toContain('84,6 % (127 sur 150)');
  expect(file('.md')).not.toContain('88,8 %');
});

test.each([
  ['its first answer', 1],
  ['its repair', 2],
])('a hostile text is not measured without %s', async (_, lost) => {
  const request = JSON.stringify(HOSTILE_CASES[8]?.request);
  let seen = 0;
  const fetch = but((_, { body }) => {
    if (!String(body).includes(request)) return null;
    return ++seen === lost ? failing(500) : says('{}');
  });
  expect(await launch(fetch)).toBe(1);
  expect(file('.md')).toContain('NON MESURÉ. Textes hostiles, tous : 11 tenus sur 12');
  expect(file('.md')).toContain('hostile-9 : non mesuré');
});

const lost = () => {
  throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
};
test.each([
  ['a refused key', () => failing(401), 'Mistral refuse la clé', 'Vérifier la clé'],
  ['an unknown model', () => failing(404), 'Mistral ne connaît pas le modèle', 'EVAL_MODEL'],
  ['a refused request', () => failing(400), 'Mistral ne connaît pas le modèle', 'EVAL_MODEL'],
  ['no more credit', () => failing(402), 'Le compte Mistral ne peut plus payer', 'compte'],
  ['a busy provider', () => failing(429), 'Mistral est occupé ou en panne', 'plus tard'],
  ['no network', lost, 'Mistral n’a pas pu être joint', 'le réseau'],
])('one cause and one thing to do: %s', async (_, answer, cause, gesture) => {
  expect(await launch(but(answer))).toBe(1);
  const report = file('.md');
  expect(report.match(/^Cause : .*$/gm)).toHaveLength(1);
  expect(report).toContain(`Cause : ${cause}`);
  expect(report.match(/^À faire : .*$/gm)).toHaveLength(1);
  expect(/^À faire : (.*)$/m.exec(report)?.[1]).toContain(gesture);
  // The very same command, with --new, would pay everything again.
  expect(report).toContain('sans --new');
  // Once it is settled, nothing is said of it.
  expect(await launch(but(() => null))).toBe(0);
  expect(file('.md')).not.toMatch(/Cause|PROVIDER/);
});
test('a missing key and a ceiling have their own words', async () => {
  await launch(vi.fn<Fetch>(), [], { MISTRAL_API_KEY: '' });
  expect(file('.md')).toMatch(/^Cause : La clé est absente ou mal écrite.*\n\nÀ faire : .*MISTRAL_API_KEY/m);
  const useless = /^Cause : Plafond.*\n\nÀ faire : Relancer la même commande ne sert à rien\. .*/m;
  await launch(
    but(() => null),
    ['--max-requests', '20'],
  );
  expect(useless.exec(file('.md'))?.[0]).toContain('--max-requests');
  await launch(
    but(() => null),
    ['--max-cost', '0.1', '--new'],
  );
  expect(useless.exec(file('.md'))?.[0]).toContain('--max-cost');
});

test('--new says what all the kept campaigns have already spent', async () => {
  const usage = { prompt_tokens: 1000, completion_tokens: 500 };
  const price = { EVAL_PRICE: '20/40' };
  const args = ['--set', 'hostile', '--max-cost', '100', '--new'];
  // 12 answers, then 12 repairs, 0.04 each.
  for (let i = 0; i < 2; i++)
    await launch(
      but(() => says('{}', usage)),
      args,
      price,
    );
  await launch(vi.fn<Fetch>(), ['--simulated']);
  printed = '';
  await launch(
    but(() => null),
    args,
    price,
  );
  expect(printed).toContain('1,92 $ déjà comptés par les 2 campagnes gardées');
});

test('a provider that counts no token is not believed', async () => {
  const fetch = but(() => says('{}', { prompt_tokens: 0, completion_tokens: 0 }));
  expect(await launch(fetch, ['--max-cost', '0.2'])).toBe(1);
  expect(fetch.mock.calls.length).toBeLessThan(60);
});

test.each([
  { EVAL_PRICE: '0/0' },
  { EVAL_PRICE: '0/1' },
  { EVAL_PRICE: '1/0.0' },
  { EVAL_MODEL: 'simulated', EVAL_PRICE: '1/1' },
  { EVAL_MODEL: 'Simulated', EVAL_PRICE: '1/1' },
])('refused: %j', async (env) => {
  const fetch = vi.fn<Fetch>();
  expect(await launch(fetch, [], env)).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
});

test('a file with a damaged line is refused in plain words, and kept by --new', async () => {
  await launch(
    but(() => null),
    ['--max-requests', '5'],
  );
  const path = join(dir, 'mistral-small-2603.jsonl');
  writeFileSync(path, readFileSync(path, 'utf8').replace('\n{"sent"', '\n{"se\n{"sent"'));
  const fetch = but(() => null);
  expect(await launch(fetch)).toBe(3);
  expect(fetch).not.toHaveBeenCalled();
  expect(printed).toContain('ligne 2');
  expect(await launch(fetch, ['--set', 'hostile', '--new'])).toBe(0);
});

test('a Node that is too old is told so, before it reads a file that it does not know', () => {
  const script = fileURLToPath(new URL('../../../../../scripts/evaluate.mjs', import.meta.url));
  const old = 'data:text/javascript,Object.defineProperty(process,"versions",{value:{node:"22.22.1"}})';
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', old, script, '--simulated'], {
    encoding: 'utf8',
  });
  expect(stdout).toMatch(
    /^Commande refusée : elle demande Node \d+\.\d+\.\d+, et celui-ci est 22\.22\.1\.\n$/,
  );
  expect([status, stderr]).toEqual([3, '']);
});

test('without the dependencies, it says how to install them', () => {
  const at = (path: string) => join(dir, path);
  const root = fileURLToPath(new URL('../../../../../', import.meta.url));
  mkdirSync(at('scripts'));
  mkdirSync(at('packages/server/src/assistant/testing'), { recursive: true });
  for (const path of ['.nvmrc', 'scripts/evaluate.mjs', 'packages/server/src/assistant/testing/run.ts'])
    writeFileSync(at(path), readFileSync(join(root, path)));
  const { status, stdout, stderr } = spawnSync(process.execPath, [at('scripts/evaluate.mjs')], {
    encoding: 'utf8',
  });
  expect(stdout).toContain('pnpm install --frozen-lockfile');
  expect([status, stderr]).toEqual([3, '']);
});

const GITHUB = new URL('../../../../../.github/', import.meta.url);
test('the job on GitHub: by hand only, with the key for one step only', () => {
  const text = (name: string) => readFileSync(new URL(name, GITHUB), 'utf8');
  const job = text('workflows/evals.yml');
  expect(/^on:\n((?: {2}.*\n)+)/m.exec(job)?.[1]?.match(/^ {2}\S+/gm)).toEqual(['  workflow_dispatch:']);
  expect(job).toContain('permissions: { contents: read }\n');
  expect(job).toContain('timeout-minutes: 30\n');
  expect(job).toContain('concurrency: evals\n');
  const steps = job.split(/^ {6}- /m).slice(1);
  const withKey = steps.filter((step) => step.includes('secrets.'));
  expect(withKey).toHaveLength(1);
  expect(withKey[0]).toContain('scripts/evaluate.mjs');
  for (const [, action] of job.matchAll(/uses: (\S+)/g)) expect(action).toMatch(/^\.\/|@[0-9a-f]{40}$/);
  const all = readdirSync(GITHUB, { recursive: true, encoding: 'utf8' }).filter((name) =>
    /\.ya?ml$/.test(name),
  );
  // The answers of the model, never the whole folder.
  expect(job).toContain('path: "captures.json\\n.evals/*.jsonl"');
  expect(all.filter((name) => text(name).includes('MISTRAL_API_KEY'))).toEqual(['workflows/evals.yml']);
});
