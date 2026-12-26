import type { SvgNode } from '@mapstudio/core';
import { expect, test, vi } from 'vitest';
import { createRequest } from './api.ts';
import { createAssets } from './assets.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const SIZE = { id: ID, width: 30, height: 20 };
const DRAWING: SvgNode = { tag: 'svg', attributes: { viewBox: '0 0 1 1' }, children: [] };
const fresh = (token: string) => ({ token, username: 'demo', expiresAt: 0 });

function answering(...responses: (() => Response)[]) {
  const fetch = vi.fn(async (_path: unknown, _init?: RequestInit) => (responses.shift() as () => Response)());
  const auth = { freshToken: async () => fresh('first'), refresh: async () => fresh('second') };
  return { fetch, assets: createAssets(createRequest({ auth, fetch, tab: ID })) };
}
const file = (type: string, content = 'x') => new Response(content, { headers: { 'Content-Type': type } });

test('an image leaves as its bytes, and again when the token has expired', async () => {
  const { fetch, assets } = answering(
    () => Response.json({ error: 'unauthenticated' }, { status: 401 }),
    () => Response.json(SIZE, { status: 201 }),
  );
  const image = new Blob(['x'], { type: 'image/png' });
  expect(await assets.add(image)).toEqual(SIZE);
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [path, init] of fetch.mock.calls) {
    expect([path, init?.method, init?.body]).toEqual(['/api/assets', 'POST', image]);
    expect(new Headers(init?.headers).get('content-type')).toBe('image/png');
  }
});
test('a drawing leaves as JSON', async () => {
  const { fetch, assets } = answering(() => Response.json(SIZE, { status: 201 }));
  await assets.add(DRAWING);
  const init = fetch.mock.calls[0]?.[1];
  expect(new Headers(init?.headers).get('content-type')).toBe('application/json');
  expect(JSON.parse(String(init?.body))).toEqual(DRAWING);
});
test('what is stored comes back as an image or as a drawing', async () => {
  const { fetch, assets } = answering(
    () => file('image/jpeg'),
    () => file('application/json; charset=utf-8', JSON.stringify(DRAWING)),
  );
  const image = await assets.read(ID);
  expect(image).toBeInstanceOf(Blob);
  expect((image as Blob).type).toBe('image/jpeg');
  expect(fetch.mock.calls[0]?.[0]).toBe(`/api/assets/${ID}`);
  expect(await assets.read(ID)).toEqual(DRAWING);
});
test('the image of someone else is read through the infographic that shows it', async () => {
  const missing = () => Response.json({ error: 'not-found' }, { status: 404 });
  const { fetch, assets } = answering(missing, () => file('image/png'), missing);
  expect(await assets.read(ID, 'shared')).toBeInstanceOf(Blob);
  expect(fetch.mock.calls.map(([path]) => path)).toEqual([
    `/api/assets/${ID}`,
    `/api/definitions/shared/assets/${ID}`,
  ]);
  await expect(assets.read(ID)).rejects.toMatchObject({ code: 'not-found' });
  expect(fetch).toHaveBeenCalledTimes(3);
});
test.each([
  ['the page of a proxy', () => file('text/html', '<html>')],
  ['an SVG file', () => file('image/svg+xml', '<svg/>')],
  ['an empty image', () => file('image/png', '')],
  ['a drawing with a script', () => Response.json({ ...DRAWING, tag: 'script' })],
  ['a drawing that is not JSON', () => file('application/json', '{')],
])('never gives %s', async (_, response) => {
  await expect(answering(response).assets.read(ID)).rejects.toMatchObject({ code: 'unavailable' });
});
test('an answer of another shape is not from the service', async () => {
  for (const response of [() => file('text/html', '<html>'), () => Response.json({ ...SIZE, id: 1 })])
    await expect(answering(response).assets.add(DRAWING)).rejects.toMatchObject({ code: 'unavailable' });
});
test.each([
  ['unsupported', 400],
  ['too-large', 413],
  ['asset-quota', 409],
  ['asset-count', 409],
])('a refusal says why: %s', async (error, status) => {
  const { assets } = answering(() => Response.json({ error }, { status }));
  await expect(assets.add(new Blob(['x']))).rejects.toMatchObject({ code: error });
});
