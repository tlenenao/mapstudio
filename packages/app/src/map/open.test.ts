import { beforeEach, expect, test, vi } from 'vitest';
import type { MapSession } from './open.ts';

const setups: unknown[] = [];
const session = {
  auth: { subscribe: () => () => {} },
  portalUrl: 'https://portal.example/portal',
  settings: { trustedUrls: ['https://layers.example/server'], publicUrls: ['https://open.example'] },
} as unknown as MapSession;
const canvas = (context: object | null) =>
  class {
    getContext = () => context;
  };
const load = async () => (await import('./open.ts')).mapsOf(session, () => {});
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('OffscreenCanvas', canvas({}));
  setups.length = 0;
});

test('the maps start with the session, and the files of the application', async () => {
  const startMaps = async (setup: unknown) => void setups.push(setup);
  vi.doMock('@mapstudio/map', () => ({ openMap: () => {}, startMaps }));
  await load();
  expect(setups).toMatchObject([
    { ...{ auth: session.auth, portalUrl: session.portalUrl, assetsUrl: '/sdk/', fontsUrl: '/glyphs/' } },
  ]);
  expect(setups).toMatchObject([session.settings]);
});
test('a browser without WebGL does not even ask for the maps', async () => {
  vi.stubGlobal('OffscreenCanvas', canvas(null));
  const asked = vi.fn(() => ({}));
  vi.doMock('@mapstudio/map', asked);
  await expect(load()).rejects.toMatchObject({ code: 'no-webgl' });
  expect(asked).not.toHaveBeenCalled();
});
test('a build without the maps says so', async () => {
  vi.doMock('@mapstudio/map', () => ({ default: null }));
  await expect(load()).rejects.toMatchObject({ code: 'absent' });
});
test('a file that does not come is one that is missing', async () => {
  vi.doMock('@mapstudio/map', () => {
    throw new Error('404 https://app.example/?token=x');
  });
  const error = await load().catch((error: unknown) => error);
  expect(error).toMatchObject({ code: 'sdk-missing' });
  expect(String(error)).not.toContain('token');
});
