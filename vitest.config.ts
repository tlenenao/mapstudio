import { defineConfig } from 'vitest/config';
import { UNUSED, withoutUnused } from './packages/app/unused.ts';

const TESTS = '*.test.{ts,tsx}';
// What the application is built from.
const BUILT = 'packages/{app,auth,core,data,map,ui}/**/';

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        // As in the build: who asks for a part that it leaves out is told by these tests too. They keep the messages of
        // Zod, and its JSON Schema.
        plugins: [withoutUnused(UNUSED.filter(([file]) => !/locales|json-schema/.test(file.source)))],
        test: {
          name: 'application',
          include: [BUILT + TESTS],
          server: { deps: { inline: [/[/\\](zod|@tiptap|prosemirror-[a-z]+|@tanstack|@esri)[/\\]/] } },
        },
      },
      // The service has the whole packages.
      {
        extends: true,
        test: {
          name: 'service',
          include: [`packages/**/${TESTS}`],
          exclude: ['**/node_modules/**', BUILT + TESTS],
        },
      },
    ],
    setupFiles: ['./scripts/offline.mjs'],
    // The exhaustive tests took 5 s, the default limit, on a slow CI runner. Those on speed have their own limits.
    testTimeout: 15_000,
    // The development machine is shared; CI runners are not.
    ...(process.env.CI ? {} : { maxWorkers: 2 }),
    coverage: {
      provider: 'v8',
      include: ['packages/{core,data,render}/src/**/*.ts'],
      // These two need a real Chromium: scripts/smoke.mjs runs them.
      exclude: ['**/*.test.ts', '**/testing/**', '**/*.d.ts', 'packages/render/src/{main,chromium}.ts'],
      thresholds: {
        'packages/render/src/**': { statements: 90, branches: 90, functions: 90, lines: 90 },
        'packages/core/src/**': { statements: 90, branches: 90, functions: 90, lines: 90 },
        'packages/data/src/**': { statements: 90, branches: 90, functions: 90, lines: 90 },
      },
    },
  },
});
