// Measures a model with the evaluation cases of the assistant: deploy/README.md. Plain JavaScript, so that a Node too old
// to read TypeScript says so.
import { readFileSync } from 'node:fs';

const wanted = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim();
const { node } = process.versions;
if (Number.parseInt(node, 10) < Number.parseInt(wanted, 10)) {
  console.log(`Commande refusée : elle demande Node ${wanted}, et celui-ci est ${node}.`);
  process.exitCode = 3;
} else {
  const { main } = await import('../packages/server/src/assistant/testing/run.ts');
  process.exitCode = await main(process.argv.slice(2));
}
