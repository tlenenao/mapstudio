import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { Sheet } from '../src/import/cells.ts';
import { bomb, type Parts, workbook, zip } from './files/zip.ts';
import { expect, test } from './fixtures.ts';
import type { Kit } from './pages/import.ts';

declare const kit: Kit;
const FILES = join(import.meta.dirname, 'files');

const give = (page: Page, content: string | Buffer, name = 'essai.xlsx') =>
  page.getByLabel('Fichier').setInputFiles({ name, mimeType: '', buffer: Buffer.from(content) });
// The result, or the code of the error and its detail.
const read = async (page: Page, content: string | Buffer, name?: string) => {
  await give(page, content, name);
  return page.evaluate(async () => {
    const file = document.querySelector('input')?.files?.[0] as File;
    try {
      return await kit.readFile(file, new AbortController().signal);
    } catch (error) {
      const { code, detail } = error as { code?: string; detail?: string | null };
      return code ? `${code}${detail ? `, ${detail}` : ''}` : `${error}`;
    }
  });
};
const sheetsOf = async (page: Page, parts: Parts) => {
  const found = await read(page, zip(workbook(parts)));
  if (typeof found !== 'object' || found === null || !('sheets' in found)) throw new Error(`${found}`);
  return found.sheets as Sheet[];
};

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/pages/import.html');
  await page.waitForFunction(() => 'kit' in window);
});

test('two ways of writing a workbook give the same values', async ({ page }) => {
  const expected = {
    sheets: [
      {
        name: 'Ateliers',
        rows: [
          ['Atelier', 'Réparations', 'Ouverture', 'Ouvert'],
          ['Été', 1234.5, '2024-01-01', 'VRAI'],
          ['Vélo & roue', 2469, null, null],
        ],
        cut: null,
        ambiguous: [],
        unreadable: 1,
        hidden: { sheet: false, rows: 0, columns: 0 },
        lost: [],
        refused: null,
      },
    ],
    leftOut: 0,
    guessedEncoding: false,
  };
  for (const name of ['shared-strings', 'inline-strings'])
    expect(await read(page, readFileSync(join(FILES, `${name}.xlsx`))), name).toEqual(expected);
});
test('reads a CSV file, named after it', async ({ page }) => {
  expect(await read(page, readFileSync(join(FILES, 'windows-1252.csv')), 'relevé.2024.csv')).toMatchObject({
    sheets: [
      {
        name: 'relevé.2024',
        rows: [
          ['Atelier', 'Réparations', 'Part'],
          ['Été', 1234.5, 12],
          ['Vélo; roue', 12, 8.5],
        ],
      },
    ],
    guessedEncoding: true,
  });
});

test('missing cells, markup, formulas and values out of range', async ({ page }) => {
  const [sheet] = await sheetsOf(page, {
    sheets: {
      a:
        '<row r="2"><c r="A2" t="inlineStr"><is><t>&lt;script&gt;alert(1)&lt;/script&gt;</t></is></c><c r="C2"><v>3</v></c></row>' +
        '<row r="9"><c r="A9" t="str"><f>1+1</f><v>=1+1</v></c><c r="B9"><f>1+1</f></c><c r="C9"><v>1e300</v></c></row>' +
        '<row r="10"><c r="A10" t="d"><v>2024-02-03T10:00:00Z</v></c><c r="B10" t="b"><v>0</v></c><c r="C10" t="s"><v>99</v></c></row>' +
        '<row r="11"><c r="A11" t="inlineStr"><is><r><t>a</t></r><rPh><t>non</t></rPh><r><t>b_x000D_\n_x005F_</t></r></is></c></row>',
    },
    strings: '<si><t>seul</t></si>',
  });
  expect(sheet).toMatchObject({
    rows: [
      ['<script>alert(1)</script>', null, 3],
      ['=1+1', null, null],
      ['2024-02-03', 'FAUX', null],
      ['ab\r\n_', null, null],
    ],
    unreadable: 3,
  });
});
test('dates from 1904, and the day that never was', async ({ page }) => {
  const styles = '<cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs>';
  const days = (...serials: number[]) => ({
    a: serials.map((serial) => `<row><c s="1"><v>${serial}</v></c><c><v>1</v></c></row>`).join(''),
  });
  const [from1904] = await sheetsOf(page, { sheets: days(0, 43830), styles, date1904: true });
  expect(from1904?.rows.map(([date]) => date)).toEqual(['1904-01-01', '2024-01-01']);
  const [from1900] = await sheetsOf(page, { sheets: days(59, 60, 61), styles });
  expect(from1900?.rows.map(([date]) => date)).toEqual(['1900-02-28', null, '1900-03-01']);
  expect(from1900?.unreadable).toBe(1);
});
test('percentages, codes, durations, and what is lost', async ({ page }) => {
  const formats = ['0.0 %', '[h]:mm', '00000', 'dd/mm/yyyy hh:mm', 'General'];
  const styles =
    `<numFmts>${formats.map((code, i) => `<numFmt numFmtId="${200 + i}" formatCode="${code}"/>`).join('')}</numFmts>` +
    `<cellXfs>${formats.map((_, i) => `<xf numFmtId="${200 + i}"/>`).join('')}</cellXfs>`;
  const row = (...values: number[]) =>
    `<row>${values.map((value, style) => `<c s="${style}"><v>${value}</v></c>`).join('')}</row>`;
  const header = `<row>${'<c t="inlineStr"><is><t>a</t></is></c>'.repeat(5)}</row>`;
  const a = header + row(0.07, 1.5, 1234, 45292.5, 1) + row(0.12, 0.25, 75001, 45293, 2 ** 64);
  const [sheet] = await sheetsOf(page, { sheets: { a }, styles });
  expect(sheet).toMatchObject({
    rows: [
      ['a', 'a', 'a', 'a', 'a'],
      [7, 1.5, '01234', '2024-01-01', 1],
      [12, 0.25, '75001', '2024-01-02', 2 ** 64],
    ],
    // Its last digits are not those of the file.
    ambiguous: [4],
    lost: [
      { column: 1, kind: 'duration' },
      { column: 3, kind: 'time' },
    ],
    unreadable: 0,
  });
  // The first row, a year here, may be a header.
  const year = '<row><c s="4"><v>2024</v></c></row>';
  const share = '<row><c s="0"><v>0.07</v></c></row>';
  const ambiguous = async (rows: string) =>
    (await sheetsOf(page, { sheets: { a: rows }, styles }))[0]?.ambiguous;
  expect(await ambiguous(year + share)).toEqual([]);
  expect(await ambiguous(year + share + year)).toEqual([0]);
  // A percentage is no header.
  expect(await ambiguous(share + year)).toEqual([0]);
});
test('beside texts, a percentage keeps its sign', async ({ page }) => {
  const styles = '<cellXfs><xf numFmtId="0"/><xf numFmtId="10"/></cellXfs>';
  const a =
    '<row><c s="1"><v>0.125</v></c></row><row/><row><c t="inlineStr"><is><t>n.d.</t></is></c></row><row><c><v>5</v></c></row>';
  expect(await sheetsOf(page, { sheets: { a }, styles })).toMatchObject([
    { rows: [[12.5], ['n.d.'], [5]], texts: [['12,5 %'], ['n.d.'], [5]], ambiguous: [0] },
  ]);
});
test('a format that is not applied is told', async ({ page }) => {
  const formats = ['00\\-000', '0# ## ## ## ##', '[&lt;1]0%;0'];
  const styles =
    `<numFmts>${formats.map((code, i) => `<numFmt numFmtId="${200 + i}" formatCode="${code}"/>`).join('')}</numFmts>` +
    `<cellXfs>${formats.map((_, i) => `<xf numFmtId="${200 + i}"/>`).join('')}</cellXfs>`;
  const a = '<row><c s="0"><v>1234</v></c><c s="1"><v>612345678</v></c><c s="2"><v>5</v></c></row>';
  expect(await sheetsOf(page, { sheets: { a }, styles })).toMatchObject([
    { rows: [['01234', 612345678, 5]], ambiguous: [1, 2] },
  ]);
});
test('formulas never computed are counted, not taken for empty cells', async ({ page }) => {
  const a = '<row><c><f>1+1</f><v></v></c><c t="str"><f>""</f><v></v></c></row>';
  expect(await sheetsOf(page, { sheets: { a } })).toMatchObject([{ rows: [], unreadable: 1 }]);
});
test('hidden sheets, rows and columns are read and told', async ({ page }) => {
  const a =
    '<row><c><v>1</v></c><c><v>2</v></c><c><v>3</v></c></row><row hidden="1"><c><v>4</v></c></row><row hidden="1"/>';
  const before = '<cols><col min="2" max="16384" hidden="1"/><col min="1" max="1" hidden="0"/></cols>';
  expect(await sheetsOf(page, { sheets: { a, b: a }, before, hidden: ['b'] })).toMatchObject([
    {
      rows: [
        [1, 2, 3],
        [4, null, null],
      ],
      hidden: { sheet: false, rows: 1, columns: 2 },
    },
    {
      rows: [
        [1, 2, 3],
        [4, null, null],
      ],
      hidden: { sheet: true, rows: 1, columns: 2 },
    },
  ]);
});
test('a sheet that is too heavy does not refuse the others', async ({ page }) => {
  const heavy = `<row><c t="str"><v>${'x'.repeat(200_000)}</v></c></row>`;
  const long = `<row><c t="str"><v>${'x'.repeat(40_000)}</v></c></row>`;
  const a = '<row><c><v>1</v></c></row>';
  expect(await sheetsOf(page, { sheets: { heavy, a, long } })).toMatchObject([
    { name: 'heavy', rows: [], refused: 'row' },
    { name: 'a', rows: [[1]], refused: null },
    { name: 'long', rows: [], refused: 'cell' },
  ]);
  expect(await read(page, zip(workbook({ sheets: { heavy } })))).toBe('too-large, row');
});
test('a file that is gone, and a Worker that does not load', async ({ page }, info) => {
  const path = info.outputPath('essai.csv');
  writeFileSync(path, 'a;b\n1;2');
  await page.getByLabel('Fichier').setInputFiles(path);
  rmSync(path);
  const codeOf = () =>
    page.evaluate(() =>
      kit.readFile(document.querySelector('input')?.files?.[0] as File, new AbortController().signal).then(
        () => 'read',
        (error) => error.code,
      ),
    );
  expect(await codeOf()).toBe('unreadable');
  await page.route(/read\.worker/, (route) => route.fulfill({ status: 404, body: '' }));
  expect(await codeOf()).toBe('unavailable');
});
test('502 rows, 21 columns and 21 sheets: the first row may hold the names of the columns', async ({
  page,
}) => {
  const row = `<row>${'<c><v>1</v></c>'.repeat(21)}</row>`;
  const names = Array.from({ length: 21 }, (_, i) => [`f${i}`, i ? row : row.repeat(502)]);
  const found = (await read(page, zip(workbook({ sheets: Object.fromEntries(names) })))) as {
    sheets: Sheet[];
    leftOut: number;
  };
  expect([found.sheets.length, found.leftOut]).toEqual([20, 1]);
  const [first] = found.sheets;
  expect([first?.rows.length, first?.rows[0]?.length, first?.cut]).toEqual([
    501,
    20,
    { rows: 1, columns: 1 },
  ]);
});

const small = () => workbook({ sheets: { a: '<row><c><v>1</v></c></row>' } });
const altered = (name: string, change: (data: string) => string) =>
  zip(small().map((entry) => (entry.name === name ? { ...entry, data: change(`${entry.data}`) } : entry)));
const compound = (stream: string) =>
  Buffer.concat([Buffer.from('d0cf11e0a1b11ae1', 'hex'), Buffer.alloc(600), Buffer.from(stream, 'utf16le')]);
test('tells why a file is refused', async ({ page }) => {
  const sheet = 'xl/worksheets/sheet1.xml';
  const cases: [string, string, Buffer | string][] = [
    ['empty file', 'empty', ''],
    ['empty sheet', 'empty', zip(workbook({ sheets: { a: '' } }))],
    ['cut workbook', 'damaged, archive', zip(small()).subarray(0, 900)],
    ['image', 'not-a-table', Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')],
    ['another kind of archive', 'not-a-table', zip([{ name: 'texte.txt', data: 'a' }])],
    ['text document', 'not-a-table', altered('xl/workbook.xml', () => '<document><body/></document>')],
    ['old workbook', 'old-excel', compound('Workbook')],
    ['protected workbook', 'encrypted', compound('EncryptedPackage')],
    ['old text document', 'not-a-table', compound('WordDocument')],
    [
      'document type',
      'damaged, xml',
      altered(sheet, (data) => data.replace('<worksheet', '<!DOCTYPE a><worksheet')),
    ],
    ['broken XML', 'damaged, xml', altered(sheet, (data) => data.replace('</v>', '</w>'))],
    ['unknown entity', 'damaged, xml', altered(sheet, (data) => data.replace('<v>1', '<v>&x;'))],
    [
      'sheet that is not there',
      'damaged, archive',
      altered('xl/_rels/workbook.xml.rels', (data) => data.replace('sheet1', 'sheet2')),
    ],
    ['5 MB and one byte', 'too-large, file', Buffer.alloc(5_000_001, 'a')],
  ];
  for (const [name, code, content] of cases) expect(await read(page, content), name).toBe(code);
});
test('a huge text repeated in every cell is refused, deep elements too', async ({ page }) => {
  const cells = '<row>'.concat('<c t="s"><v>0</v></c>'.repeat(20), '</row>').repeat(500);
  const strings = `<si><t>${'x'.repeat(32_767)}</t></si>`;
  expect(await read(page, zip(workbook({ sheets: { a: cells }, strings })))).toBe('too-large, sheet');
  const deep = `<row><c t="inlineStr"><is>${'<r>'.repeat(20_000)}${'</r>'.repeat(20_000)}</is></c></row>`;
  expect(['damaged, xml', 'empty']).toContain(await read(page, zip(workbook({ sheets: { a: deep } }))));
});

test.describe('with the real clock', () => {
  test.use({ fixedClock: false });
  /** The longest task of the page during each of five readings, and how each one ended. 0: none above 50 ms. */
  const measure = (page: Page) =>
    page.evaluate(async () => {
      const file = document.querySelector('input')?.files?.[0] as File;
      const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
      const longestDuring = async (work: () => unknown) => {
        const tasks = [0];
        const observer = new PerformanceObserver((list) => {
          for (const { duration } of list.getEntries()) tasks.push(duration);
        });
        await wait();
        observer.observe({ type: 'longtask' });
        await work();
        await wait();
        observer.disconnect();
        return Math.max(...tasks);
      };
      const control = await longestDuring(() => {
        const start = performance.now();
        while (performance.now() - start < 80);
      });
      const longest: number[] = [];
      const lasted: number[] = [];
      const ends: unknown[] = [];
      for (let i = 0; i < 5; i++)
        longest.push(
          await longestDuring(async () => {
            const start = performance.now();
            ends.push(
              await kit.readFile(file, new AbortController().signal).then(
                ({ sheets }) => [sheets[0]?.rows.length, sheets[0]?.rows.at(-1)?.at(-1)],
                (error) => error.code,
              ),
            );
            lasted.push(performance.now() - start);
          }),
        );
      return { control, longest, lasted, ends };
    });

  // A task made long by the reading is long each time, one made long by a busy machine is not: the best of five.
  test('500 × 20 cells never hold the page for more than 50 ms', async ({ page }) => {
    const text = (i: number) => `<c t="s"><v>${i}</v></c>`;
    const cells = Array.from(
      { length: 500 },
      (_, row) =>
        `<row>${Array.from({ length: 20 }, (_, i) => (i % 2 ? text(row * 20 + i) : `<c><v>${row}.5</v></c>`)).join('')}</row>`,
    );
    const strings = Array.from({ length: 10_000 }, (_, i) => `<si><t>Réparation ${i}</t></si>`).join('');
    await give(page, zip(workbook({ sheets: { a: cells.join('') }, strings })));
    const { control, longest, ends } = await measure(page);
    expect(control).toBeGreaterThan(50);
    expect(ends).toEqual(Array(5).fill([500, 'Réparation 9999']));
    expect(Math.min(...longest)).toBe(0);
  });
  test('nor do the heaviest rows accepted', async ({ page }) => {
    // Many empty elements: what costs the parser the most for its length.
    const row = `<row><c t="inlineStr"><is><t>a</t>${'<r/>'.repeat(48_000)}</is></c></row>`;
    await give(page, zip(workbook({ sheets: { a: row.repeat(40) } })));
    const { longest, ends } = await measure(page);
    console.log(`longest tasks with heavy rows, 0 under 50 ms: ${longest.join(', ')}`);
    expect(ends).toEqual(Array(5).fill([40, 'a']));
    expect(Math.min(...longest)).toBe(0);
  });
  test('a bomb of 1 GB is refused within 2 s', async ({ page }) => {
    const entries = workbook({ sheets: { a: '' } }).map((entry) =>
      entry.name.includes('sheet1') ? { ...entry, packed: bomb(1000), size: 1_000_000_000 } : entry,
    );
    await give(page, zip(entries));
    const { longest, lasted, ends } = await measure(page);
    console.log(`a bomb, in ms: ${lasted.map(Math.round).join(', ')}`);
    expect(ends).toEqual(Array(5).fill('damaged'));
    expect(Math.min(...lasted)).toBeLessThan(2000);
    expect(Math.min(...longest)).toBe(0);
  });
});

test('a cancellation rejects and stops the Worker', async ({ page }) => {
  await give(page, zip(small()));
  const early = await page.evaluate(() =>
    kit
      .readFile(document.querySelector('input')?.files?.[0] as File, AbortSignal.abort())
      .catch((error) => error.name),
  );
  expect(early).toBe('AbortError');
  expect(page.workers()).toHaveLength(0);
  const late = await page.evaluate(async () => {
    const calls: string[] = [];
    // Never gets the question, so never answers: only the cancellation can end the reading.
    window.Worker = class extends Worker {
      override postMessage() {
        calls.push('asked');
      }
      override terminate() {
        calls.push('stopped');
        super.terminate();
      }
    };
    const stop = new AbortController();
    const file = document.querySelector('input')?.files?.[0] as File;
    const reading = kit.readFile(file, stop.signal).catch((error) => error.name);
    setTimeout(() => stop.abort());
    return [await reading, ...calls];
  });
  expect(late).toEqual(['AbortError', 'asked', 'stopped']);
  await expect.poll(() => page.workers().length).toBe(0);
});
test('a finished reading leaves no Worker', async ({ page }) => {
  await read(page, zip(small()));
  await expect.poll(() => page.workers().length).toBe(0);
});

test('weighs less than 12 KB, Worker included', () => {
  const dist = join(import.meta.dirname, '../dist-test');
  const manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));
  const files = new Set<string>();
  const add = ({
    file,
    imports = [],
    assets = [],
  }: {
    file: string;
    imports?: string[];
    assets?: string[];
  }) => {
    files.add(file);
    for (const name of imports) add(manifest[name]);
    for (const asset of assets) files.add(asset);
  };
  add(manifest['tests/pages/import.html']);
  expect([...files].some((file) => file.includes('worker'))).toBe(true);
  const sizes = [...files].map((file) => ({ file, size: statSync(join(dist, `${file}.br`)).size }));
  console.log(`weight of the import, in Brotli: ${JSON.stringify(sizes)}`);
  expect(sizes.reduce((sum, { size }) => sum + size, 0)).toBeLessThan(12_000);
});
