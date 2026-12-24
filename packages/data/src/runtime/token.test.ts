import { expect, test, vi } from 'vitest';
import { createTokenGate, type TokenSource } from './token.ts';

const trusted = [
  'https://portal.example/portal',
  'https://portal.example/server/',
  'https://gis.example:6443',
];
const source = (changes: Partial<TokenSource> = {}): TokenSource => ({
  freshToken: async () => ({ token: 'secret-1' }),
  refresh: async () => ({ token: 'secret-2' }),
  ...changes,
});

test.each([
  'https://portal.example/server/rest/services/A/MapServer/0',
  'https://portal.example/server/rest/services/A/MapServer/0/query',
  'https://portal.example/portal',
  'https://PORTAL.example:443/portal/sharing',
  'https://gis.example:6443/arcgis/rest',
])('a trusted server gets the token: %s', async (url) => {
  expect(await createTokenGate(source(), trusted).getToken(url)).toBe('secret-1');
});
test.each([
  'https://portal.example.evil.example/portal',
  'https://portal.example@evil.example/portal',
  'https://evil.example/https://portal.example/portal',
  'http://portal.example/portal',
  'https://portal.example:8443/portal',
  // A longer name, not a path below.
  'https://portal.example/portal-test/rest',
  'https://portal.example/other/rest',
  'https://portal.example/portal/../other/rest',
  'https://portal.example/portal/%2e%2e/other/rest',
  // Decoded by some servers after the check.
  'https://portal.example/portal/..%2fother/rest',
  'https://portal.example/portal/..%5Cother/rest',
  'https://portal.example/Portal',
  'https://gis.example/arcgis',
  'not an address',
])('no other server gets it, nor is it even asked for: %s', async (url) => {
  const freshToken = vi.fn(source().freshToken);
  expect(await createTokenGate(source({ freshToken }), trusted).getToken(url)).toBe('');
  expect(freshToken).not.toHaveBeenCalled();
});
test('four requests refused together ask for one new token', async () => {
  const refresh = vi.fn(source().refresh);
  const gate = createTokenGate(source({ refresh }), trusted);
  const all = await Promise.all(Array.from({ length: 4 }, () => gate.refresh('secret-1')));
  expect(all).toEqual(Array(4).fill('secret-2'));
  expect(refresh.mock.calls).toEqual([['secret-1']]);
  // Nothing is kept: a later refusal asks again.
  await gate.refresh('secret-1');
  await gate.refresh('secret-2');
  expect(refresh).toHaveBeenCalledTimes(3);
});
test('without a token there is no request', async () => {
  const lost = async () => {
    throw new Error('auth: secret-1');
  };
  const url = 'https://portal.example/portal';
  const broken = createTokenGate(source({ freshToken: lost, refresh: lost }), trusted);
  await expect(broken.getToken(url)).rejects.toThrow(/^token$/);
  await expect(broken.refresh('secret-1')).rejects.toThrow(/^token$/);
  const empty = createTokenGate(source({ freshToken: async () => ({ token: '' }) }), trusted);
  await expect(empty.getToken(url)).rejects.toThrow(/^token$/);
});
