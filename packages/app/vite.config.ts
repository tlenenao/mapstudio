import { execFileSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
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

const holds = (packages: RegExp, { moduleIds }: { moduleIds: string[] }) =>
  moduleIds.some((id) => packages.test(id));
// What is under the licence of Esri, and amCharts, which comes with it.
const ESRI = /[/\\](@arcgis|@esri[/\\]calcite-components)[/\\]/;
const AMCHARTS = /[/\\]@amcharts[/\\]/;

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
      const files = Object.values(bundle).filter(
        (file) => file.type === 'chunk' && (holds(ESRI, file) || holds(AMCHARTS, file)),
      );
      const source = JSON.stringify(files.map(({ fileName }) => fileName));
      this.emitFile({ type: 'asset', fileName: '.vite/sdk.json', source });
    },
  };
}

// Parts of packages that the application never asks for, and that the build cannot leave out by itself. Whoever asks for
// one is told so at once. The build stops when a file no longer holds what is left out of it, and when it has no such file.
// Only the build leaves them out: `vite dev` and Vitest keep the whole Zod, whose own messages are then in English.
const REFUSE = '{ throw new Error("not in this build"); }';
const refuse = (names: string[]) => names.map((name) => `export function ${name}() ${REFUSE}`).join('\n');
/** The file, with this instead of the one part that `what` finds. */
function instead(source: string, what: RegExp, by: string): string {
  if (source.split(what).length !== 2) throw new Error(`Not once in this version: ${what}`);
  return source.replace(what, () => by);
}
/** This instead of the whole file, which must have the one part that `what` finds. */
const only = (source: string, what: RegExp, by: string): string => instead(source, what, '') && by;
export const UNUSED: [RegExp, (source: string) => string][] = [
  // Zod can also write its schemas in JSON Schema. The first two make a method, for whoever only validates too: that
  // method throws.
  [
    /[/\\]zod[/\\]v4[/\\]core[/\\]to-json-schema\.js$/,
    () =>
      [
        ...['createStandardJSONSchemaMethod', 'createToJSONSchemaMethod'].map(
          (name) => `export const ${name} = () => () => ${REFUSE};`,
        ),
        refuse(['extractDefs', 'finalize', 'handleUnrepresentable', 'initializeContext', 'processSchema']),
      ].join('\n'),
  ],
  [
    /[/\\]zod[/\\]v4[/\\]core[/\\]json-schema-processors\.js$/,
    (source) =>
      refuse([...source.matchAll(/^export (?:const|function) (\w+)/gm)].map(([, name = '']) => name)),
  ],
  // Its messages in English, which no screen shows: the name of the problem is enough.
  [
    /[/\\]zod[/\\]v4[/\\]locales[/\\]en\.js$/,
    (source) =>
      only(
        source,
        /^export default function \(\) \{\s*return \{\s*localeError: error\(\),\s*\};\s*\}/m,
        'export default () => ({ localeError: ({ code }) => code });',
      ),
  ],
  // Its schemas of objects that write their own code. `jitless`, in core, already turns them into the plain ones.
  [
    /[/\\]zod[/\\]v4[/\\]classic[/\\]schemas\.js$/,
    (source) => instead(source, /core\.\$ZodObjectJIT\.init\(/, 'core.$ZodObject.init('),
  ],
  // The history of ProseMirror. TipTap marks its steps after a rule of typing, but the editor of a text has neither.
  [
    /[/\\]prosemirror-history[/\\]dist[/\\]index\.js$/,
    (source) =>
      only(
        source,
        /^function closeHistory\(tr\) \{\s*return tr\.setMeta\(closeHistoryKey, true\);\s*\}/m,
        'export const closeHistory = (change) => change;',
      ),
  ],
  // The rules of typing and of pasting, and the <style> element: the editor of a text turns them off. Its lists are its own.
  [
    /[/\\]@tiptap[/\\]core[/\\]dist[/\\]index\.js$/,
    (source) =>
      [
        ...['inputRulesPlugin', 'pasteRulesPlugin', 'createStyleTag'].map(
          (name) =>
            [new RegExp(`^function ${name}\\([\\s\\S]*?^}`, 'm'), `function ${name}() ${REFUSE}`] as const,
        ),
        [/^const toggleList = [\s\S]*?^};/m, `const toggleList = () => ${REFUSE};`] as const,
        [/^const style = `[^`]*`;/m, 'const style = "";'] as const,
      ].reduce((text, [what, by]) => instead(text, what, by), source),
  ],
];
export function withoutUnused(unused = UNUSED): Plugin {
  const left = new Set(unused);
  return {
    name: 'without-unused',
    enforce: 'pre',
    load(id) {
      const part = unused.find(([file]) => file.test(id));
      if (!part) return null;
      left.delete(part);
      return part[1](readFileSync(id, 'utf8'));
    },
    generateBundle() {
      if (left.size > 0)
        throw new Error(`In no file of this build: ${[...left].map(([file]) => file.source).join(', ')}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const testing = mode === 'test';
  return {
    root,
    // Only the files of the maps are there. Those left by another build must not go into one without the maps.
    publicDir: included && 'public',
    plugins: [
      maps(),
      withoutUnused(),
      react(),
      { name: 'compress', writeBundle: ({ dir }) => dir && compress(dir) },
    ],
    build: {
      target: 'chrome158',
      // The security policy forbids data: addresses for scripts and fonts.
      assetsInlineLimit: 0,
      // Every browser of this age has it.
      modulePreload: { polyfill: false },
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
        // The minifier removes the notice of each file, which both licences ask to keep.
        output: {
          postBanner: (chunk) =>
            [
              holds(ESRI, chunk) && '/* COPYRIGHT Esri - /sdk/LICENSE.md */',
              holds(AMCHARTS, chunk) && '/* amCharts, free amCharts license - /sdk/amcharts5/LICENSE */',
            ]
              .filter(Boolean)
              .join('\n'),
        },
      },
    },
    preview: { headers: securityHeaders(['https://portal.example/portal']) },
    // React Aria speaks 34 languages, the application only one: whatever the browser asks for, it answers in French.
    resolve: {
      alias: [{ find: /(\/intl(?:\/.+)?)\/[a-z]{2}-[A-Z]{2}\.mjs$/, replacement: '$1/fr-FR.mjs' }],
    },
  };
});
