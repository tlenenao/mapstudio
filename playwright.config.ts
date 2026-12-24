import { defineConfig } from '@playwright/test';

// Ten ports per lane, so that two worktrees can test at the same time.
const port = 21000 + 10 * Number(process.env.LANE ?? 0);
const vite = (command: string) => `vite ${command} packages/app --mode test`;

export default defineConfig({
  testDir: 'packages/app/tests',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  // The development machine is shared; CI runners are not.
  ...(process.env.CI ? {} : { workers: 1 }),
  use: {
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
  // The built application under the production headers: the development server would hide blocked styles.
  webServer: {
    command: `${vite('build')} && ${vite('preview')} --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
  },
});
