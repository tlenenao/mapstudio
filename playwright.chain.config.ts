import { defineConfig } from '@playwright/test';
import { APP_PORT, RENDER_PORT } from './packages/app/tests/chain/world.ts';

// The whole chain of the long jobs: the application, the service with its database, the renderer with its Chromium.
// Only the Portal is simulated. It needs TEST_DATABASE_URL, thus a machine of its own in CI.
export default defineConfig({
  testDir: 'packages/app/tests/chain',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  // One service at a time, on one port.
  workers: 1,
  timeout: 120_000,
  use: {
    browserName: 'chromium',
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    locale: 'fr-FR',
    timezoneId: 'Europe/Berlin',
    serviceWorkers: 'block',
    actionTimeout: 15_000,
    launchOptions: {
      args: [
        '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
        // For the maps: no graphics card on the machines of the tests.
        ...['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      ],
    },
  },
  webServer: {
    // The application, then the renderer that opens it.
    command: 'vite build packages/app && exec node packages/render/src/main.ts',
    // With the SDK of the maps, for this machine only.
    env: { PORT: `${RENDER_PORT}`, MAP_RESOURCES: 'included' },
    url: `http://127.0.0.1:${RENDER_PORT}/health`,
    timeout: 180_000,
  },
});
