import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { buildRequest, type RequestSpec, replayFetch } from './recording.ts';
import { RECORDINGS, recordSynthetic, requests } from './synthetic.ts';

const replay = replayFetch(RECORDINGS);
const fetchNamed = (name: string) => {
  const spec = requests.find((request) => request.name === name) as RequestSpec;
  return replay(buildRequest(spec, 'https://portal.example'));
};
const json = async (name: string) => (await fetchNamed(name)).json();
const rows = async (name: string) =>
  (await json(name)).features.map((feature: { attributes: object }) => feature.attributes);

// The figures below were computed by a separate Python program, not by the generator.
test('the totals are the expected ones', async () => {
  expect(await rows('totals')).toEqual([
    {
      accidents: 240,
      injured_sum: 291,
      response_avg: 2667 / 220,
      response_lowest: 2,
      response_highest: 21.75,
    },
  ]);
});
test('the percentiles are the expected ones', async () => {
  expect(await rows('percentiles')).toEqual([{ response_p50: 12.5, response_p90: 19.75 }]);
});
test('the zones are grouped, in descending order', async () => {
  expect((await rows('by-zone')).map(Object.values)).toEqual([
    ['Z04', 'Indigo', 52, 49],
    ['Z02', 'Cobalt', 47, 64],
    ['Z06', 'Slate', 40, 69],
    ['Z05', 'Ochre', 37, 31],
    ['Z03', 'Émeraude', 35, 37],
    ['Z01', 'Amber', 29, 41],
  ]);
});
test('the pages hold every row once, and only the last one ends the reading', async () => {
  const pages = await Promise.all(['page-1', 'page-2', 'page-3'].map(json));
  expect(pages.map((page) => page.exceededTransferLimit)).toEqual([true, true, undefined]);
  const all = pages.flatMap((page) => page.features.map((f: { attributes: object }) => f.attributes));
  expect(all.map((row) => row.OBJECTID)).toEqual(Array.from({ length: 240 }, (_, i) => i + 1));
  expect(all.reduce((total, row) => total + row.injured, 0)).toBe(291);
  expect(all.filter((row) => row.response_min === null)).toHaveLength(20);
});
test('the other responses are present', async () => {
  expect((await json('layer')).maxRecordCount).toBe(100);
  expect(await rows('distinct')).toHaveLength(6);
  const error = await fetchNamed('error');
  expect([error.status, (await error.json()).error.code]).toEqual([200, 400]);
});
test('the print response leads to a PDF file', async () => {
  const { url } = (await json('print')).results[0].value;
  const response = await replay(url);
  expect(response.headers.get('content-type')).toBe('application/pdf');
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(bytes.subarray(0, 14).toString('latin1')).toBe('%PDF-1.4\n%\xE2\xE3\xCF\xD3');
  const text = bytes.toString('latin1');
  const start = Number(/startxref\n(\d+)/.exec(text)?.[1]);
  expect(text.slice(start, start + 4)).toBe('xref');
});
test('the committed files are exactly what the generator produces', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'corpus-')), 'recordings');
  await recordSynthetic(dir);
  const files = (await readdir(dir)).sort();
  expect(files).toHaveLength(requests.length);
  expect((await readdir(RECORDINGS)).sort()).toEqual(files);
  for (const file of files) {
    expect(await readFile(join(RECORDINGS, file), 'utf8')).toBe(await readFile(join(dir, file), 'utf8'));
  }
});
test('a request without a synthetic reply is named', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'corpus-'));
  await expect(recordSynthetic(dir, [{ name: 'unknown', path: '/x' }])).rejects.toThrow(/^unknown: /);
});
