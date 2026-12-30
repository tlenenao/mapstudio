import { defineConfig } from '@playwright/test';

// Ten ports per lane, so that two worktrees can test at the same time.
const port = 21000 + 10 * Number(process.env.LANE ?? 0);
// The built application under the production headers: the development server would hide blocked styles.
const serve = (port: number, mode = '', env = '') => ({
  command: `${env}vite build packages/app${mode} && vite preview packages/app${mode} --host 127.0.0.1 --port ${port} --strictPort`,
  url: `http://127.0.0.1:${port}`,
});

const SPEED = ['**/*-performance.spec.ts', '**/map-restyle.spec.ts'];
// Without a graphics card, a map takes half the time of all the tests: CI shares them out apart.
const MAPS = ['map-*', 'maps-exit', 'nightly-maps', 'create-map', 'print-preview'].map(
  (name) => `**/${name}.spec.ts`,
);

export default defineConfig({
  testDir: 'packages/app/tests',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  // The development machine is shared; CI runners are not.
  ...(process.env.CI ? {} : { workers: 1 }),
  use: {
    screenshot: 'only-on-failure',
    browserName: 'chromium',
    baseURL: `http://127.0.0.1:${port}`,
    locale: 'fr-FR',
    timezoneId: 'Europe/Berlin',
    // The guard of fixtures.ts does not see the requests of a service worker.
    serviceWorkers: 'block',
    actionTimeout: 5000,
    // A second barrier behind the guard: no other host has an address.
    launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] },
  },
  projects: [
    { name: 'parts', testIgnore: ['**/scenarios/**', '**/chain/**', ...SPEED, ...MAPS] },
    { name: 'maps', testMatch: MAPS, testIgnore: SPEED },
    // A test beside it would be measured too: CI runs it on its own machine.
    { name: 'speed', testMatch: SPEED },
    // The whole application, as it is delivered: the other build also holds the pages of the tests.
    {
      name: 'scenarios',
      testMatch: '**/scenarios/**/*.spec.ts',
      use: { baseURL: `http://127.0.0.1:${port + 1}` },
    },
  ],
  webServer: [
    // Only the pages of the tests hold the maps, whatever the application is delivered with.
    serve(port, ' --mode test', 'MAP_RESOURCES=included '),
    serve(port + 1),
  ],
});
