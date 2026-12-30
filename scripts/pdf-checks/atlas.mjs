// The volume of an atlas, on a running composition: one export for each page, then the joinings, as the long job does.
//   PORTAL_URL=http://172.17.0.1:21069/portal node scripts/pdf-checks/atlas.mjs <folder for the files>
// Two atlases: 100 pages whose maps take 15 s each to print, and 300 pages that are too heavy for one file.
// The long job itself, its database and its data are tested in packages/app/tests/chain: it does not print maps yet.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { MAX_JOINED_BYTES, MAX_PARTS } from '../../packages/render/src/join.ts';
import { readReferences } from './fixtures.mjs';
import { checkJoined } from './join.mjs';
import { heavyMap, withDrawings, withMaps } from './overlay.mjs';
import { check, composeFile, exportOf, finish, MB, peakOf } from './service.mjs';
import { readPages } from './tags.mjs';
import { validate } from './verapdf.mjs';

// How many maps are printed at once. An assumption: no real print service was measured.
const PRINTS = 2;
// Of the 30 exports a day of a person.
const EACH = 25;

// Run in the container of the service, the only one that reaches the renderer. Nothing is held there.
const RELAY = `
  import { Readable } from 'node:stream';
  import { pipeline } from 'node:stream/promises';
  const headers = JSON.parse(process.argv[1]);
  const body = Readable.toWeb(process.stdin);
  const response = await fetch('http://render:21001/join', { method: 'POST', headers, body, duplex: 'half' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  await pipeline(response.body, process.stdout);
`;
async function join(parts, title) {
  const headers = {
    'content-type': 'application/octet-stream',
    'content-length': `${sizeOf(parts)}`,
    'x-lengths': parts.map(({ length }) => length).join(),
    'x-title': Buffer.from(title).toString('base64url'),
  };
  const inside = ['node', '--input-type=module', '-e', RELAY, JSON.stringify(headers)];
  const child = spawn('docker', ['compose', '-f', composeFile, 'exec', '-T', 'server', ...inside], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
  // Stopped, it reads no more: its code says it.
  child.stdin.on('error', () => {});
  child.stdin.end(Buffer.concat(parts));
  const [file, code] = await Promise.all([buffer(child.stdout), closed]);
  assert.equal(code, 0, 'the renderer did not join');
  return file;
}
const sizeOf = (files) => files.reduce((sum, { length }) => sum + length, 0);
/** In their order, as few groups as the renderer takes. */
function grouped(files, lot) {
  const groups = [];
  for (const file of files) {
    const last = groups.at(-1);
    if (last && last.length < lot && sizeOf(last) + file.length <= MAX_JOINED_BYTES) last.push(file);
    else groups.push([file]);
  }
  return groups;
}
/** One file, or as many as their weight asks. */
async function joinAll(files, lot) {
  for (let parts = files; ; ) {
    const groups = grouped(parts, lot);
    // Nothing gets shorter: two of them are already too heavy together.
    if (groups.length === parts.length) return parts;
    parts = [];
    for (const group of groups) parts.push(group.length > 1 ? await join(group, 'Atlas') : group[0]);
  }
}

/** The page of an entity: its own name, and its own map if a weight is given, so that no two pages share it. */
async function pageOf(document, i, mapPoints) {
  const own = structuredClone(document);
  const { content } = own.pages[0].blocks.find(({ id }) => id === 'subtitle');
  content.paragraphs[0].lines[0].runs = [{ text: `Zone ${i + 1}` }];
  return withDrawings(mapPoints ? await withMaps(own, ({ rect }) => heavyMap(rect, mapPoints, true)) : own);
}
/**
 * Makes an atlas of `count` pages from `page`, and gives its figures. `mapPoints`: of the picture in the map of each
 * page, three bytes each, which nothing packs. `printMs`: how long the map of a page takes, on the real clock.
 * `lot`: how many files are joined at once. `limit`: in seconds, checks included. A duration over its limit is said, and
 * fails with `BUDGETS_BLOCKING=1` only, on a machine of our own (ADR-62). A page or a memory that is wrong always fails.
 */
export async function checkAtlas(
  { page, count, output, folder, limit },
  { lot = MAX_PARTS, mapPoints = 0, printMs = 0, volumes = 1 } = {},
) {
  const start = performance.now();
  const load = () => loadavg()[0].toFixed(0);
  const before = load();
  const seconds = () => (performance.now() - start) / 1000;
  const printed = Array.from({ length: count }, () => Promise.withResolvers());
  const queue = printed.values();
  const print = async () => {
    for (const { resolve } of queue) resolve(await sleep(printMs));
  };
  for (let i = 0; i < PRINTS; i++) void print();

  const files = [];
  let exporting = 0;
  let beside;
  for (let i = 0; i < count; i++) {
    await printed[i].promise;
    // Another person exports a page in the middle.
    if (i === count / 2) beside = exportOf(page, 'pdf', 'beside');
    const document = await pageOf(page, i, mapPoints);
    const one = await exportOf(document, output, `atlas-${count}-${Math.floor(i / EACH)}`);
    files.push(one.file);
    exporting += one.seconds;
  }
  const made = seconds();
  const joined = await joinAll(files, lot);
  const whole = seconds();
  const [server, render] = ['server', 'render'].map((service) => Math.round(peakOf(service)));
  const other = (await beside).seconds;
  const names = joined.map((file, i) => {
    const name = resolve(folder, `atlas-${count}${joined.length > 1 ? `-${i + 1}` : ''}.pdf`);
    writeFileSync(name, file);
    return name;
  });
  const figures = [
    `${whole.toFixed(0)} s, with ${exporting.toFixed(0)} s to export and ${(whole - made).toFixed(0)} s to join`,
    `service ${server} MB, renderer ${render} MB`,
    `files of ${joined.map(({ length }) => (length / MB).toFixed(1)).join(' and ')} MB`,
    `another export in ${other.toFixed(1)} s`,
  ].join('; ');
  assert.ok(server < 300 && render < 1536, figures);
  assert.equal(joined.length, volumes, figures);
  // Every page is there, in its order, with its words.
  let at = 0;
  for (const file of joined) {
    const pages = (await readPages(file)).length;
    await checkJoined(file, files.slice(at, at + pages));
    at += pages;
  }
  assert.equal(at, count, 'some pages are missing');
  if (output === 'pdf-accessible')
    for (const flavour of ['ua1', '2u'])
      for (const { broken } of validate(names, flavour)) assert.deepEqual(broken, []);
  const isOver = seconds() > limit || other > 15;
  const all = `${figures}; ${seconds().toFixed(0)} s with the checks; load of the machine ${before} then ${load()}`;
  assert.ok(!isOver || process.env.BUDGETS_BLOCKING !== '1', `OVER: ${all}`);
  return isOver ? `OVER: ${all}` : all;
}

if (import.meta.main) {
  const folder = resolve(process.argv[2] ?? 'pdf-checks');
  mkdirSync(folder, { recursive: true });
  const browser = await chromium.launch();
  try {
    const { references } = await readReferences(browser, 21068, { seed: 4, count: 1 });
    const page = references.a4;
    // Half a megabyte for each map: as a picture in the file of a print service.
    const mapPoints = 160_000;
    const hundred = { page, count: 100, output: 'pdf', folder, limit: 15 * 60 };
    await check('an atlas of 100 pages, 15 s for each map', '15 min, 300 and 1536 MB', () =>
      checkAtlas(hundred, { mapPoints, printMs: 15_000 }),
    );
    // Too heavy for one file.
    await check('an atlas of 300 pages', '3 files, 300 and 1536 MB', () =>
      checkAtlas({ ...hundred, count: 300, limit: 60 * 60 }, { mapPoints, volumes: 3 }),
    );
  } finally {
    await browser.close();
    finish(folder);
  }
}
