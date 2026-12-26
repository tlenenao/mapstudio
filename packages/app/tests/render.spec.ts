import {
  type Block,
  type BlockOf,
  type ComposeRequest,
  type ComputedBlock,
  type ComputedDocument,
  composeRequestSchema,
  composeResponseSchema,
  type DataResult,
  DEFAULT_THEME,
  frozenLayoutOf,
  type LayerFacts,
  neutralLayer,
  newDefinition,
  newMapBlock,
  plainText,
} from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { composeIn } from '../../render/src/compose.ts';
import { loadPdf } from '../../render/src/pdf.ts';
import { blockOf, documentOf, lineOf, paragraphOf, textOf } from '../../render/src/testing/documents.ts';
import { dataBlock } from '../src/blocks/data-blocks.ts';
import { EXAMPLES } from '../src/examples/index.ts';
import { expect, test } from './fixtures.ts';
import type { Found } from './pages/examples.tsx';

// As the renderer does.
const draw = async (page: Page, document: ComputedDocument, layer?: 'below' | 'above', marks?: number) => {
  await page.waitForFunction(() => window.mapstudioRender !== undefined);
  await page.evaluate(
    async ({ document, layer, marks }) => {
      window.mapstudioRender?.(document, layer, marks);
      await window.mapstudioReady;
    },
    { document, layer, marks },
  );
};
/** The colour painted at a place of the sheet, in millimetres. Null: nothing. */
async function paintAt(page: Page, x: number, y: number): Promise<string | null> {
  const clip = { x: Math.floor((x * 96) / 25.4), y: Math.floor((y * 96) / 25.4), width: 1, height: 1 };
  const picture = await page.screenshot({ clip, omitBackground: true });
  return page.evaluate(async (base64) => {
    const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
    const pen = new OffscreenCanvas(1, 1).getContext('2d') as OffscreenCanvasRenderingContext2D;
    pen.drawImage(image, 0, 0);
    const [red, green, blue, alpha] = pen.getImageData(0, 0, 1, 1).data;
    return alpha === 0 ? null : `rgb(${red}, ${green}, ${blue})`;
  }, picture.toString('base64'));
}
const said = (text: string) => textOf(paragraphOf({ lines: [lineOf({ runs: [{ text }] })] }));

test.beforeEach(({ page }) => page.goto('/render'));

test('draws the page at its real size, from the corner, with its fonts', async ({ page }) => {
  await draw(page, documentOf([blockOf(said('Été'))]));
  const drawn = await page.evaluate(() => {
    const box = (selector: string) => {
      const { x, y, width, height } = (document.querySelector(selector) as Element).getBoundingClientRect();
      return [x, y, width, height].map((px) => Math.round(((px * 25.4) / 96) * 100) / 100);
    };
    return {
      page: box('main > div'),
      block: box('[data-block]'),
      fonts: [...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family),
      waiting: [...document.fonts].filter(({ status }) => status === 'loading').length,
      height: (document.documentElement.scrollHeight * 25.4) / 96,
    };
  });
  expect(drawn).toMatchObject({ page: [0, 0, 210, 297], block: [10, 20, 100, 50], waiting: 0 });
  expect(drawn.fonts.join()).toContain('Source Sans 3');
  // One sheet.
  expect(drawn.height).toBeLessThan(297.5);
  // Once: the copy for assistive technologies would be in the PDF too.
  await expect(page.locator('body')).toHaveText('Été');
});
test('leaves the sheet to the renderer, which may want it transparent', async ({ page }) => {
  await draw(page, documentOf([blockOf(said('Été'))]));
  const painted = await page.evaluate(() =>
    [document.documentElement, document.body, ...document.querySelectorAll('body *')]
      .map((element) => getComputedStyle(element).backgroundColor)
      .filter((color) => color !== 'rgba(0, 0, 0, 0)'),
  );
  expect(painted).toEqual([]);
});
test('for a printer, paints the bleed and black marks around it, and nothing in their band', async ({
  page,
}) => {
  const rect = { x: -30, y: 40, width: 60, height: 20 };
  const shape = blockOf({ kind: 'shape', shape: 'rectangle', fill: '#b4470f' }, { id: 'shape', rect });
  const printed = documentOf([shape], { bleed: 3 });
  await draw(page, printed, 'below', 7);
  const drawn = await page.evaluate(() => {
    const mm = (px: number) => Math.round(((px * 25.4) / 96) * 10) / 10;
    const sheet = document.querySelector('main > div') as HTMLElement;
    const box = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return [x, y, width, height].map(mm);
    };
    const [bleed, marks] = ['rect', 'path'].map((tag) => sheet.querySelector(`svg ${tag}`) as SVGElement);
    const format = sheet.querySelector('[data-block]')?.parentElement as HTMLElement;
    return {
      sheet: box(sheet),
      bleed: box(bleed as Element),
      fill: bleed?.getAttribute('fill'),
      stroke: marks?.getAttribute('stroke'),
      marks: marks?.getAttribute('d'),
      view: marks?.closest('svg')?.getAttribute('viewBox'),
      hidden: marks?.closest('svg')?.getAttribute('aria-hidden'),
      block: box(sheet.querySelector('[data-block]') as Element),
      // Whole pixels from there: the texts are moved as without marks.
      corner: [format.offsetLeft, format.offsetTop],
    };
  });
  expect(drawn).toMatchObject({ sheet: [0, 0, 230, 317], bleed: [7, 7, 216, 303], stroke: '#000000' });
  expect(drawn).toMatchObject({
    fill: printed.theme.colors.background,
    view: '0 0 230 317',
    hidden: 'true',
  });
  expect(drawn).toMatchObject({ block: [-20, 50, 60, 20], corner: [0, 0] });
  // The block starts at -20 mm of the sheet: cut at the bleed.
  expect(await paintAt(page, 6.5, 55)).toBeNull();
  expect(await paintAt(page, 8, 55)).toBe('rgb(180, 71, 15)');
  // Two by corner, on the edges of the format, outside the bleed.
  const lines = [...(drawn.marks ?? '').matchAll(/M([\d.]+) ([\d.]+)([HV])([\d.]+)/g)].map(
    ([, x, y, axis, to]) => {
      const [across, from] = axis === 'V' ? [Number(x), Number(y)] : [Number(y), Number(x)];
      const size = axis === 'V' ? 317 : 230;
      const ends = [from, Number(to)].sort((a, b) => a - b) as [number, number];
      expect(ends[0]).toBeGreaterThanOrEqual(0);
      expect(ends[1]).toBeLessThanOrEqual(size);
      expect(ends[1] < 7 || ends[0] > size - 7).toBe(true);
      return `${axis}${across}`;
    },
  );
  expect(lines.sort()).toEqual(['H10', 'H10', 'H307', 'H307', 'V10', 'V10', 'V220', 'V220']);
  // The sheet above the maps has the same size, and nothing around.
  await draw(page, printed, 'above', 7);
  await expect(page.locator('main > div > svg')).toHaveCount(0);
  const above = await page.locator('main > div').evaluate((sheet) => sheet.getBoundingClientRect().width);
  expect((above * 25.4) / 96).toBeCloseTo(230, 1);
});
test('for a printer, a plain block that touches the edge goes on in the bleed, under the blocks after it', async ({
  page,
}) => {
  const shape = (id: string, fill: string, x: number, y: number) =>
    blockOf({ kind: 'shape', shape: 'rectangle', fill }, { id, rect: { x, y, width: 40, height: 20 } });
  // The second one covers a part of the first one, up to the edge.
  const shapes = [
    shape('one', '#ff0000', 0, 40),
    shape('two', '#0000ff', 0, 50),
    shape('up', '#00ff00', 90, 0),
  ];
  const document = documentOf(shapes, { bleed: 3 });
  // From the corner of the trimmed page.
  const at = (margin: number, x: number, y: number) => paintAt(page, margin + x, margin + y);
  await draw(page, document, undefined, 7);
  const [red, green, blue] = ['rgb(255, 0, 0)', 'rgb(0, 255, 0)', 'rgb(0, 0, 255)'];
  expect(await at(10, -2.5, 45)).toBe(red);
  expect(await at(10, -2.5, 55)).toBe(blue);
  expect(await at(10, 100, -2.5)).toBe(green);
  expect(await at(10, -3.5, 45)).toBeNull();
  // Neither beside, where the background is, nor in the file that is not for a printer.
  expect([red, green, blue, null]).not.toContain(await at(10, -2.5, 38));
  await draw(page, document);
  await expect(page.locator('main > div > div > *')).toHaveCount(shapes.length);
});
test('draws one layer at a time, each block in one of them, and paints nothing else above', async ({
  page,
}) => {
  const map = (id: string, pdf: string | null, x: number): ComputedBlock =>
    blockOf(
      { kind: 'map', files: { pdf, svg: null }, background: '#dfe7ec' },
      { id, rect: { x, y: 20, width: 60, height: 50 } },
    );
  const text = (id: string, x: number) =>
    blockOf(said(id), { id, rect: { x, y: 25, width: 20, height: 10 } });
  const files = [{ id: 'file', type: 'application/pdf' as const, base64: 'AAAA' }];
  // The second map has no file: an ordinary block.
  const blocks = [map('m1', 'file', 10), text('over', 20), map('m2', null, 100), text('beside', 110)];
  const shown = async (layer?: 'below' | 'above') => {
    await draw(page, documentOf(blocks, { files }), layer);
    return page.evaluate(() => ({
      blocks: [...document.querySelectorAll<HTMLElement>('[data-block]')].map(({ dataset }) => dataset.block),
      painted: [document.documentElement, document.body, ...document.querySelectorAll('body *')].filter(
        (element) => getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)',
      ).length,
    }));
  };
  expect(await shown('below')).toEqual({ blocks: ['m1', 'm2', 'beside'], painted: 2 });
  expect(await shown('above')).toEqual({ blocks: ['over'], painted: 0 });
  expect(await shown()).toEqual({ blocks: ['m1', 'over', 'm2', 'beside'], painted: 2 });
});
test('draws no layer of a page with a block between two maps, which would lose it without a word', async ({
  page,
}) => {
  const map = (id: string, x: number): ComputedBlock =>
    blockOf(
      { kind: 'map', files: { pdf: id, svg: null }, background: '#dfe7ec' },
      { id, rect: { x, y: 20, width: 60, height: 50 } },
    );
  const between = blockOf(said('Titre'), { id: 'between', rect: { x: 50, y: 25, width: 60, height: 10 } });
  const files = ['m1', 'm2'].map((id) => ({ id, type: 'application/pdf' as const, base64: 'AAAA' }));
  const document = documentOf([map('m1', 10), between, map('m2', 90)], { files });
  for (const layer of ['below', 'above'] as const)
    await expect(draw(page, document, layer)).rejects.toThrow('Between two maps: between');
  await draw(page, document);
  await expect(page.locator('[data-block]')).toHaveCount(3);
});
test('draws another document in place of the first one', async ({ page }) => {
  await draw(page, documentOf([blockOf(said('Avant'))]));
  await draw(page, documentOf([blockOf(said('Après'))]));
  await expect(page.locator('body')).toHaveText('Après');
});
test('draws each page of a document on its own sheet, at the size of a page alone', async ({ page }) => {
  await page.goto('/tests/pages/reference.html');
  await page.waitForFunction(() => 'report' in window);
  const report = await page.evaluate(() => (window as unknown as { report: ComputedDocument }).report);
  await page.goto('/render');
  const drawn = async (document: ComputedDocument) => {
    await draw(page, document);
    return page
      .locator('[data-page]')
      .evaluateAll((sheets) =>
        sheets.map((sheet) => [sheet.clientWidth, sheet.clientHeight, sheet.innerHTML]),
      );
  };
  const together = await drawn(report);
  expect(together).toHaveLength(3);
  const numbers = page.locator('[data-page] [data-block^="folio-"]');
  await expect(numbers).toHaveText(['Page\u00a01\u00a0sur\u00a03', /2.sur.3/, /3.sur.3/]);
  const printed = await loadPdf(await page.pdf({ width: '210mm', height: '297mm' }));
  expect(printed.getPageCount()).toBe(3);
  // As if each one was alone.
  for (const [i, one] of report.pages.entries())
    expect(await drawn({ ...report, pages: [one] })).toEqual([together[i]]);
});
test('for a printer, each page has its own marks and its own bleed', async ({ page }) => {
  const shape = (id: string, x: number) =>
    blockOf(
      { kind: 'shape', shape: 'rectangle', fill: '#b4470f' },
      { id, rect: { x, y: 40, width: 60, height: 20 } },
    );
  const [touching, inside] = [documentOf([shape('one', 0)]), documentOf([shape('two', 30)])];
  const both = { ...touching, bleed: 3, pages: [...touching.pages, ...inside.pages] };
  const partsOf = () =>
    page.locator('[data-page]').evaluateAll((sheets) =>
      sheets.map((sheet) => [
        sheet.querySelectorAll('svg path').length,
        // What goes on in the bleed is one more, drawn under the shape itself.
        sheet.querySelectorAll('[aria-hidden]:not(svg)').length,
      ]),
    );
  await draw(page, both, undefined, 7);
  // The band of each one, and what goes on in the bleed of the first one only.
  expect(await partsOf()).toEqual([
    [1, 2],
    [1, 1],
  ]);
});
test('says that it cannot draw, then draws the next document', async ({ page }) => {
  const document = documentOf([blockOf(said('Après'))]);
  const broken = {
    ...document,
    pages: [{ title: 'Page 1', format: 'unknown', blocks: [] }],
  } as unknown as ComputedDocument;
  await expect(draw(page, broken)).rejects.toThrow('width');
  await draw(page, document);
  await expect(page.locator('body')).toHaveText('Après');
});

const composed = async (page: Page, request: ComposeRequest) =>
  composeResponseSchema.parse(await composeIn(page, JSON.stringify(composeRequestSchema.parse(request))));
const text = (
  role: BlockOf<'text'>['role'],
  slot: 'banner' | 'side' | 'main',
  words: string | null,
): Block => ({
  ...{
    id: `${role}-${slot}`,
    type: 'text',
    role,
    alt: null,
    group: null,
    mode: words === null ? 'auto' : 'locked',
  },
  placement: { mode: 'grid', slot, order: 0, span: null },
  text: words === null ? [] : [{ kind: 'body', align: 'left', runs: [{ text: words }] }],
});
const requestOf = (...blocks: Block[]): ComposeRequest => ({
  definition: { ...newDefinition('page-1'), pages: [{ id: 'page-1', grid: null, blocks }] },
  ...{ layout: null, theme: DEFAULT_THEME, timeZone: 'Europe/Berlin', results: [] },
  metadata: { author: 'Zoé Exemple', date: '2026-01-15T09:00:00.000Z', revision: 3 },
  about: { indicators: [], subjects: [], entityName: null, licences: [], defaultLicence: null },
});
const wordsIn = (document: ComputedDocument, id: string) => {
  const content = document.pages[0]?.blocks.find((block) => block.id === id)?.content;
  if (content?.kind !== 'text') return '';
  return content.paragraphs
    .flatMap(({ lines }) => lines.map(({ runs }) => runs.map((run) => run.text).join('')))
    .join('');
};

for (const { id, name } of EXAMPLES)
  test(`${name}: composed without the editor, the same lines in the same frames`, async ({ page }) => {
    await page.goto(`/tests/pages/examples.html?id=${id}`);
    await page.waitForFunction(() => 'found' in window);
    const { request, document } = await page.evaluate(() => (window as unknown as { found: Found }).found);
    await page.goto('/render');
    const answer = await composed(page, request);
    expect(answer.document).toEqual(document);
    expect(answer.problems).toEqual([]);
    // 480 pixels wide, in the header of the PNG, and light enough for a list.
    const thumbnail = Buffer.from(answer.thumbnail, 'base64');
    expect(thumbnail.readUInt32BE(16)).toBe(480);
    expect(thumbnail.length).toBeLessThan(200_000);
    // The drawing of the export is still that of before.
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
  });
test('writes the automatic texts for the entity of the page, and leaves those of the author', async ({
  page,
}) => {
  const kpi = dataBlock('kpi', 'kpi', LOCATED);
  const request = requestOf(text('title', 'banner', null), text('body', 'main', 'Texte de l’auteur'), kpi);
  request.definition.parameters.entity = { level: 'zone', code: 'Z02' };
  const { sentence, dimensions } = LOCATED;
  const result: DataResult = {
    ...{ indicator: 'repairs@1', name: LOCATED.name, unit: '', decimals: 0, additivity: 'sum' },
    ...{ direction: 'neutral', period: null, grouping: { kind: 'none' }, compare: 'none', points: [] },
    total: 20,
    source: { label: 'Atelier d’exemple', updatedAt: null, queriedAt: '2026-01-15T09:00:00.000Z' },
  };
  const { name, definition } = LOCATED;
  const indicator = { ref: 'repairs@1', name, definition, sentence };
  const answer = await composed(page, {
    ...request,
    results: [{ ...{ block: 'kpi', result, others: [], reference: null, shapes: null } }],
    about: {
      ...request.about,
      indicators: [{ ...indicator, dimensions: dimensions.map(({ id, zoning }) => ({ id, zoning })) }],
      entityName: 'Zone 2',
    },
  });
  expect(wordsIn(answer.document, 'title-banner')).toContain('Zone 2');
  const [title, body] = answer.definition.pages[0]?.blocks ?? [];
  expect(title).toMatchObject({ mode: 'auto' });
  expect(title?.type === 'text' && plainText(title.text)).toContain('Zone 2');
  expect(body).toEqual(request.definition.pages[0]?.blocks[1]);
});
test('says what the page could not show, and composes the rest of it', async ({ page }) => {
  const long = 'Une phrase qui se répète. '.repeat(190);
  const answer = await composed(
    page,
    requestOf(text('body', 'side', long), text('body', 'main', 'Atelier 漢')),
  );
  expect(answer.problems).toContainEqual({ block: 'body-side', kind: 'too-long', detail: '' });
  expect(answer.problems).toContainEqual({ block: 'body-main', kind: 'missing-glyph', detail: '漢' });
  expect(wordsIn(answer.document, 'body-main')).toContain('Atelier');
});
test('draws the images that come with the page, and says which one did not come', async ({ page }) => {
  const image = (asset: string, y: number): Block => ({
    ...{
      id: `image-${asset}`,
      type: 'image',
      asset,
      alt: 'Emblème',
      group: null,
      mode: 'locked',
      tone: 'original',
    },
    crop: { x: 0, y: 0, width: 1, height: 1 },
    placement: {
      mode: 'free',
      slot: null,
      density: null,
      rect: { x: 20, y, width: 20, height: 20 },
      rotation: 0,
      z: 0,
    },
  });
  const base64 = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(400, 400);
    const pen = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
    pen.fillStyle = '#b4470f';
    pen.fillRect(0, 0, 400, 400);
    return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
  });
  const rect = { x: 0, y: 0, width: 10, height: 10, fill: '#0f47b4' };
  const drawing = {
    ...{ tag: 'svg', attributes: { viewBox: '0 0 10 10' } },
    children: [{ tag: 'rect', attributes: rect, children: [] }],
  } as const;
  const answer = await composed(page, {
    ...requestOf(image('logo', 20), image('sign', 60), image('gone', 100)),
    images: [
      { id: 'logo', type: 'image/png', base64 },
      { id: 'sign', drawing: structuredClone(drawing) as never },
    ],
  });
  expect(answer.problems.map(({ block, kind }) => [block, kind])).toEqual([['image-gone', 'error']]);
  // The page is still the one that was composed.
  expect(await paintAt(page, 30, 30)).toBe('rgb(180, 71, 15)');
  expect(await paintAt(page, 30, 70)).toBe('rgb(15, 71, 180)');
});
test('says where each map is and what filters it, for whoever prints them', async ({ page }) => {
  const map = (id: string, y: number, changes: Partial<BlockOf<'map'>> = {}): Block => ({
    ...newMapBlock(
      id,
      {
        mode: 'free',
        slot: null,
        density: null,
        rect: { x: 20, y, width: 100, height: 75 },
        rotation: 0,
        z: 1,
      },
      'a'.repeat(32),
    ),
    ...changes,
  });
  const url = 'https://layers.example/arcgis/rest/services/zones/FeatureServer/0';
  const filters = [{ field: 'CODE', test: { is: 'entity' as const } }];
  const request = requestOf(
    map('auto', 20, { layers: [{ ...neutralLayer('zones', url), filters }] }),
    map('fixed', 110, { extent: { x: 5, y: 6, wkid: 3857, scale: 1000 } }),
  );
  request.definition.parameters.entity = { level: 'zone', code: "Z'2" };
  const facts: LayerFacts = {
    ...{ key: 'zones', url, title: 'Zones', geometry: 'polygon', nameField: null, sublayers: null },
    ...{ fields: [{ name: 'code', alias: 'Code', kind: 'text' }], problem: null },
  };
  const seen = { layers: [{ facts, original: null }], attributions: ['Atelier'], home: null };
  const area = { xmin: 0, ymin: 0, xmax: 1000, ymax: 1000, wkid: 3857 };
  const answer = await composed(page, {
    ...request,
    maps: { seen: ['auto', 'fixed'].map((block) => ({ block, ...seen })), place: { area, shapes: null } },
  });
  expect(answer.problems).toEqual([]);
  const [auto, fixed] = answer.maps ?? [];
  expect(auto).toMatchObject({ block: 'auto', filters: [{ layer: 'zones', sql: "(code = 'Z''2')" }] });
  // The whole entity, on what the credits leave of the block.
  expect(auto?.extent).toMatchObject({ x: 500, y: 500, wkid: 3857 });
  expect(auto?.extent?.scale).toBeGreaterThan(1_000_000 / 75);
  expect(fixed).toEqual({ block: 'fixed', extent: null, filters: [] });
  const drawn = answer.document.pages[0]?.blocks.find(({ id }) => id === 'auto');
  expect(drawn?.rect.height).toBeLessThanOrEqual(75);
});
test('uses the lines saved with the page while its text is the same', async ({ page }) => {
  const request = requestOf(text('body', 'main', 'Texte de l’auteur'));
  const { definition, document, layout } = await composed(page, request);
  expect(layout).toEqual(frozenLayoutOf(document, definition));
  // As an older browser may have measured them.
  const [paragraph] = layout.paragraphs;
  const line = paragraph?.lines[0];
  if (!paragraph || !line) throw new Error('No line');
  const older = { ...layout, paragraphs: [{ ...paragraph, lines: [{ ...line, width: line.width + 0.5 }] }] };
  expect((await composed(page, { ...request, layout: older })).layout).toEqual(older);
});
