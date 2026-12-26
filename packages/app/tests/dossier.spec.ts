import { writeFileSync } from 'node:fs';
import type { ComputedDocument, ExportRequest } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { signIn } from './portal.ts';
import { openWorkshop, WORKSHOP } from './workshop.ts';

const NAME = 'Dossier de plusieurs pages';
const bar = (page: Page) => page.getByRole('region', { name: 'Pages', exact: true });
const pages = (page: Page) => bar(page).getByRole('option');
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });

async function toVariants(page: Page, format: string, subject = WORKSHOP): Promise<void> {
  await page.goto(`/new?subject=${subject}&period=month&format=${format}`);
  await signIn(page);
  await expect(page.getByRole('status')).toHaveText(/points de départ sont prêts\.$/, { timeout: 20_000 });
}
async function choose(page: Page): Promise<void> {
  const card = page.getByRole('main').getByRole('listitem').filter({ hasText: NAME });
  await card.getByRole('button', { name: /^Choisir/ }).click();
  await expect(pages(page)).toHaveCount(3);
}
const toExport = (page: Page) =>
  page.route('**/api/definitions/*/exports', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' }),
  );
/** What the service is asked to print. A folder: also kept there, to make the files that a person looks at. */
async function exported(page: Page, name: string): Promise<ComputedDocument> {
  const asked = page.waitForRequest('**/api/definitions/*/exports');
  await button(page, 'Exporter…').click();
  const dialog = page.getByRole('dialog', { name: /^Exporter/ });
  await dialog.getByRole('button', { name: 'Exporter', exact: true }).click();
  const { document } = (await asked).postDataJSON() as ExportRequest;
  await dialog.getByRole('button', { name: 'Fermer', exact: true }).click();
  const folder = process.env.SHOTS;
  if (folder) writeFileSync(`${folder}/${name}.json`, JSON.stringify(document));
  return document;
}
const wordsOf = ({ pages }: ComputedDocument) =>
  pages.map(({ blocks }) =>
    blocks
      .flatMap(({ content }) => (content.kind === 'text' ? content.paragraphs : []))
      .map(({ lines }) => lines.flatMap(({ runs }) => runs.map(({ text }) => text)).join(' '))
      .join('\n'),
  );

for (const format of ['a4-portrait', 'a4-landscape'])
  test(`${format}: from a subject to a document of three pages, then of two and four`, async ({
    page,
    portal,
    service,
  }) => {
    test.setTimeout(120_000);
    openWorkshop(portal);
    await toExport(page);
    await toVariants(page, format);
    await expect(page.getByRole('status')).toHaveText(/^4/);
    const card = page.getByRole('main').getByRole('listitem').filter({ hasText: NAME });
    await expect(card).toContainText('Trois pages');
    await expectAccessible(page);
    await choose(page);
    await expect(pages(page)).toHaveText([/pièces changées/, /Le détail/, /Les valeurs et la méthode/]);
    // All was there: no block waits, none is lost, and nothing is cut.
    for (const one of await pages(page).all()) {
      await one.click();
      await expect(one).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('region', { name: /pas de place/ })).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Page', exact: true })).not.toContainText(
        /trop petit|…|Chargement|pas affichée/,
      );
    }
    await pages(page).first().click();
    const names = { a: 'Sobre', b: 'Éditorial', c: 'Institutionnel' };
    for (const skin of process.env.SHOTS && format === 'a4-portrait' ? Object.values(names) : []) {
      await page.getByRole('radio', { name: skin }).click();
      await exported(page, `${format}-3-${skin}`);
    }
    const document = await exported(page, `${format}-3`);
    const [first, second, third] = wordsOf(document);
    expect(document.pages).toHaveLength(3);
    expect(first).toContain('Les réparations, les pièces changées et l’attente.');
    expect(first).toContain('Le détail');
    expect(second).not.toContain('Source');
    expect(third).toContain('Suivi des réparations');
    expect([...service.definitions.values()][0]?.definition.template.ref).toBe('dossier@1');

    await pages(page).nth(1).click();
    await bar(page).getByRole('button', { name: 'Dupliquer', exact: true }).click();
    await expect(pages(page)).toHaveCount(4);
    expect((await exported(page, `${format}-4`)).pages).toHaveLength(4);
    // The first and the last one: the sources stay.
    for (const left of [3, 2]) {
      await pages(page).nth(1).click();
      await pages(page).nth(1).press('Delete');
      await expect(pages(page)).toHaveCount(left);
    }
    expect((await exported(page, `${format}-2`)).pages).toHaveLength(2);
  });

for (const format of ['a4-portrait', 'a4-landscape'])
  test(`${format}: one indicator without a date still fills three pages`, async ({ page, portal }) => {
    openWorkshop(portal);
    await toExport(page);
    await toVariants(page, format, 'garden');
    await choose(page);
    const { pages: made } = await exported(page, `${format}-one`);
    expect(made).toHaveLength(3);
    for (const { blocks } of made)
      expect(blocks.some(({ content }) => content.kind === 'drawing')).toBe(true);
  });

test('it is not offered on another support', async ({ page, portal }) => {
  openWorkshop(portal);
  await toVariants(page, 'square');
  await expect(page.getByRole('main')).not.toContainText(NAME);
});
