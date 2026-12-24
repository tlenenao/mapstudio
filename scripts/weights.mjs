// Checks the weight of the JavaScript that each screen loads, as sent: in Brotli. 1 KB = 1000 bytes.
// Usage: node scripts/weights.mjs <dist> [--pending <module>]...
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliCompressSync } from 'node:zlib';

const pictograms = 'src/icons/data.json';
// The modules of each screen, with their static imports and the Workers they start. A module loaded on demand counts only if named here.
const budgets = [
  { screen: 'library', limit: 150, modules: ['index.html', 'src/routes/Library.tsx'] },
  {
    screen: 'editor',
    limit: 350,
    modules: [
      ...['index.html', 'src/routes/Editor.tsx', 'src/data/open.ts', 'src/blocks/BlockPanel.tsx'],
      ...['src/blocks/TextEditor.tsx', 'src/export/ExportDialog.tsx'],
    ],
  },
  { screen: 'pictograms', limit: 45, modules: [pictograms] },
