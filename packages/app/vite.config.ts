import { globSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { securityHeaders } from '@mapstudio/core';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const root = import.meta.dirname;

export default defineConfig(({ mode }) => {
  const testing = mode === 'test';
  return {
    root,
    plugins: [
      react(),
      {
        name: 'content',
        generateBundle(
          _: unknown,
          bundle: Record<string, { type: string; modules?: Record<string, { code: string | null }> }>,
        ) {
          for (const [file, chunk] of Object.entries(bundle)) {
            if (!file.includes('index-') || !chunk.modules) continue;
            const groups = new Map<string, string>();
            for (const [id, { code }] of Object.entries(chunk.modules)) {
              const name =
                /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ?? id.replace(/.*packages\//, '');
              groups.set(name, (groups.get(name) ?? '') + (code ?? ''));
            }
            for (const [name, code] of groups)
              console.log('CONTENT', gzipSync(code).length, code.length, name);
          }
        },
      },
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
