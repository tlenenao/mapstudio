import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.test.{ts,tsx}'],
    setupFiles: ['./scripts/offline.mjs'],
    // The development machine is shared; CI runners are not.
    ...(process.env.CI ? {} : { maxWorkers: 2 }),
  },
});
