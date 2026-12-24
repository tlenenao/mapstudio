import { globSync } from 'node:fs';
import { resolve } from 'node:path';
import { securityHeaders } from '@mapstudio/core';
import optimizeLocales from '@react-aria/optimize-locales-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { compress } from './compress.ts';

const root = import.meta.dirname;

export default defineConfig(({ mode }) => {
  const testing = mode === 'test';
  return {
    root,
    plugins: [
      react(),
      // The messages of React Aria. Without English, its fallback, a page with a list stays empty in a German browser.
      optimizeLocales.vite({ locales: ['fr-FR', 'en-US'] }),
      { name: 'compress', writeBundle: ({ dir }) => dir && compress(dir) },
    ],
    build: {
      target: 'chrome158',
      // The security policy forbids data: addresses for scripts and fonts.
      assetsInlineLimit: 0,
      // Read by scripts/weights.mjs.
      manifest: true,
      outDir: testing ? 'dist-test' : 'dist',
      rolldownOptions: {
        input: ['index.html', ...(testing ? globSync('tests/pages/*.html', { cwd: root }) : [])].map((page) =>
          resolve(root, page),
        ),
      },
    },
    preview: { headers: securityHeaders(['https://portal.example/portal']) },
  };
});
