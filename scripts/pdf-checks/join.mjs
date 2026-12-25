// Joins accessible files as an atlas does, lots of ten pages then one file, and compares each page with its own:
//   node scripts/pdf-checks/join.mjs <file to write> <pages> a4.pdf maps.pdf …
// veraPDF accepts a file whose tags were lost at the joining: only this comparison sees it.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { joinPdfs } from '../../packages/render/src/join.ts';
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
