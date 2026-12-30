import { type Block, type ExportRequest, exportRequestSchema, newDefinition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { type Images, test as served } from './definitions.ts';
import { expect, expectAccessible, flick, listbox } from './fixtures.ts';
import { signIn } from './portal.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const test = served.extend<{ ready: undefined }>({
  ready: [
    async ({ service }, use) => {
      service.seed(ID, newDefinition('page-1'));
      await use(undefined);
    },
    { auto: true },
  ],
});
// To look at them. Not kept otherwise.
const SHOTS = process.env.SHOTS;

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const blocks = (page: Page) => page.locator('[data-block]');
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true });
const ornament = (page: Page) => page.getByRole('checkbox', { name: 'Image décorative' });
const cropper = (page: Page) => page.getByRole('application', { name: /^Cadrage/ });
const picture = (page: Page) => blocks(page).locator('img');

async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(button(page, 'Image')).toBeVisible();
}
async function insert(page: Page, name: string) {
  await button(page, name).focus();
  await page.keyboard.press('Enter');
}
async function insertQr(page: Page, url: string) {
  await insert(page, 'QR code');
  await field(page, 'Adresse de la page').fill(url);
  await button(page, 'Ajouter le QR code').click();
}
async function choose(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: new RegExp(`${label}$`) }).click();
  await listbox(page).getByRole('option', { name: option, exact: true }).click();
}
async function give(page: Page, name: string, mimeType: string, content: string | Buffer) {
  const buffer = Buffer.from(content);
  await settings(page).locator('input[type=file]').setInputFiles({ name, mimeType, buffer });
}
/** A photograph of four colours, with a grey circle. */
async function photo(page: Page, width: number, height: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ width, height }) => {
      const canvas = new OffscreenCanvas(width, height);
      const pen = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      ['#b4470f', '#1f5a96', '#3a7d44', '#e3b23c'].forEach((color, i) => {
        pen.fillStyle = color;
        pen.fillRect(((i % 2) * width) / 2, (Math.floor(i / 2) * height) / 2, width / 2, height / 2);
      });
      pen.fillStyle = '#d0d0d0';
      pen.arc(width / 2, height / 2, height / 4, 0, 7);
      pen.fill();
      return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
    },
    { width, height },
  );
  return Buffer.from(base64, 'base64');
}
const LOGO =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="#0b6e4f"/>' +
  '<circle cx="30" cy="30" r="18" fill="#ffd166"/><path d="M60 45 80 15l20 30z" fill="#ffffff"/></svg>';
const saved = async (images: Images) => images.sent.length;

test('each kind of block is inserted with the keyboard, selected, and undone in one step', async ({
  page,
}) => {
  await open(page);
  // By family.
  for (const name of ['Chiffres et graphiques', 'Textes', 'Images et pictogrammes', 'Formes', 'QR code'])
    await expect(page.getByRole('group', { name, exact: true })).toBeVisible();
  const written = ['Sur-titre', 'Chapô', 'Citation', 'Note de méthode'];
  for (const name of ['Pictogramme', 'Image', 'Forme', ...written, 'Sources']) {
    await insert(page, name);
    // A text is written at once.
    if (written.includes(name)) {
      await expect(field(page, 'Texte')).toBeFocused();
      await page.keyboard.press('Escape');
      // The application writes these: they have no settings, and the button keeps the focus.
    } else if (name === 'Sources') await expect(button(page, name)).toBeFocused();
    else await expect(heading(page, name)).toBeFocused();
    await expect(blocks(page)).toHaveCount(1);
    await page.keyboard.press('Control+z');
    await expect(blocks(page)).toHaveCount(0);
  }
  await insert(page, 'QR code');
  await expect(field(page, 'Adresse de la page')).toHaveValue('');
  await expectAccessible(page);
  await field(page, 'Adresse de la page').focus();
  await page.keyboard.type('https://atelier.example/bilan');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'QR code')).toBeFocused();
  await expect(blocks(page)).toHaveCount(1);
  await expect(blocks(page)).toContainText('https://atelier.example/bilan');
  await page.keyboard.press('Control+z');
  await expect(blocks(page)).toHaveCount(0);
});

// React changes the page, then runs the effects: later, when the drawing took more than 5 ms. An insertion between both
// was taken for the one before: the focus went to a heading that was leaving, and was lost.
test('an insertion just after the panel is drawn keeps the focus', async ({ page }) => {
  await open(page);
  // A message comes alone, and draws the panel again.
  await page.route(/\/assets\/ObjectPanel-.*\.js/, (route) => route.abort());
  await page.evaluate(() => {
    const real = Node.prototype.insertBefore;
    const slow = function (this: Node, added: Node, before: Node | null) {
      real.call(this, added, before);
      if (added.isConnected && added.textContent === 'Les réglages n’ont pas pu être chargés.') {
        Node.prototype.insertBefore = real;
        const start = performance.now();
        while (performance.now() - start < 20);
        queueMicrotask(() => {
          for (const one of document.querySelectorAll('button'))
            if (one.textContent === 'QR code') one.click();
        });
      }
      return added;
    };
    Object.assign(Node.prototype, {
      insertBefore: slow,
      appendChild: function (this: Node, added: Node) {
        return slow.call(this, added, null);
      },
    });
  });
  await insert(page, 'Pictogramme');
  await expect(heading(page, 'QR code')).toBeFocused();
});

test('a pictogram is searched by a word, and its drawings may fail to load', async ({ page }) => {
  await open(page);
  await insert(page, 'Pictogramme');
  await field(page, 'Rechercher un pictogramme').fill('maison');
  const found = settings(page).getByRole('list', { name: 'Pictogrammes' }).getByRole('button');
  await expect(found.first()).toHaveAccessibleName(/maison/i);
  await expectAccessible(page);
  const before = await blocks(page).locator('svg').innerHTML();
  await found.first().click();
  await expect(found.first()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => blocks(page).locator('svg').innerHTML()).not.toBe(before);
  await choose(page, 'Couleur', 'Accent');
  // An ornament until the author says otherwise.
  await expect(ornament(page)).toBeChecked();
  await ornament(page).uncheck();
  await field(page, 'Texte alternatif').fill('Une maison');
  await field(page, 'Texte alternatif').blur();
  await expect(blocks(page).getByRole('img', { name: 'Une maison' })).toBeVisible();
  await field(page, 'Rechercher un pictogramme').fill('zzzz');
  await expect(settings(page)).toContainText('Aucun pictogramme pour ces mots.');
});

test('a hostile drawing runs nothing, opens no address, and is not sent', async ({ page, images }) => {
  await open(page);
  await insert(page, 'Image');
  const svg = (inside: string, on = '') =>
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"${on}>${inside}</svg>`;
  const shape = '<rect width="10" height="10" fill="#0b6e4f"/>';
  const refused: [string, RegExp][] = [
    [svg(`<script>window.hacked = 1</script>${shape}`), /contient un programme/],
    [svg(`<image href="https://spy.example/a.png" width="5" height="5"/>${shape}`), /PNG/],
    [svg(`<use xlink:href="https://spy.example/a.svg#x"/>${shape}`), /PNG/],
    [svg(`<style>@import url(https://spy.example/a.css);</style>${shape}`), /PNG/],
    [svg(`<rect width="10" height="10" fill="url(https://spy.example/a.svg#g)"/>`), /PNG/],
    [
      svg(
        '<foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="window.hacked=1"/></foreignObject>',
      ),
      /PNG/,
    ],
    [
      '<!DOCTYPE svg [<!ENTITY a SYSTEM "https://spy.example/a">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>',
      /quelque chose ailleurs/,
    ],
    // A part would be lost, and nobody told.
    [
      `<!DOCTYPE svg [<!ENTITY a SYSTEM "https://spy.example/a">]>${svg(`${shape}<g>&a;</g>`)}`,
      /quelque chose ailleurs/,
    ],
    [
      `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "https://spy.example/a.dtd">${svg(`${shape}&a;`)}`,
      /quelque chose ailleurs/,
    ],
    [svg('<g/>'), /n’est pas un SVG lisible/],
    [svg(`<g><g visibility="hidden">${shape}</g></g>`), /n’est pas un SVG lisible/],
    [svg('<g fill="none"><rect width="10" height="10"/></g>'), /n’est pas un SVG lisible/],
    [svg('<rect width="9" height="9" style="background:url(https://spy.example/a.png)"/>'), /ailleurs/],
    ['<svg', /n’est pas un SVG lisible/],
    [svg('<g>'.repeat(5) + shape + ' '.repeat(1_000_001) + '</g>'.repeat(5)), /trop de détails/],
  ];
  for (const [content, why] of refused) {
    await give(page, 'logo.svg', 'image/svg+xml', content);
    await expect(settings(page).getByRole('alert')).toHaveText(why);
  }
  expect(images.sent).toEqual([]);
  // A handler is left out, and the author is told.
  await give(
    page,
    'logo.svg',
    'image/svg+xml',
    svg(shape.replace('/>', ' onclick="window.hacked=1"/>'), ' onload="window.hacked=1"'),
  );
  await expect(settings(page)).toContainText('Certaines indications de ce dessin ont été laissées de côté');
  await expect(blocks(page).locator('svg rect')).toBeVisible();
  expect(images.sent).toEqual(['application/json']);
  expect([...images.stored.values()].join()).not.toMatch(/hacked|onload/);
  expect(await page.content()).not.toMatch(/hacked|spy\.example/);
  expect(await page.evaluate(() => 'hacked' in window)).toBe(false);
  // Nor what only claims to be an image. The guard of the tests sees the addresses asked for.
  await give(page, 'photo.png', 'image/png', '<script>window.hacked=1</script>');
  await expect(settings(page).getByRole('alert')).toHaveText(/n’est pas une image lisible/);
});

test('an image is described, cropped with the keyboard and the pointer, and never sent twice', async ({
  page,
  images,
}) => {
  await open(page);
  await insert(page, 'Image');
  await expect(settings(page)).toContainText('aucune image n’est choisie');
  await give(page, 'photo.png', 'image/png', await photo(page, 600, 400));
  await expect(settings(page)).toContainText('L’image est prête.');
  await expect(picture(page)).toBeVisible();
  // The notice leads to the field.
  await button(page, 'Décrire l’image').click();
  await expect(field(page, 'Texte alternatif')).toBeFocused();
  await page.keyboard.type('Un atelier vu de haut');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Décrire l’image')).toBeHidden();
  await expectAccessible(page);

  const whole = await picture(page).getAttribute('src');
  await button(page, 'Cadrer plus serré').click();
  await expect(cropper(page)).toHaveAccessibleName(/90 % de la largeur, 90 % de la hauteur/);
  await expect(picture(page)).not.toHaveAttribute('src', whole ?? '');
  await cropper(page).focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(cropper(page)).toHaveAccessibleName(/89 % de la largeur, 90 % de la hauteur/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('+');
  await expect(cropper(page)).toHaveAccessibleName(/80 % de la largeur, 81 % de la hauteur/);
  await button(page, 'Image entière').click();
  await expect(cropper(page)).toHaveAccessibleName(/100 % de la largeur, 100 % de la hauteur/);
  // Once the panel no longer moves: a place that is read before is no longer that of the image.
  await cropper(page).hover();
  const { x, y, width, height } = (await cropper(page).boundingBox()) as {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  await page.mouse.move(x + width * 0.25, y + height * 0.25);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.75, y + height * 0.75, { steps: 4 });
  await page.mouse.up();
  await expect(cropper(page)).toHaveAccessibleName(/50 % de la largeur, 50 % de la hauteur/);
  // Exactly the crop of before, then that of after.
  await page.keyboard.press('Control+z');
  await expect(cropper(page)).toHaveAccessibleName(/100 % de la largeur, 100 % de la hauteur/);
  await page.keyboard.press('Control+Shift+z');
  await expect(cropper(page)).toHaveAccessibleName(/50 % de la largeur, 50 % de la hauteur/);
  // As quick as the hand: the screen has drawn nothing of it when the button is released.
  await button(page, 'Image entière').click();
  await expect(cropper(page)).toHaveAccessibleName(/100 % de la largeur, 100 % de la hauteur/);
  await flick(cropper(page), [0.2, 0.2], [0.6, 0.6]);
  await expect(cropper(page)).toHaveAccessibleName(/40 % de la largeur, 40 % de la hauteur/);
  expect(await saved(images)).toBe(1);
  // One click: nothing is asked any more.
  await ornament(page).check();
  await expect(field(page, 'Texte alternatif')).toBeHidden();
  await expect(button(page, 'Décrire l’image')).toBeHidden();
});

test('an ordinary drawing with its own entities is taken', async ({ page }) => {
  await open(page);
  await insert(page, 'Image');
  await give(
    page,
    'logo.svg',
    'image/svg+xml',
    `<!DOCTYPE svg [<!ENTITY ns "http://www.w3.org/2000/svg"><!ENTITY green "#0b6e4f">]><svg xmlns="&ns;" viewBox="0 0 9 9"><desc>A &amp; B &#233;</desc><rect width="9" height="9" fill="&green;"/></svg>`,
  );
  await expect(blocks(page).locator('svg rect')).toHaveAttribute('fill', '#0b6e4f');
});

test('a small image is told to be blurred, until its frame is reduced', async ({ page }) => {
  await open(page);
  await insert(page, 'Image');
  await give(page, 'photo.png', 'image/png', await photo(page, 300, 200));
  await expect(settings(page)).toContainText('elle peut paraître floue');
  await button(page, 'Réduire le cadre').click();
  await expect(settings(page)).not.toContainText('elle peut paraître floue');
  await expect(button(page, 'Réduire le cadre')).toBeHidden();
});

test('a drawing is shown in one tint', async ({ page }) => {
  await open(page);
  await insert(page, 'Image');
  await give(page, 'logo.svg', 'image/svg+xml', LOGO);
  const color = () => blocks(page).locator('svg rect').first().getAttribute('fill');
  await expect.poll(color).toBe('#0b6e4f');
  await choose(page, 'Couleurs', 'Une seule teinte, celle de l’habillage');
  await expect.poll(color).not.toBe('#0b6e4f');
});

test('a shape goes behind what is already in its slot', async ({ page, service }) => {
  await open(page);
  await insert(page, 'Texte');
  // It takes the keys once it is loaded: a key pressed before would go to the text.
  await expect(
    page.getByRole('textbox', { name: /^Texte/ }).and(page.locator('[contenteditable]')),
  ).toBeFocused();
  await insert(page, 'Forme');
  await choose(page, 'Remplissage', 'Motif');
  await choose(page, 'Motif', 'Points');
  await expectAccessible(page);
  await choose(page, 'Remplissage', 'Dégradé');
  await choose(page, 'Deuxième couleur', 'Accent');
  await choose(page, 'Forme', 'Flèche');
  await expectAccessible(page);
  // Sends now what waits.
  await page.evaluate(() => void dispatchEvent(new Event('online')));
  await expect
    .poll(() => service.find(ID).definition.pages[0]?.blocks.find(({ type }) => type === 'shape'))
    .toMatchObject({ shape: 'arrow', paint: { kind: 'gradient' }, placement: { order: 0 } });
});

test('the address of a QR code is only that of a web page', async ({ page }) => {
  await open(page);
  await insertQr(page, 'javascript:alert(1)');
  const wrong = 'Écrivez l’adresse d’une page web';
  await expect(settings(page)).toContainText(wrong);
  await expect(blocks(page)).toHaveCount(0);
  // Few characters, but too many bytes.
  await field(page, 'Adresse de la page').fill(`https://atelier.example/${'é'.repeat(450)}`);
  await button(page, 'Ajouter le QR code').click();
  await expect(settings(page)).toContainText('trop longue pour un QR code');
  await expect(blocks(page)).toHaveCount(0);
  await field(page, 'Adresse de la page').fill('atelier.example/bilan');
  await button(page, 'Ajouter le QR code').click();
  await expect(blocks(page)).toContainText('https://atelier.example/bilan');
  await field(page, 'Adresse de la page').fill('data:text/html,1');
  await field(page, 'Adresse de la page').blur();
  await expect(settings(page)).toContainText(wrong);
  await expect(blocks(page)).toContainText('https://atelier.example/bilan');
  await field(page, 'Adresse de la page').fill('https://atelier.example/autre');
  await field(page, 'Adresse de la page').press('Enter');
  await expect(blocks(page)).toContainText('https://atelier.example/autre');
  await page.getByRole('checkbox', { name: 'Écrire l’adresse sous le QR code' }).uncheck();
  await expect(blocks(page)).not.toContainText('atelier.example');
  await expectAccessible(page);
});

const at = (
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  z = 1,
): Pick<Block, 'id' | 'mode' | 'alt' | 'group' | 'placement'> => ({
  ...{ id, mode: 'auto', alt: null, group: null },
  placement: { mode: 'free', slot: null, density: null, rect: { x, y, width, height }, rotation: 0, z },
});
const WHOLE = { x: 0, y: 0, width: 1, height: 1 };
/** One of each, with those that a printer finds hard. */
const everything = (photo: string, logo: string): Block[] => [
  {
    ...at('gradient', 12, 12, 186, 40, 0),
    type: 'shape',
    shape: 'rectangle',
    paint: { kind: 'gradient', from: null, to: null, direction: 'right' },
  },
  {
    ...at('pattern', 12, 58, 60, 30),
    type: 'shape',
    shape: 'rectangle',
    paint: { kind: 'pattern', pattern: 'lines', color: null },
  },
  {
    ...at('dots', 76, 58, 60, 30),
    type: 'shape',
    shape: 'rectangle',
    paint: { kind: 'pattern', pattern: 'dots', color: null },
  },
  { ...at('frame', 140, 58, 58, 30), type: 'shape', shape: 'frame', paint: { kind: 'solid', color: null } },
  { ...at('arrow', 12, 92, 90, 12), type: 'shape', shape: 'arrow', paint: { kind: 'solid', color: null } },
  { ...at('line', 108, 92, 90, 12), type: 'shape', shape: 'line', paint: { kind: 'solid', color: null } },
  { ...at('icon', 16, 16, 30, 30, 2), type: 'pictogram', icon: 'house', tint: 'primary' },
  {
    ...at('photo', 12, 110, 90, 60),
    type: 'image',
    asset: photo,
    crop: { x: 0.25, y: 0.25, width: 0.75, height: 0.75 },
    tone: 'original',
  },
  { ...at('tinted', 108, 110, 90, 60), type: 'image', asset: photo, crop: WHOLE, tone: 'monochrome' },
  { ...at('logo', 12, 176, 60, 30), type: 'image', asset: logo, crop: WHOLE, tone: 'original' },
  {
    ...at('logo-tinted', 76, 176, 60, 30),
    type: 'image',
    asset: logo,
    crop: { ...WHOLE, width: 0.5 },
    tone: 'monochrome',
  },
  { ...at('qr', 140, 176, 40, 48), type: 'qr', url: 'https://atelier.example/bilan' },
  {
    ...at('words', 60, 20, 130, 20, 3),
    ...{ type: 'text', role: 'quote', mode: 'locked' },
    text: [{ kind: 'body', align: 'left', runs: [{ text: 'On répare plus qu’on ne jette.' }] }],
  },
];

for (const [skin, name] of [
  ['editorial@1', 'editorial'],
  ['institutional@1', 'institutionnel'],
  ['sober@1', 'sobre'],
] as const)
  test(`what the editor shows is what is exported, ${name}`, async ({ page, service, images }) => {
    await open(page);
    // Sent as the application does, then on a page that holds one of each.
    await insert(page, 'Image');
    await give(page, 'photo.png', 'image/png', await photo(page, 1200, 800));
    await expect(picture(page)).toBeVisible();
    await give(page, 'logo.svg', 'image/svg+xml', LOGO);
    await expect(blocks(page).locator('svg rect')).toBeVisible();
    const [photograph = '', logo = ''] = [...images.stored.keys()];
    const definition = newDefinition('page-1');
    const other = '00000000-0000-4000-8000-000000000002';
    service.seed(other, {
      ...definition,
      title: { mode: 'auto', text: 'Atelier' },
      parameters: { ...definition.parameters, theme: skin },
      pages: [{ id: 'page-1', grid: null, blocks: everything(photograph, logo) }],
    });
    await page.goto(`/e/${other}`);
    await expect(blocks(page)).toHaveCount(13);
    await expect(picture(page)).toHaveCount(2);
    const requests: ExportRequest[] = [];
    await page.route('**/api/definitions/*/exports', (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
    });
    await button(page, 'Exporter…').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Exporter', exact: true }).click();
    await expect.poll(() => requests.length).toBe(1);
    // What the service checks.
    const request = exportRequestSchema.parse(requests[0]);
    await page.getByRole('dialog').getByRole('button', { name: 'Fermer' }).click();
    const drawn = () =>
      blocks(page).evaluateAll(async (all) =>
        Promise.all(
          all.map(async (block) => {
            const image = block.querySelector('img');
            // Its pixels: the policy lets nothing be fetched from an address of data.
            await image?.decode();
            const canvas = image && new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
            const pen = canvas?.getContext('2d');
            if (image) pen?.drawImage(image, 0, 0);
            const pixels = canvas && pen?.getImageData(0, 0, canvas.width, canvas.height).data;
            const digest = pixels && new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)).toHex();
            // The service gives the attributes in another order, which draws the same.
            const written = (one: Element): string =>
              `<${one.tagName} ${[...one.attributes].map(({ name, value }) => `${name}="${value}"`).sort()}>${
                one.children.length > 0 ? [...one.children].map(written).join('') : one.textContent
              }`;
            const svg = [...block.querySelectorAll('svg')].map(written).join('');
            return [(block as HTMLElement).dataset.block, svg, canvas?.width, canvas?.height, digest];
          }),
        ),
      );
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-${name}.png`, fullPage: true });
    const shown = await drawn();
    // The page that the renderer prints.
    await page.setViewportSize({ width: 794, height: 1123 });
    await page.goto('/render');
    await page.waitForFunction(() => window.mapstudioRender !== undefined);
    await page.evaluate(async (document) => {
      window.mapstudioRender?.(document);
      await window.mapstudioReady;
    }, request.document);
    expect(await drawn()).toEqual(shown);
    if (SHOTS) {
      await page.screenshot({ path: `${SHOTS}/export-${name}.png` });
      const { writeFile } = await import('node:fs/promises');
      await writeFile(`${SHOTS}/request-${name}.json`, JSON.stringify(request));
    }
  });

test('one block is exported as an SVG', async ({ page }) => {
  await open(page);
  await insertQr(page, 'https://atelier.example/bilan');
  const requests: ExportRequest[] = [];
  await page.route('**/api/definitions/*/exports', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  });
  await button(page, 'Exporter ce bloc en SVG').click();
  const dialog = page.getByRole('dialog', { name: 'Exporter un bloc' });
  await expect(dialog).toBeVisible();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  const request = exportRequestSchema.parse(requests[0]);
  expect(request).toMatchObject({ output: 'svg', block: expect.any(String) });
  await expect(dialog).toContainText('« QR code.svg »');
  // Without its block, there is nothing to export.
  await page.locator('[data-frame]').focus();
  await page.keyboard.press('Delete');
  await expect(blocks(page)).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
});

test('a saved block that cannot be drawn says so, and can be removed', async ({ page, service }) => {
  // No text is known to fail: this one is made to.
  await page.addInitScript(() => {
    const create = document.createTextNode;
    document.createTextNode = function (text) {
      if (text === 'Boum') throw new Error('broken');
      return create.call(this, text);
    };
  });
  const definition = newDefinition('page-1');
  // Saved before the editor refused such a long address.
  const url = `https://atelier.example/${'é'.repeat(450)}`;
  service.seed(ID, {
    ...definition,
    pages: [
      {
        id: 'page-1',
        grid: null,
        blocks: [
          {
            ...at('shape', 10, 90, 50, 30),
            type: 'shape',
            shape: 'rectangle',
            paint: { kind: 'solid', color: null },
          },
          { ...at('qr', 80, 10, 50, 60), type: 'qr', url },
          {
            ...{ ...at('text', 10, 10, 50, 30), type: 'text', role: 'body' },
            text: [{ kind: 'body', align: 'left', runs: [{ text: 'Boum' }] }],
          },
        ],
      },
    ],
  });
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(page.getByText('Bloc Boum : ce bloc n’a pas pu être dessiné.')).toBeVisible();
  await expect(page.getByText(/Bloc QR code.* : ce bloc n’a pas pu être dessiné\./)).toBeVisible();
  await expect(blocks(page)).toHaveCount(3);
  await expectAccessible(page);
  for (const [i, id] of ['text', 'qr'].entries()) {
    await page.locator(`[data-frame="${id}"]`).focus();
    await page.keyboard.press('Delete');
    await expect(blocks(page)).toHaveCount(2 - i);
  }
  await expect(page.getByText('n’a pas pu être dessiné')).toHaveCount(0);
});
