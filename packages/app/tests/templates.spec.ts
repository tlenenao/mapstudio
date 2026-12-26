import {
  type Block,
  type Definition,
  FORMATS,
  formatIdSchema,
  MAP_TEMPLATES,
  newDefinition,
  pageOf,
  type SlotId,
  TEMPLATES,
} from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { test } from './definitions.ts';
import { expect, expectAccessible, test as guarded } from './fixtures.ts';
import type { Content, Shown, Told } from './pages/templates.tsx';
import { signIn } from './portal.ts';

const show = (page: Page, shown: Shown) =>
  page.evaluate((one) => (window as unknown as { show(shown: Shown): Promise<Told> }).show(one), shown);

// A directory: also writes what each page looks like, for a person to judge.
const { SHOTS } = process.env;
for (const { ref, name } of [...TEMPLATES, ...MAP_TEMPLATES])
  guarded(
    `${name}${ref.endsWith('@1') ? '' : ', with a map of the Portal'}: what it expects fits, in every format`,
    async ({ page }) => {
      guarded.setTimeout(180_000);
      await page.goto('/tests/pages/templates.html');
      await page.waitForFunction(() => 'show' in window);
      const contents: Content[] = ['typical', 'long', 'sparse'];
      const wrong: string[] = [];
      for (const format of formatIdSchema.options)
        for (const content of contents) {
          const skin = { typical: 'editorial@1', long: 'sober@1', sparse: 'institutional@1' }[content];
          const told = await show(page, { template: ref, format, density: 'auto', skin, content });
          const at = `${format}-${content}`;
          for (const { block, kind } of told.problems)
            if (kind !== 'missing-source' && !(content === 'long' && kind === 'chart'))
              wrong.push(`${at}: ${block} ${kind}`);
          const written = await page.locator('#root').textContent();
          expect(written).toContain('Les ateliers');
          if (/trop petit|…/.test(written ?? '')) wrong.push(`${at}: something is cut or too small`);
          if (!SHOTS) continue;
          const { width, height } = FORMATS[format];
          await page.setViewportSize({ width: 1000, height: Math.ceil((1000 * height) / width) });
          await page.locator('#root svg, #root > *').first().waitFor();
          await page.evaluate(() => document.fonts.ready);
          await page
            .locator('#root > *')
            .first()
            .screenshot({ path: `${SHOTS}/${ref.replace('@', '-')}-${at}.png` });
        }
      expect(wrong).toEqual([]);
    },
  );

guarded('the grid of a new page: every block added fits, in every format', async ({ page }) => {
  guarded.setTimeout(180_000);
  await page.goto('/tests/pages/templates.html');
  await page.waitForFunction(() => 'show' in window);
  const wrong: string[] = [];
  for (const format of formatIdSchema.options)
    for (const order of ['map', 'charts'] as const)
      for (const count of [2, 4, 6, 8]) {
        const { problems } = await show(page, {
          ...{ template: 'grid@2', format, density: 'auto', skin: 'default@1', content: 'typical' },
          added: { order, count },
        });
        for (const { block, kind } of problems)
          if (kind !== 'missing-source') wrong.push(`${format} ${order} ${count}: ${block} ${kind}`);
      }
  expect(wrong).toEqual([]);
});

guarded(
  'the grid of a new page: five figures with the key points, and no chart too small on a banner',
  async ({ page }) => {
    guarded.setTimeout(180_000);
    await page.goto('/tests/pages/templates.html');
    await page.waitForFunction(() => 'show' in window);
    const grid = { template: 'grid@2', density: 'auto', skin: 'default@1', content: 'long' } as const;
    const wrong: string[] = [];
    for (const format of formatIdSchema.options)
      for (const count of [8, 9, 12]) {
        const { problems } = await show(page, { ...grid, format, added: { order: 'mixed', count } });
        for (const { block, kind } of problems)
          if (kind !== 'missing-source') wrong.push(`${format} ${count}: ${block} ${kind}`);
      }
    expect(wrong).toEqual([]);
    const { problems } = await show(page, { ...grid, format: 'banner', added: { order: 'many', count: 11 } });
    expect(problems.some(({ kind }) => kind === 'unplaced')).toBe(true);
    await expect(page.getByText('trop petit')).toHaveCount(0);
  },
);

const ID = '00000000-0000-4000-8000-000000000001';
const text = (id: string, slot: SlotId, order: number, role: 'title' | 'body' = 'body'): Block => ({
  ...{ id, mode: 'locked', alt: null, group: null, type: 'text', role },
  text: [{ kind: 'body', align: 'left', runs: [{ text: `Le texte ${id}` }] }],
  placement: { mode: 'grid', slot, order, span: null },
});
const seeded = (ref = 'grid@1', ...more: Block[]): Definition => {
  const definition = newDefinition('page-1');
  definition.template.ref = ref;
  pageOf(definition).blocks = [
    text('title', 'banner', 0, 'title'),
    text('a', 'main', 0),
    text('b', 'side', 0),
    ...more,
  ];
  return definition;
};
const group = (page: Page, name: string) => page.getByRole('radiogroup', { name, exact: true });
const choice = (page: Page, of: string, name: string) =>
  group(page, of).getByRole('radio', { name, exact: true });
const settings = (page: Page) => page.getByRole('complementary', { name: 'Réglages' });
const online = (page: Page) => page.evaluate(() => void dispatchEvent(new Event('online')));
const frames = (page: Page) =>
  page.locator('[data-frame]').evaluateAll((all) => all.map((one) => one.getAttribute('data-frame')).sort());
const undo = (page: Page) => page.getByRole('button', { name: 'Annuler (Ctrl+Z)', exact: true });
async function open(page: Page) {
  await page.goto(`/e/${ID}`);
  await signIn(page);
  await expect(group(page, 'Gabarit')).toBeVisible();
}

test('a click changes the template, keeps every block, and one step goes back', async ({ page, service }) => {
  service.seed(ID, seeded());
  await open(page);
  await expect(choice(page, 'Gabarit', 'Grille')).toBeChecked();
  await expect(group(page, 'Gabarit').getByRole('radio')).toHaveCount(TEMPLATES.length + 2);
  await expectAccessible(page);
  for (const { name, ref } of TEMPLATES) {
    await choice(page, 'Gabarit', name).click();
    await expect(choice(page, 'Gabarit', name)).toBeChecked();
    await expect.poll(() => frames(page), ref).toEqual(['a', 'b', 'title']);
    await undo(page).click();
    await expect(choice(page, 'Gabarit', 'Grille')).toBeChecked();
  }
  await choice(page, 'Gabarit', 'Panorama').click();
  await online(page);
  await expect.poll(() => service.find(ID).definition.template.ref).toBe('overview@1');
  await undo(page).click();
  await online(page);
  await expect.poll(() => service.find(ID).definition).toEqual(seeded());
});
test('the first grid is only offered to the pages that have it', async ({ page, service }) => {
  service.seed(ID, seeded('grid@2'));
  await open(page);
  await expect(choice(page, 'Gabarit', 'Grille équilibrée')).toBeChecked();
  await expect(group(page, 'Gabarit').getByRole('radio')).toHaveCount(TEMPLATES.length + 1);
  await expect(choice(page, 'Gabarit', 'Grille')).toHaveCount(0);
});
test('the arrows choose the template, the format and the density', async ({ page, service }) => {
  service.seed(ID, seeded('overview@1'));
  await open(page);
  await choice(page, 'Gabarit', 'Panorama').focus();
  await page.keyboard.press('ArrowRight');
  await expect(choice(page, 'Gabarit', 'Évolution')).toBeFocused();
  await expect(choice(page, 'Gabarit', 'Évolution')).toBeChecked();
  await choice(page, 'Format', 'A4 portrait').focus();
  await page.keyboard.press('ArrowRight');
  await expect(choice(page, 'Format', 'A4 paysage')).toBeChecked();
  await choice(page, 'Densité', 'Automatique').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(choice(page, 'Densité', 'Dense')).toBeChecked();
  await online(page);
  await expect
    .poll(() => service.find(ID).definition)
    .toMatchObject({
      template: { ref: 'change@1', density: 'dense' },
      parameters: { format: 'a4-landscape' },
    });
  await expectAccessible(page);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(choice(page, 'Gabarit', 'Panorama')).toBeChecked();
  await online(page);
  await expect.poll(() => service.find(ID).definition).toEqual(seeded('overview@1'));
});
test('a block without a place is named, with what to do', async ({ page, service }) => {
  // The footer has one row.
  const wide = (id: string, order: number): Block => ({
    ...text(id, 'footer', order),
    placement: { mode: 'grid', slot: 'footer', order, span: { cols: 12, rows: 1 } },
  });
  const start = seeded('grid@1', wide('y', 0), wide('z', 1));
  service.seed(ID, start);
  await open(page);
  const lost = page.getByRole('region', { name: 'Un bloc n’a pas de place sur cette page' });
  await expect(lost).toContainText('Le texte z');
  expect(await frames(page)).not.toContain('z');
  await expectAccessible(page);
  await lost.getByRole('button', { name: /Placer ailleurs/ }).press('Enter');
  await expect(lost).toHaveCount(0);
  await expect.poll(() => frames(page)).toContain('z');
  await undo(page).click();
  await expect(lost).toBeVisible();
  await online(page);
  await expect.poll(() => service.find(ID).definition).toEqual(start);
});
test('a template that is gone leaves the page visible, says so, and is kept', async ({ page, service }) => {
  service.seed(ID, seeded('gone@4'));
  await open(page);
  await expect(page.getByText(/Le gabarit de cette infographie n’est plus disponible/)).toBeVisible();
  await expect(page.locator('[data-block="a"]')).toBeVisible();
  await expect(group(page, 'Gabarit').getByRole('radio', { checked: true })).toHaveCount(0);
  expect(service.find(ID).definition).toEqual(seeded('gone@4'));
  await choice(page, 'Gabarit', 'Dossier').click();
  await expect(settings(page).getByText(/n’est plus disponible/)).toHaveCount(0);
});
test('the keyboard moves a block into a slot that had given its place', async ({ page, service }) => {
  const start = seeded('overview@1');
  pageOf(start).blocks = [text('title', 'banner', 0, 'title'), text('a', 'main', 0), text('b', 'main', 1)];
  service.seed(ID, start);
  await open(page);
  await page.locator('[data-frame="a"]').focus();
  // On this page, `side` is over `main`.
  await page.keyboard.press('ArrowUp');
  await online(page);
  await expect
    .poll(() => pageOf(service.find(ID).definition).blocks[1]?.placement)
    .toMatchObject({ slot: 'side', order: 0 });
  await expect.poll(() => frames(page)).toEqual(['a', 'b', 'title']);
});
