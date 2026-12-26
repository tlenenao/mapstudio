// Measures a model with the evaluation cases of the assistant: deploy/README.md. Plain JavaScript, so that a Node too old
// to read TypeScript says so.
import { readFileSync } from 'node:fs';

const wanted = readFileSync(new URL('../.nvmrc', import.meta.url), 'utf8').trim();
const { node } = process.versions;
if (Number.parseInt(node, 10) < Number.parseInt(wanted, 10)) {
  console.log(`Commande refusée : elle demande Node ${wanted}, et celui-ci est ${node}.`);
  process.exitCode = 3;
} else {
  const command = await import('../packages/server/src/assistant/testing/run.ts').catch((error) => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    console.log(
      'Commande refusée : les dépendances manquent. Lancer d’abord pnpm install --frozen-lockfile.',
    );
    return null;
  });
  process.exitCode = command ? await command.main(process.argv.slice(2)) : 3;
}
