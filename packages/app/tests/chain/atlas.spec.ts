import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, type Definition, neutralLayer, newMapBlock, pageOf } from '@mapstudio/core';
import { LOCATED } from '@mapstudio/data/testing';
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { loadPdf } from '../../../render/src/pdf.ts';
import { verifyPrinterPdf } from '../../../render/src/printer/verify.ts';
import { countProfiles } from '../../../render/src/testing/printer-pdf.ts';
import { kpi, pageWith } from '../../../server/src/testing/figures.ts';
import { ADDRESSES, CENTER, WEBMAPS } from '../arcgis.ts';
import { connect, createWorld, REPAIRS, type World } from './world.ts';

const free = (y: number, height: number) =>
  ({
    mode: 'free',
    slot: null,
    density: null,
    rect: { x: 15, y, width: 180, height },
    rotation: 0,
    z: 0,
  }) as const;
const words = (id: string, role: 'title' | 'body' | 'sources', text: string, y: number): Block => ({
  ...{ id, type: 'text', role, mode: 'locked', alt: null, group: null, placement: free(y, 20) },
  text: [{ kind: 'body', align: 'left', runs: [{ text }] }],
});
const FIXED = 'À Cobalt, 9 réparations.';
function model(): Definition {
  const definition = pageWith(
    words('title', 'title', 'Les réparations', 10),
    { ...kpi('total'), placement: free(40, 60) },
    words('note', 'body', 'Les ateliers ouvrent tous les jours.', 120),
    words('sources', 'sources', `Source : ${LOCATED.source.label}`, 265),
  );
  definition.title = { mode: 'locked', text: 'Vélos' };
  definition.parameters.entity = { level: 'zone', code: 'Z05' };
  return definition;
}

const test = base.extend<{ hasShapes: boolean; world: World }>({
  hasShapes: [true, { option: true }],
  world: async ({ hasShapes }, use) => {
    const world = await createWorld({ hasShapes });
    await use(world);
    await world.end();
  },
});
async function saved(world: World, definition = model()): Promise<string> {
  const made = await world.ask('demo', 'POST', '/api/definitions', { definition, layout: null });
  expect(made.status).toBe(201);
  return (await made.json()).id;
}
/** The agreement of the author, without a screen. */
async function launched(world: World, more: object = {}, page = model()): Promise<string> {
  const plan = {
    kind: 'atlas',
    definition: await saved(world, page),
    revision: 1,
    level: 'zone',
    order: 'name',
  };
  const made = await world.ask('demo', 'POST', '/api/jobs', {
    ...{ ...plan, ...more },
    codes: REPAIRS.map(([code]) => code),
  });
  expect(made.status).toBe(201);
  const headers = { cookie: made.headers.get('set-cookie')?.split(';')[0] ?? '' };
  const { id, authorize } = await made.json();
  const { headers: sent } = await world.get(authorize, headers);
  const back = await world.get(world.oauth.authorize(sent.get('location') ?? ''), headers);
  expect(await back.text()).toContain('Accord reçu');
  return id;
}
async function endOf({ query }: World, job: string): Promise<Record<string, unknown>> {
  const read = async () => (await query(`select state, failure, done from jobs where id = '${job}'`))[0];
  await expect
    .poll(async () => (await read()).state, { timeout: 90_000, intervals: [250] })
    .toMatch(/^(done|failed|cancelled)$/);
  return read();
}
/** What is left: nothing of the pages, nor of the agreement. */
const leftIn = async ({ query }: World) => {
  const [counts] = await query(
    `select (select count(*)::int from files) as files, (select count(*)::int from job_grants) as grants,
      (select count(*)::int from exports) as exports,
      (select count(*)::int from audit where action = 'export') as audited`,
  );
  return counts;
};
const WHOLE = { files: 1, grants: 0, exports: 1, audited: 1 };
const NOTHING = { files: 0, grants: 0, exports: 0, audited: 0 };
/** So many pages were made. */
const pagesMade = ({ rendered }: World, count: number) =>
  expect
    .poll(() => rendered.filter((path) => path === '/render').length, { timeout: 60_000, intervals: [50] })
    .toBeGreaterThanOrEqual(count);
/** The words of each page, as a screen reader is told of them. */
async function wordsOf(file: Buffer): Promise<string[]> {
  const reader = new URL('../../../../scripts/pdf-checks/tags.mjs', import.meta.url).href;
  const pages: { text: string }[][] = await (await import(reader)).readPages(file);
  return pages.map((lines) => lines.map(({ text }) => text.replace(/\s+/g, ' ')).join(' | '));
}
// As in the render image: see deploy/render.Dockerfile. CI must have it.
const hasNoGhostscript = () => !process.env.CI && spawnSync('gs', ['--version']).error !== undefined;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('from the screen to the PDF: every page says what is true of its entity', async ({
  page,
  context,
  world,
}) => {
  await connect(context, world);
  const definition = model();
  pageOf(definition).blocks.push(words('fixed', 'body', FIXED, 150));
  await page.goto(`/e/${await saved(world, definition)}`);
  await button(page, 'Se connecter').click();
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Créer un atlas…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('status').last()).toHaveText('6 entités choisies, 9 pages en tout.');
  // Told before the launch, and only this one.
  await expect(dialog.getByText(`« ${FIXED} »`)).toBeVisible();
  await expect(dialog.getByText('Les ateliers ouvrent')).toHaveCount(0);
  await expect(button(page, 'Continuer')).toBeDisabled();
  await dialog.getByRole('checkbox', { name: /^J’ai vérifié/ }).check();
  await button(page, 'Continuer').click();

  const opening = context.waitForEvent('page');
  await button(page, 'Autoriser et lancer').click();
  const agreement = await opening;
  await expect(agreement.getByRole('heading')).toHaveText('Accord reçu');
  await agreement.close();
  const panel = page.getByRole('region', { name: 'Travail long' });
  await expect(panel.getByRole('button', { name: /^(Fermer|Télécharger le fichier)$/ }).first()).toBeVisible({
    timeout: 90_000,
  });
  const downloading = page.waitForEvent('download');
  await button(page, 'Télécharger le fichier').click();
  const pages = await wordsOf(readFileSync(await (await downloading).path()));

  const zones = [
    ...[['Amber', 20] as const, ['Cobalt', 9] as const, ['Émeraude', 13] as const],
    ...[['Indigo', 2] as const, ['Ochre', 40] as const, ['Slate', 8] as const],
  ];
  expect(pages).toHaveLength(9);
  expect(pages[0]).toContain('Vélos');
  for (const [at, list] of [
    [1, 'Sommaire'],
    [8, 'Index'],
  ] as const) {
    expect(pages[at]).toContain(list);
    // Its lines are those of the service: nobody typed them.
    expect(pages[at]).not.toContain('Donnée saisie');
  }
  for (const [i, [name, count]] of zones.entries()) {
    expect(pages[i + 2]).toContain(`Les réparations — ${name}`);
    expect(pages[i + 2]).toMatch(new RegExp(`Réparations : ${count}\\b`));
    expect(pages[i + 2]).toContain(LOCATED.source.label);
  }

  expect(await leftIn(world)).toEqual(WHOLE);
  const [{ id }] = await world.query('select id from files');
  expect((await world.ask('demo', 'GET', `/api/files/${id}`)).status).toBe(200);
  expect((await world.ask('basil', 'GET', `/api/files/${id}`)).status).toBe(404);
  // No token of the Portal is written anywhere.
  const secret = /(access|refresh|code)-\d/;
  expect(world.lines.filter((line) => secret.test(line))).toEqual([]);
  const tables = await world.query("select tablename from pg_tables where schemaname = 'public'");
  for (const { tablename } of tables)
    expect(JSON.stringify(await world.query(`select t::text from "${tablename}" t`))).not.toMatch(secret);
});
test('for screen readers: the joined file is PDF/UA-1 and PDF/A-2u, by veraPDF, with its summary and bookmarks', async ({
  world,
}) => {
  const job = await launched(world, { pdf: 'pdf-accessible' });
  expect(await endOf(world, job)).toEqual({ state: 'done', failure: null, done: 6 });
  expect(await leftIn(world)).toEqual(WHOLE);
  const [{ id, output }] = await world.query('select id, output from files');
  expect(output).toBe('pdf-accessible');
  const file = Buffer.from(await (await world.ask('demo', 'GET', `/api/files/${id}`)).arrayBuffer());
  const checks = (name: string) =>
    import(new URL(`../../../../scripts/pdf-checks/${name}.mjs`, import.meta.url).href);
  const { readBookmarks, readPages } = await checks('tags');
  const pages: { role: string; text: string }[][] = await readPages(file);
  const names = ['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate'];
  const headings = pages.map((tags) => tags.find(({ role }) => role === 'H1')?.text);
  const titles = ['Vélos', 'Sommaire', ...names.map((name) => `Les réparations — ${name}`), 'Index'];
  expect(headings).toEqual(titles);
  expect(await readBookmarks(file)).toEqual(titles.map((title, i) => ({ title, page: i + 1 })));
  // What is told of the drawing of each list: every entity, and its page.
  const lines = names.map((name, i) => `${name}, page ${i + 3}`).join(' ; ');
  for (const [at, list] of [
    [1, 'Sommaire'],
    [8, 'Index'],
  ] as const)
    expect(pages[at]?.find(({ role }) => role === 'Figure')?.text).toBe(`${list} : ${lines}`);
  const { validate } = await checks('verapdf');
  const folder = mkdtempSync(join(tmpdir(), 'atlas-'));
  try {
    const path = join(folder, 'atlas.pdf');
    writeFileSync(path, file);
    for (const flavour of ['ua1', '2u'])
      expect(validate([path], flavour)).toEqual([{ file: path, compliant: true, broken: [] }]);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
test('one PDF for each entity, taken out of the archive by another program', async ({ world }) => {
  expect(await endOf(world, await launched(world, { output: 'zip' }))).toEqual({
    state: 'done',
    failure: null,
    done: 6,
  });
  expect(await leftIn(world)).toEqual(WHOLE);
  expect(world.rendered).not.toContain('/join');
  const [{ id }] = await world.query('select id from files');
  const sent = await world.ask('demo', 'GET', `/api/files/${id}`);
  expect(sent.headers.get('content-type')).toBe('application/zip');
  const folder = mkdtempSync(join(tmpdir(), 'atlas-'));
  try {
    const archive = join(folder, 'atlas.zip');
    writeFileSync(archive, Buffer.from(await sent.arrayBuffer()));
    const python = (...args: string[]) => execFileSync('python3', ['-I', '-m', 'zipfile', ...args]);
    // Reads each file again, against its checksum.
    expect(python('-t', archive).toString()).toBe('Done testing\n');
    python('-e', archive, join(folder, 'out'));
    const names = ['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate'];
    const files = readdirSync(join(folder, 'out')).toSorted();
    expect(files).toEqual(names.map((name, i) => `00${i + 1}-${name}.pdf`));
    for (const [i, file] of files.entries()) {
      const pages = await wordsOf(readFileSync(join(folder, 'out', file)));
      expect(pages).toEqual([expect.stringContaining(`Les réparations — ${names[i]}`)]);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});
/** Three maps: one around the entity, one placed by hand, and one that shows where the first one is. */
function mapped(): Definition {
  const definition = model();
  const [x, y] = CENTER;
  const extent = { x, y, wkid: 3857, scale: 1_000_000 };
  const filters = [{ field: 'code', test: { is: 'entity' as const } }];
  const mapAt = (id: string, alt: string, left: number, changes: object) => ({
    ...newMapBlock(
      id,
      {
        mode: 'free',
        slot: null,
        density: null,
        rect: { x: left, y: 150, width: 55, height: 60 },
        rotation: 0,
        z: 1,
      },
      WEBMAPS.simple,
    ),
    ...{ alt, layers: [{ ...neutralLayer('zones', ADDRESSES.zones), filters }], ...changes },
  });
  pageOf(definition).blocks.push(
    mapAt('auto', 'Autour', 15, { link: { block: 'where', as: 'inset' } }),
    mapAt('fixed', 'Partout', 75, { extent }),
    mapAt('where', 'Situation', 135, { extent }),
  );
  return definition;
}
async function openPanel(page: Page, world: World, definition: Definition) {
  await page.goto(`/e/${await saved(world, definition)}`);
  await button(page, 'Se connecter').click();
  await button(page, 'Actions').click();
  await page.getByRole('menuitem', { name: 'Créer un atlas…' }).click();
  return page.getByRole('dialog');
}
async function agreed(page: Page, context: BrowserContext, { query }: World): Promise<string> {
  await button(page, 'Continuer').click();
  const opening = context.waitForEvent('page');
  await button(page, 'Autoriser et lancer').click();
  await expect((await opening).getByRole('heading')).toHaveText('Accord reçu');
  const [{ id }] = await query('select id from jobs');
  return id;
}
test('a page with maps: each entity has its own, printed by the service', async ({
  page,
  context,
  world,
}) => {
  await connect(context, world);
  const dialog = await openPanel(page, world, mapped());
  await expect(button(page, 'Continuer')).toBeEnabled({ timeout: 60_000 });
  // Before the agreement.
  await expect(dialog).toContainText('Chaque carte sera cadrée sur l’entité de sa page.');
  await expect(dialog).toContainText('Votre cadrage sera remplacé : « Partout ».');
  await expect(dialog).toContainText('Garde son cadrage, pour situer une autre carte : « Situation ».');
  const id = await agreed(page, context, world);
  expect(await endOf(world, id)).toEqual({ state: 'done', failure: null, done: 6 });

  // Three for each page, each with the filter of its entity.
  const printed = world.maps.prints.map(({ webMap, format }) => {
    const layer = webMap.operationalLayers.find(({ url }) => url === ADDRESSES.zones);
    const [, code] = /code = '(Z\d+)'/.exec(layer?.layerDefinition?.definitionExpression ?? '') ?? [];
    return { format, code, scale: webMap.mapOptions.scale };
  });
  expect(printed.map(({ code }) => code).toSorted()).toEqual(
    REPAIRS.flatMap(([code]) => [code, code, code]).toSorted(),
  );
  expect(new Set(printed.map(({ format }) => format))).toEqual(new Set(['PDF']));
  const scales = Map.groupBy(printed, ({ scale }) => scale);
  expect(new Map([...scales].map(([scale, { length }]) => [scale, length]))).toEqual(
    new Map([
      [250_000, 12],
      [1_000_000, 6],
    ]),
  );
  expect(await leftIn(world)).toEqual(WHOLE);
  const secret = /(access|refresh|code|server)-\d/;
  expect(world.lines.filter((line) => secret.test(line))).toEqual([]);
});
test('for a printer: one file for all the pages, with their maps, their cuts and one profile of colours', async ({
  page,
  context,
  world,
}) => {
  test.skip(hasNoGhostscript(), 'no Ghostscript here');
  await connect(context, world);
  const dialog = await openPanel(page, world, mapped());
  await expect(button(page, 'Continuer')).toBeEnabled({ timeout: 60_000 });
  await dialog.getByRole('combobox', { name: 'Type de PDF' }).selectOption('PDF pour l’imprimeur');
  const id = await agreed(page, context, world);
  expect(await endOf(world, id)).toEqual({ state: 'done', failure: null, done: 6 });
  expect(await leftIn(world)).toEqual(WHOLE);
  // Nothing in these maps changes with the inks.
  expect(await world.query('select result from jobs')).toEqual([{ result: { file: expect.any(String) } }]);
  const [{ id: made, output }] = await world.query('select id, output from files');
  expect(output).toBe('pdf-printer');
  const file = Buffer.from(await (await world.ask('demo', 'GET', `/api/files/${made}`)).arrayBuffer());

  const pdf = await loadPdf(file);
  const box = ({ width, height }: { width: number; height: number }) =>
    [width, height].map((points) => Math.round((points / 72) * 25.4));
  expect(pdf.getPages().map((one) => [box(one.getTrimBox()), box(one.getBleedBox())])).toEqual(
    Array.from({ length: 9 }, () => [
      [210, 297],
      [216, 303],
    ]),
  );
  // The boxes, the inks, the declared standard and the profile, by the checks of an export.
  expect(await verifyPrinterPdf(file, file)).toEqual([]);
  expect(countProfiles(pdf)).toBe(1);
  const reader = new URL('../../../../scripts/pdf-checks/tags.mjs', import.meta.url).href;
  const names = ['Amber', 'Cobalt', 'Émeraude', 'Indigo', 'Ochre', 'Slate'];
  const titles = ['Vélos', 'Sommaire', ...names.map((name) => `Les réparations — ${name}`), 'Index'];
  expect(await (await import(reader)).readBookmarks(file)).toEqual(
    titles.map((title, i) => ({ title, page: i + 1 })),
  );
});
/** A PNG twice, a JPEG and a drawing, as a person adds them. */
async function withImages(page: Page, world: World, definition: Definition): Promise<Definition> {
  const added = async (body: unknown) => {
    const made = await world.ask('demo', 'POST', '/api/assets', body);
    expect(made.status).toBe(201);
    return (await made.json()).id as string;
  };
  const painted = async (type: string, color: string) => {
    const address = await page.evaluate(
      ([type, color]) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 400 });
        const context = canvas.getContext('2d') as CanvasRenderingContext2D;
        context.fillStyle = color;
        context.fillRect(0, 0, 400, 400);
        return canvas.toDataURL(type);
      },
      [type, color] as const,
    );
    return added(Buffer.from(address.split(',')[1] as string, 'base64'));
  };
  const png = await painted('image/png', '#1f6f8b');
  const jpeg = await painted('image/jpeg', '#b4470f');
  const path = { tag: 'path', attributes: { d: 'M0 0H10V10H0Z', fill: '#2e7d32' }, children: [] };
  const drawing = await added({ tag: 'svg', attributes: { viewBox: '0 0 10 10' }, children: [path] });
  pageOf(definition).blocks.push(
    ...[png, png, jpeg, drawing].map(
      (asset, i): Block => ({
        ...{ id: `image-${i}`, type: 'image', asset, alt: 'Emblème', group: null, mode: 'locked' },
        ...{ tone: 'original', crop: { x: 0, y: 0, width: 1, height: 1 } },
        placement: { ...free(225, 25), rect: { x: 15 + 45 * i, y: 225, width: 25, height: 25 } },
      }),
    ),
  );
  return definition;
}
// The PNG once for its two blocks, and the JPEG. The other pages of an atlas have none.
const IMAGES = 2 * REPAIRS.length;
const imagesIn = (file: Buffer) => file.toString('latin1').match(/\/Subtype\s*\/Image\b/g)?.length ?? 0;
for (const pdf of [undefined, 'pdf-accessible', 'pdf-printer'])
  test(`a page with images: the archive has them for each entity, ${pdf ?? 'pdf'}`, async ({
    page,
    world,
  }) => {
    test.skip(pdf === 'pdf-printer' && hasNoGhostscript(), 'no Ghostscript here');
    const more = { output: 'zip', ...(pdf && { pdf }) };
    const job = await launched(world, more, await withImages(page, world, model()));
    expect(await endOf(world, job)).toEqual({ state: 'done', failure: null, done: 6 });
    const [{ id }] = await world.query('select id from files');
    const sent = await world.ask('demo', 'GET', `/api/files/${id}`);
    // Nothing is compressed again in the archive.
    expect(imagesIn(Buffer.from(await sent.arrayBuffer()))).toBe(IMAGES);
  });
test('a page with images and maps: one PDF', async ({ page, context, world }) => {
  await connect(context, world);
  await openPanel(page, world, await withImages(page, world, mapped()));
  await expect(button(page, 'Continuer')).toBeEnabled({ timeout: 60_000 });
  const job = await agreed(page, context, world);
  expect(await endOf(world, job)).toEqual({ state: 'done', failure: null, done: 6 });
  const [{ id }] = await world.query('select id from files');
  const sent = await world.ask('demo', 'GET', `/api/files/${id}`);
  const file = Buffer.from(await sent.arrayBuffer());
  expect(await wordsOf(file)).toHaveLength(9);
  expect(imagesIn(file)).toBe(IMAGES);
});
test('the same page is exported as each file: the service takes what the SDK prints', async ({
  page,
  context,
  world,
}) => {
  await connect(context, world);
  const definition = mapped();
  // Each with its groups, its labels and its own background.
  const others = [WEBMAPS.groups, WEBMAPS.simple];
  for (const [i, block] of pageOf(definition)
    .blocks.filter(({ type }) => type === 'map')
    .entries())
    if (block.type === 'map' && i > 0) Object.assign(block, { webmap: others[i - 1], layers: [] });
  await page.goto(`/e/${await saved(world, definition)}`);
  await button(page, 'Se connecter').click();
  await expect(page.locator('[data-map="picture"]')).toHaveCount(3, { timeout: 60_000 });
  await button(page, 'Exporter…').click();
  const dialog = page.getByRole('dialog', { name: 'Exporter la page' });
  const outputs = ['pdf', 'pdf-accessible', 'svg'];
  for (const output of outputs) {
    await dialog.getByRole('combobox', { name: 'Fichier' }).selectOption(output);
    const file = page.waitForEvent('download', { timeout: 60_000 });
    await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
    await Promise.race([
      file,
      dialog
        .getByRole('alert')
        .innerText({ timeout: 60_000 })
        .then((said) => Promise.reject(new Error(`${output}: ${said}`))),
    ]);
  }
  expect(await world.query('select output from exports order by created_at')).toEqual(
    outputs.map((output) => ({ output })),
  );
});
test('a threshold on the layer of a map, published in the middle: no file', async ({
  page,
  context,
  world,
}) => {
  await connect(context, world);
  await openPanel(page, world, mapped());
  await expect(button(page, 'Continuer')).toBeEnabled({ timeout: 60_000 });
  const id = await agreed(page, context, world);
  await expect
    .poll(() => world.maps.prints.length, { timeout: 60_000, intervals: [50] })
    .toBeGreaterThanOrEqual(2);
  // An indicator that the page does not read.
  const source = { ...LOCATED.source, layerUrl: ADDRESSES.zones };
  const content = { ...LOCATED, id: 'zones-hidden', disclosureThreshold: 5, source };
  const published = await world.ask('cedar', 'POST', '/api/catalogue/indicator', { base: null, content });
  expect(published.status).toBe(200);
  // The session of the job was renewed since: the map is seen all the same.
  world.oauth.accessTokens.clear();
  expect(await endOf(world, id)).toMatchObject({ state: 'failed', failure: 'protected' });
  await expect.poll(() => leftIn(world)).toEqual(NOTHING);
});
test.describe('a zoning without outlines', () => {
  test.use({ hasShapes: false });
  test('a map that must be framed on the entity: refused before the agreement', async ({
    page,
    context,
    world,
  }) => {
    await connect(context, world);
    const dialog = await openPanel(page, world, mapped());
    await expect(dialog).toContainText('le zonage « zones » n’a pas de contours', { timeout: 60_000 });
    await expect(button(page, 'Continuer')).toBeDisabled();
    expect(await world.query('select id from jobs')).toEqual([]);
  });
});
test('a service stopped, then killed, in the middle: the atlas is whole, and counted once', async ({
  world,
}) => {
  const job = await launched(world);
  await pagesMade(world, 3);
  await world.stop();
  await world.start();
  await pagesMade(world, 6);
  await world.stop();
  // As a service that could not say that it stopped.
  await world.query(
    "update jobs set state = 'running', run = gen_random_uuid(), beat_at = now() - interval '2 minutes'",
  );
  await world.start();
  expect(await endOf(world, job)).toMatchObject({ state: 'done', done: 6 });
  expect(await leftIn(world)).toEqual(WHOLE);
});
test('a token that ends in the middle is renewed; a session that the Portal ends stops the atlas', async ({
  world,
}) => {
  const first = await launched(world);
  await pagesMade(world, 3);
  world.oauth.accessTokens.clear();
  expect(await endOf(world, first)).toMatchObject({ state: 'done' });
  expect(await leftIn(world)).toEqual(WHOLE);

  const made = world.rendered.filter((path) => path === '/render').length;
  const second = await launched(world);
  await pagesMade(world, made + 3);
  world.oauth.options.failure = 'refused';
  world.oauth.accessTokens.clear();
  expect(await endOf(world, second)).toMatchObject({ state: 'failed', failure: 'session' });
  // The service takes its pages away just after its end.
  await expect.poll(() => leftIn(world)).toEqual(WHOLE);
});
test('a threshold published in the middle: no file', async ({ world }) => {
  const job = await launched(world);
  await pagesMade(world, 4);
  const content = { ...LOCATED, version: 2, disclosureThreshold: 5 };
  const change = { base: { id: LOCATED.id, version: 1 }, content };
  const published = await world.ask('cedar', 'POST', '/api/catalogue/indicator', change);
  expect(published.status).toBe(200);
  expect(await endOf(world, job)).toMatchObject({ state: 'failed', failure: 'protected' });
  // The service takes its pages away just after its end.
  await expect.poll(() => leftIn(world)).toEqual(NOTHING);
});
test('cancelled by its author, and by nobody else', async ({ world }) => {
  const job = await launched(world);
  await pagesMade(world, 3);
  expect((await world.ask('basil', 'GET', `/api/jobs/${job}`)).status).toBe(404);
  expect((await world.ask('basil', 'DELETE', `/api/jobs/${job}`)).status).toBe(404);
  await world.ask('demo', 'DELETE', `/api/jobs/${job}`);
  expect(await endOf(world, job)).toMatchObject({ state: 'cancelled' });
  await expect.poll(() => leftIn(world)).toEqual(NOTHING);
});
