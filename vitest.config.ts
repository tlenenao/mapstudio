import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.{ts,tsx}'],
    setupFiles: ['./scripts/offline.mjs'],
    // The development machine is shared; CI runners are not.
    ...(process.env.CI ? {} : { maxWorkers: 2 }),
    coverage: {
      provider: 'v8',
      include: ['packages/{core,data}/src/**/*.ts'],
      exclude: ['**/*.test.ts', '**/testing/**', '**/*.d.ts'],
      thresholds: {
        'packages/core/src/**': { statements: 90, branches: 90, functions: 90, lines: 90 },
        'packages/data/src/**': { statements: 90, branches: 90, functions: 90, lines: 90 },
      },
    },
  },
});
