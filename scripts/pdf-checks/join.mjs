// Joins accessible files as an atlas does, lots of ten pages then one file, and compares each page with its own:
//   node scripts/pdf-checks/join.mjs <file to write> <pages> a4.pdf maps.pdf …
// veraPDF accepts a file whose tags were lost at the joining: only this comparison sees it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { buffer } from 'node:stream/consumers';
import { joinPdfs, MAX_JOINED_BYTES, MAX_PARTS } from '../../packages/render/src/join.ts';
import { loadPdf } from '../../packages/render/src/pdf.ts';
import { outlineOf, readPages } from './tags.mjs';

const LOT = 10;
const told = async (file) => (await readPages(file)).map(outlineOf);

/** Each page of `joined` has the words, tags and alternatives of the page of `parts` that it comes from, in order. */
export async function checkJoined(joined, parts) {
  // One reading for a file that comes back.
  const known = new Map();
  for (const part of new Set(parts)) known.set(part, await told(part));
  const expected = parts.flatMap((part) => known.get(part));
  const found = await told(joined);
  assert.equal(found.length, expected.length, 'some pages are missing, or there twice');
  found.forEach((page, i) => {
    assert.equal(page, expected[i], `page ${i + 1} does not have the words and the tags of its file`);
  });
  return found.length;
}

/** As many parts as a joining takes, and as heavy: ten pages in each, with noise that nothing packs or shares. */
export async function heaviestParts(files) {
  const parts = [];
  for (let k = 0; k < MAX_PARTS; k++) {
    const lot = Array.from({ length: LOT }, (_, i) => files[(k + i) % files.length]);
    const pdf = await loadPdf(await joinPdfs(lot, `Lot ${k + 1}`));
    const written = (await pdf.save()).length;
    // What the object of the noise adds stays under 1000 bytes.
    const noise = randomBytes(Math.floor(MAX_JOINED_BYTES / MAX_PARTS) - written - 1000);
    const image = {
      Type: 'XObject',
      Subtype: 'Image',
      Height: 1,
      BitsPerComponent: 8,
      ColorSpace: 'DeviceGray',
    };
    const ref = pdf.context.register(pdf.context.stream(noise, { ...image, Width: noise.length }));
    pdf.getPage(0).node.setXObject(pdf.context.obj('Noise'), ref);
    parts.push(await pdf.save());
  }
  return parts;
}

// Run in the container of the renderer, beside its own process: a little more than the renderer would take itself.
const INSIDE = `
  import { joinFiles } from '/app/packages/render/src/join.ts';
  const parts = process.argv.slice(1).map((size) => new Uint8Array(Number(size)));
  let [part, at] = [0, 0];
  for await (let chunk of process.stdin)
    while (chunk.length > 0) {
      const some = chunk.subarray(0, parts[part].length - at);
      parts[part].set(some, at);
      at += some.length;
      chunk = chunk.subarray(some.length);
      if (at === parts[part].length) [part, at] = [part + 1, 0];
    }
  const make = (file) => file({ signal: AbortSignal.timeout(60_000) });
  const lengths = parts.map(({ length }) => length);
  console.log((await joinFiles({ make }, lengths, async () => parts, 'Atlas')).length);
`;
/** `exec`: the command that runs another one in the container. Gives the size of the file made. */
export async function joinInside(exec, parts) {
  const [command, ...args] = [...exec, 'node', '-e', INSIDE];
  const child = spawn(command, [...args, ...parts.map(({ length }) => `${length}`)], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const closed = new Promise((resolve, reject) => child.once('error', reject).once('close', resolve));
  // Killed, it reads no more: its code says it.
  child.stdin.on('error', () => {});
  child.stdin.end(Buffer.concat(parts));
  const [told, code] = await Promise.all([buffer(child.stdout), closed]);
  assert.equal(code, 0, `the joining stopped with ${code}`);
  return Number(told);
}
/** Joins again and again, one file at a time, until `work` ends: whatever moment is its heaviest, a joining meets it. */
export async function joinDuring(exec, parts, work) {
  let done = false;
  const ended = work.finally(() => {
    done = true;
  });
  const sizes = [];
  const joinings = async () => {
    do sizes.push(await joinInside(exec, parts));
    while (!done);
  };
  const [result] = await Promise.all([ended, joinings()]);
  return { result, sizes };
}

if (import.meta.main) {
  const [output, count, ...names] = process.argv.slice(2);
  assert.ok(output && Number(count) > 0 && names.length > 1, 'give a file to write, a number and two files');
  const files = names.map((name) => readFileSync(name));
  const parts = Array.from({ length: Number(count) }, (_, i) => files[i % files.length]);
  const lots = [];
  for (let i = 0; i < parts.length; i += LOT)
    lots.push(await joinPdfs(parts.slice(i, i + LOT), `Lot ${i / LOT + 1}`));
  const joined = await joinPdfs(lots, 'Atlas');
  const pages = await checkJoined(joined, parts);
  assert.equal(pages, parts.length, 'a file to join has several pages');
  writeFileSync(output, joined);
  console.log(`ok - ${output}: ${pages} pages, each with its words and its tags`);
}
