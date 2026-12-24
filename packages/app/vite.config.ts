import { execFileSync } from 'node:child_process';
import { globSync } from 'node:fs';
import { resolve } from 'node:path';
import { securityHeaders } from '@mapstudio/core';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { compress } from './compress.ts';

const root = import.meta.dirname;

// `included` puts the SDK of the maps in the build, by the choice of who builds it: its rights are not settled (ADR-74).
const resources = process.env.MAP_RESOURCES ?? 'absent';
if (!['absent', 'included'].includes(resources)) throw new Error('MAP_RESOURCES must be absent or included');
const included = resources === 'included';

const holdsSdk = ({ moduleIds }: { moduleIds: string[] }) =>
  moduleIds.some((id) => /[/\\]@arcgis[/\\]/.test(id));

function maps(): Plugin {
  return {
    name: 'maps',
    enforce: 'pre',
    // Served under /sdk, like all of `public`.
    buildStart() {
      if (included)
        execFileSync(process.execPath, [resolve(root, '../../scripts/sdk-assets.mjs'), `${root}/public/sdk`]);
    },
    // Without the maps, their package is an empty module: `'openMap' in module` tells the two apart.
    resolveId: (id) => (!included && id === '@mapstudio/map' ? '\0no-maps' : null),
    load: (id) => (id === '\0no-maps' ? 'export {};' : null),
    // Read by scripts/weights.mjs.
    generateBundle(_options, bundle) {
      const files = Object.values(bundle).filter((file) => file.type === 'chunk' && holdsSdk(file));
      const source = JSON.stringify(files.map(({ fileName }) => fileName));
      this.emitFile({ type: 'asset', fileName: '.vite/sdk.json', source });
    },
  };
}

export default defineConfig(({ mode }) => {
  const testing = mode === 'test';
  return {
    root,
    publicDir: included && 'public',
    plugins: [maps(), react(), { name: 'compress', writeBundle: ({ dir }) => dir && compress(dir) }],
    build: {
      target: 'chrome158',
      // The security policy forbids data: addresses for scripts and fonts.
      assetsInlineLimit: 0,
      // Read by scripts/weights.mjs.
      manifest: true,
      outDir: testing ? 'dist-test' : 'dist',
      rolldownOptions: {
        input: [
          'index.html',
          ...(testing ? globSync('tests/pages/*.html', { cwd: root }) : []),
          // Weighed before a screen asks for it. The first one that does removes this line, and the 0.4 KB that it costs.
          ...(included ? ['../map/src/index.ts'] : []),
        ].map((page) => resolve(root, page)),
        // The minifier removes the notice of each file, which the licence asks to keep.
        output: { postBanner: (chunk) => (holdsSdk(chunk) ? '/* COPYRIGHT Esri - /sdk/LICENSE.md */' : '') },
      },
    },
    preview: { headers: securityHeaders(['https://portal.example/portal']) },
  };
});
