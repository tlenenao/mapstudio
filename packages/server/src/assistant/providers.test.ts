import { sampleContext } from '@mapstudio/core/testing';
import { expect, test } from 'vitest';
import { ConfigurationError } from '../config.ts';
import { type AssistantSettings, createProvider } from './providers.ts';
import { DONE, piece } from './testing/chat-server.ts';

const KEY = 'key-of-the-tests';
const PORTAL = 'https://open.example/portal';
const settings: Record<'free' | 'ollama' | 'production', AssistantSettings> = {
  free: {
    ...{ provider: 'mistral-free', url: null, key: KEY, model: '' },
    ...{ openPortals: [PORTAL], agreement: false },
  },
  ollama: {
    ...{ provider: 'ollama', url: 'http://localhost:11434/v1', key: null, model: 'model-1' },
    ...{ openPortals: [], agreement: false },
  },
  production: {
    ...{ provider: 'production', url: 'https://model.example/v1', key: KEY, model: 'model-1' },
    ...{ openPortals: [], agreement: true },
  },
};
type Name = keyof typeof settings;

function made(name: Name, changes: Partial<AssistantSettings> = {}, portalUrl = PORTAL) {
  const sent: { url: string; init: RequestInit }[] = [];
  const fetch: typeof globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), init });
    return new Response(piece('a') + DONE);
  };
  const now = () => new Date(0);
  return { sent, provider: createProvider({ ...settings[name], ...changes }, { fetch, now, portalUrl }) };
}
async function send({ sent, provider }: ReturnType<typeof made>) {
  const turn = { request: 'x', context: sampleContext(), history: [], step: 1, repair: null } as const;
  const call = { turn, messages: [{ role: 'user', content: 'x' }], schema: {}, temperature: 0 } as const;
  for await (const _ of provider.ask(call, new AbortController().signal));
  const [{ url, init } = expect.fail()] = sent;
  return { url, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) };
}
function refusal(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigurationError);
    return (error as Error).message;
  }
  return expect.fail('accepted');
}

test('the free offer, when the Portal is open', async () => {
  const free = made('free');
  expect(free.provider).toMatchObject({ name: 'mistral-free', model: 'mistral-small-2603' });
  expect(free.sent).toEqual([]);
  const { url, body, headers } = await send(free);
  expect(url).toBe('https://api.mistral.ai/v1/chat/completions');
  expect(body.model).toBe('mistral-small-2603');
  expect(headers.get('authorization')).toBe(`Bearer ${KEY}`);
});
test.each([
  ['the same', PORTAL, PORTAL],
  ['a slash at the end', PORTAL, `${PORTAL}/`],
  ['a slash at the end of the other', `${PORTAL}/`, PORTAL],
  ['capitals in the host', PORTAL, 'https://OPEN.Example/portal'],
  ['the port that goes without saying', PORTAL, 'https://open.example:443/portal'],
  ['a Portal at the root', 'https://open.example', 'https://open.example/'],
])('the guard lets the open Portal pass: %s', (_, portal, open) => {
  const openPortals = ['https://other.example/portal', open];
  expect(made('free', { openPortals }, portal).provider.name).toBe('mistral-free');
});
test.each<[string, string[]]>([
  ['an empty list', []],
  ['another Portal', ['https://other.example/portal']],
  ['a host that begins the same', ['https://open.example.evil.example/portal']],
  ['a host that ends the same', ['https://not-open.example/portal']],
  ['a host above', ['https://example/portal']],
  ['another folder', ['https://open.example/arcgis']],
  ['a folder that begins the same', ['https://open.example/portal2']],
  ['a folder above', ['https://open.example']],
  ['a folder below', ['https://open.example/portal/home']],
  ['the folder in capitals', ['https://open.example/PORTAL']],
  ['another scheme', ['http://open.example/portal']],
  ['another port', ['https://open.example:7443/portal']],
  ['the host without its scheme', ['open.example/portal']],
  ['a star', ['*', 'https://*/portal', 'https://*.example/portal']],
  ['an empty text', ['']],
  ['an address with a query', ['https://open.example/portal?x=1']],
  ['an address with a name', ['https://amber@open.example/portal']],
])('the guard stops the free offer: %s', (_, openPortals) => {
  const message = refusal(() => made('free', { openPortals }));
  expect(message).toContain('ASSISTANT_OPEN_PORTALS');
  for (const value of ['open.example', KEY, ...openPortals.filter((one) => one.length > 1)])
    expect(message).not.toContain(value);
});
test('two addresses that are not of the web are not the same one', () => {
  refusal(() => made('free', { openPortals: ['file:///portal'] }, 'file:///portal'));
  refusal(() => made('free', { openPortals: ['nonsense'] }, 'nonsense'));
});
test('the agreement opens nothing for the free offer', () => {
  refusal(() => made('free', { openPortals: [], agreement: true }));
});
test('the free offer has its own address: the key goes nowhere else', () => {
  expect(made('free', { url: 'https://api.mistral.ai/v1/' }).provider.name).toBe('mistral-free');
  refusal(() => made('free', { url: 'https://model.example/v1' }));
  refusal(() => made('free', { url: 'http://api.mistral.ai/v1' }));
});

test('production, with its agreement, whatever the Portal', async () => {
  const { url, body } = await send(made('production', {}, 'https://real.example/portal'));
  expect([url, body.model]).toEqual(['https://model.example/v1/chat/completions', 'model-1']);
});
test.each<[string, Partial<AssistantSettings>, string]>([
  ['without the agreement', { agreement: false }, 'ASSISTANT_AGREEMENT'],
  [
    'with the host of the free offer, without the agreement',
    { url: 'https://api.mistral.ai/v1', model: 'mistral-small-2603', agreement: false },
    'ASSISTANT_AGREEMENT',
  ],
  [
    'without the agreement, on an open Portal',
    { agreement: false, openPortals: [PORTAL] },
    'ASSISTANT_AGREEMENT',
  ],
  ['in http', { url: 'http://model.example/v1' }, 'https'],
  ['without an address', { url: null }, 'https'],
  ['with a password in the address', { url: 'https://amber:secret@model.example/v1' }, 'https'],
  ['with a query', { url: 'https://model.example/v1?key=secret' }, 'https'],
  ['without a model', { model: '' }, 'model'],
  ['without a key', { key: null }, 'key'],
  ['with a key on two lines', { key: `${KEY}\nx` }, 'key'],
])('production is refused %s', (_, changes, word) => {
  const message = refusal(() => made('production', changes));
  expect(message).toContain(word);
  for (const value of ['model.example', 'api.mistral.ai', 'secret', KEY])
    expect(message).not.toContain(value);
});

test.each([
  ...['169.254.169.254', '169.254.0.1:8443', '2852039166', '0xa9fea9fe', '169.254.169.254.'],
  ...['[fe80::1]', '[febf::1]', '[::ffff:169.254.169.254]'],
])('production never asks an address of the link itself: %s', (host) => {
  const message = refusal(() => made('production', { url: `https://${host}/v1` }));
  expect(message).toContain('link-local');
  expect(message).not.toContain(host);
});
test.each(['10.0.0.1', '192.168.1.7:8443', '169.253.1.1', '[fd00::1]', '[fec0::1]', 'model'])(
  'production may be a server of the organisation: %s',
  async (host) => {
    const { url } = await send(made('production', { url: `https://${host}/v1` }));
    expect(url).toBe(`https://${host}/v1/chat/completions`);
  },
);

test.each(['http://localhost:11434/v1', 'http://127.0.0.1:11434/v1', 'http://ollama:11434/v1/'])(
  'a model on this machine: %s',
  async (url) => {
    // A key that was left there stays there.
    const sent = await send(made('ollama', { url, key: KEY }, 'https://real.example/portal'));
    expect(sent.url).toBe(`${url.replace(/\/$/, '')}/chat/completions`);
    expect(sent.headers.has('authorization')).toBe(false);
  },
);
test.each([
  ...['http://model.example/v1', 'https://api.mistral.ai/v1', 'http://localhost.example/v1'],
  ...['http://192.0.2.7/v1', 'http://3221225991/v1', 'http://[2001:db8::7]/v1', 'http://model./v1'],
  ...['http://localhost@model.example/v1', 'ftp://localhost/v1', 'localhost:11434/v1', ''],
])('a model elsewhere is refused: %s', (url) => {
  const message = refusal(() => made('ollama', { url }));
  if (url) expect(message).not.toContain(url);
});
test.each(['gpt-oss:120b-cloud', 'model-1:cloud', 'model-1:CLOUD'])(
  'a model that this machine asks elsewhere is refused: %s',
  (model) => {
    const message = refusal(() => made('ollama', { model }));
    expect(message).toContain('cloud');
    expect(message).not.toContain(model);
  },
);
test('a name that only holds the word is a local one', () => {
  expect(made('ollama', { model: 'cloud-7b' }).provider.model).toBe('cloud-7b');
});
test('a model on this machine has a name', () => {
  expect(refusal(() => made('ollama', { model: '' }))).toContain('model');
  refusal(() => made('ollama', { url: null }));
});
test('the simulated provider is not made here', () => {
  refusal(() => made('ollama', { provider: 'simulated' }));
});
test('only the free offer keeps 1.1 s between two requests', async () => {
  const twice = async (name: Name) => {
    const one = made(name);
    const started = performance.now();
    await Promise.all([send(one), send(one)]);
    expect(one.sent).toHaveLength(2);
    return performance.now() - started;
  };
  expect(await twice('production')).toBeLessThan(1000);
  expect(await twice('free')).toBeGreaterThan(1000);
});
