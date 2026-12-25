import { afterEach, expect, test, vi } from 'vitest';
import { buildRender } from './app.ts';

// The service itself is neither made nor started.
vi.mock('./app.ts', () => ({
  buildRender: vi.fn(() => ({ listen: async () => {}, close: async () => {} })),
}));
afterEach(() => vi.unstubAllEnvs());

test.each([
  ['/etc/mapstudio/printer.icc', '/etc/mapstudio/printer.icc'],
  // As the composition gives it when it is not set.
  ['', undefined],
])('gives the profile of the deployment to the renderer: %j', async (value, expected) => {
  vi.stubEnv('PRINTER_ICC_FILE', value);
  vi.resetModules();
  const once = vi.spyOn(process, 'once').mockReturnThis();
  await import('./main.ts');
  once.mockRestore();
  expect(vi.mocked(buildRender).mock.lastCall?.[3]).toBe(expected);
});
