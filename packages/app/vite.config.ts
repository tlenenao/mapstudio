import { globSync } from 'node:fs';
import { resolve } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { securityHeaders } from '@mapstudio/core';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { compress } from './compress.ts';

const root = import.meta.dirname;
// Temporary: removed before the merge.
const measure = {
  name: 'measure',
  generateBundle(_: unknown, bundle: Record<string, any>) {
    const of = (id: string) =>
      /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1] ??
      /packages\/[^/]+(\/src\/[^/]+)?/.exec(id)?.[0] ??
      id;
    for (const chunk of Object.values(bundle)) {
      if (chunk.type !== 'chunk') continue;
      const size = (text: string) => brotliCompressSync(text).length;
      console.log(`CHUNK ${size(chunk.code)} ${chunk.fileName} <- ${chunk.imports.join(' ')}`);
      const groups: Record<string, string> = {};
      for (const [id, { code }] of Object.entries<any>(chunk.modules))
        groups[of(id)] = (groups[of(id)] ?? '') + (code ?? '');
      const lines = Object.entries(groups).map(([name, code]) => [size(code), code.length, name] as const);
      for (const [b, raw, name] of lines.sort((a, z) => z[0] - a[0]).slice(0, 25))
        console.log(`   ${b} ${raw} ${name}`);
    }
  },
};

export default defineConfig(({ mode }) => {
  const testing = mode === 'test';
  return {
    root,
    plugins: [react(), measure, { name: 'compress', writeBundle: ({ dir }) => dir && compress(dir) }],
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
