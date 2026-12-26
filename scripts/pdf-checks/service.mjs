// A running composition, asked as people ask it: what the checks of the exports and those of an atlas share.
// PORTAL_URL is an address of this machine that the containers reach: a false Portal answers there.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { newDefinition, newMapBlock } from '../../packages/core/src/index.ts';

export const MB = 1024 * 1024;
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
export const composeFile = resolve(import.meta.dirname, '../../deploy/compose.yaml');
export const compose = (...args) => docker('compose', '-f', composeFile, ...args);
export const inside = (service, ...command) => compose('exec', '-T', service, ...command);
const cgroup = (service, file) => inside(service, 'cat', `/sys/fs/cgroup/${file}`);
export const origin = `http://${compose('port', 'server', '21000')}`;
const restarts = (service) =>
  Number(docker('inspect', '--format', '{{.RestartCount}}', compose('ps', '--quiet', service)));

const table = [];
let failed = false;
/** `body` gives the figures, or throws. All the checks run, whatever the others say. */
export async function check(label, limit, body) {
  let [ok, figures] = [true, ''];
  try {
    figures = await body();
  } catch (error) {
    [ok, figures] = [false, error.message];
    failed = true;
  }
  table.push([label, limit, figures, ok ? 'ok' : 'NOT OK']);
  console.log(`${ok ? 'ok' : 'not ok'} - ${label} (${limit}): ${figures}`);
}

// The token says who it is. Other people at each run: the exports of a day are counted.
const run = Date.now();
const portal = createServer(({ headers }, response) =>
  response
    .setHeader('content-type', 'application/json')
    .end(JSON.stringify({ username: `${headers['x-esri-authorization'].slice('Bearer '.length)}-${run}` })),
);
const { hostname, port } = new URL(process.env.PORTAL_URL);
await new Promise((ready, reject) => portal.on('error', reject).listen(Number(port), hostname, ready));

export async function post(who, path, body, type = 'application/json') {
  const headers = { 'x-esri-authorization': `Bearer ${who}`, 'content-type': type };
  const start = performance.now();
  // More than the service gives an export: it answers first.
  const signal = AbortSignal.timeout(120_000);
  const response = await fetch(`${origin}/api${path}`, { method: 'POST', headers, body, signal });
  const file = Buffer.from(await response.arrayBuffer());
  assert.ok(response.ok, `HTTP ${response.status}: ${file.toString('utf8', 0, 300)}`);
  const warnings = response.headers.get('x-export-warnings');
  return { file, warnings, seconds: (performance.now() - start) / 1000 };
}
// One export at a time for each person: two at once are those of two people.
// The others share the rest: 30 exports a day are for one person.
// A file shows only the maps of its infographic, four at most in each page: one infographic for each person and set of maps.
const ids = {};
async function idFor(who, document) {
  const maps = document.pages.map(({ blocks }) =>
    blocks.filter(({ content }) => content.kind === 'map').map(({ id }) => id),
  );
  const key = JSON.stringify([who, maps]);
  if (!ids[key]) {
    const pages = maps.map((all, i) => ({
      id: `page-${i + 1}`,
      blocks: all.map((id, order) => newMapBlock(id, { mode: 'grid', slot: 'main', order, span: null })),
    }));
    const definition = { ...newDefinition('page-1'), pages };
    const { file } = await post(who, '/definitions', JSON.stringify({ definition, layout: null }));
    ids[key] = JSON.parse(file).id;
  }
  return ids[key];
}
// Their files are drawn here, by no print service: what they were printed from has no layer.
const template = JSON.stringify({ mapOptions: {}, operationalLayers: [] });
const printsOf = ({ pages }) =>
  pages.flatMap(({ blocks }) =>
    blocks.filter(({ content }) => content.kind === 'map').map(({ id }) => ({ block: id, template })),
  );
export async function exportOf(document, output, who = 'first') {
  const path = `/definitions/${await idFor(who, document)}/exports`;
  return post(who, path, JSON.stringify({ output, document, prints: printsOf(document) }));
}
export const twoAtOnce = (document, output, people = ['first', 'second']) =>
  Promise.all(people.map((who) => exportOf(document, output, who)));
// Since the start of the container. As the kernel counts for the limit: files read are in it too.
export const peakOf = (service) => {
  assert.match(cgroup(service, 'memory.events'), /^oom_kill 0$/m);
  assert.equal(restarts(service), 0);
  return Number(cgroup(service, 'memory.peak')) / MB;
};
/** The table of the checks, and the code of the program. */
export function finish(folder) {
  portal.close();
  const lines = [['Check', 'Limit', 'Figures', 'Result'], ['---', '---', '---', '---'], ...table];
  const row = (cells) => `| ${cells.map((cell) => cell.replace(/[|\n]/g, ' ')).join(' | ')} |\n`;
  writeFileSync(resolve(folder, 'summary.md'), lines.map(row).join(''));
  process.exitCode = failed ? 1 : 0;
}
