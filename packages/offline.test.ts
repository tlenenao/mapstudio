import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';

test.each([
  'https://portal.invalid/x',
  new URL('http://portal.invalid'),
  new Request('https://localhost.portal.invalid'),
])('a test cannot fetch %s', async (input) => {
  await expect(fetch(input)).rejects.toThrow(/tests must stay offline/);
});
test('a test can fetch a server of this machine, or inline data', async () => {
  const server = createServer((_, response) => response.end('here')).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe('here');
  server.close();
  expect(await (await fetch('data:,inline')).text()).toBe('inline');
});
