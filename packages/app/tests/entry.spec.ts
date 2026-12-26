import { entryUrl } from '@mapstudio/core';
import { LOCATED, ZONES } from '@mapstudio/data/testing';
import type { Page } from '@playwright/test';
import { test } from './definitions.ts';
import { expect, expectAccessible } from './fixtures.ts';
import { expectNoLeak, signIn } from './portal.ts';
import { openWorkshop } from './workshop.ts';

const LAYER = LOCATED.source.layerUrl;
const entity = { level: ZONES.id, code: 'Z01' };
const heading = (page: Page) => page.locator('h1:not([inert] h1)');
const link = (page: Page, name: string | RegExp) => page.getByRole('link', { name });
async function open(page: Page, entry: Partial<Parameters<typeof entryUrl>[1]>): Promise<void> {
  const address = entryUrl('https://app.example', { layer: LAYER, entity, filter: [], ...entry });
  await page.goto(address.slice('https://app.example'.length));
  await signIn(page);
  await expect(heading(page)).toBeVisible();
}

test('from a map, two clicks lead to the editor, and the filter is said to be left out', async ({
  page,
  portal,
  service,
}) => {
  openWorkshop(portal);
  // Only one subject on this layer.
  portal.indicators = portal.indicators.filter(({ subject }) => subject === LOCATED.subject);
  await open(page, { filter: [{ field: 'outcome', op: 'in', values: ['Jamais envoyé'] }] });
  await expect(heading(page)).toHaveText('Sur quel support');
  const note = page.getByText(/^Le filtre de votre carte n’est pas repris : les chiffres portent sur « /);
  await expect(note).toBeVisible();
  await expectAccessible(page);
  await link(page, 'Suivant').click();
  await expect(note).toBeVisible();
  await page
    .getByRole('button', { name: /^Choisir/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: 'Exporter…' })).toBeVisible();
  const [created] = [...service.definitions.values()];
  expect(created?.definition.parameters).toMatchObject({ entity });
  expect(decodeURIComponent(JSON.stringify(portal.queries))).not.toContain('Jamais envoyé');
  await expectNoLeak(page, portal);
});

test('of several subjects on the layer, only those are offered first', async ({ page, portal }) => {
  openWorkshop(portal);
  portal.indicators = portal.indicators.map((one) =>
    one.subject === 'garden'
      ? { ...one, source: { ...one.source, layerUrl: LAYER.replace(/\d+$/, '7') } }
      : one,
  );
  await open(page, {});
  await expect(heading(page)).toHaveText('Ce que vous voulez montrer');
  await expect(link(page, /Bibliothèque/).last()).toBeVisible();
  await expect(link(page, /Jardin partagé/)).toHaveCount(0);
  await expectAccessible(page);
  await link(page, 'Voir tous les sujets').click();
  await expect(link(page, /Jardin partagé/)).toBeVisible();
  await link(page, /Atelier vélo/).click();
  await expect(heading(page)).toHaveText('Où et quand');
  await expect(page).toHaveURL(/code=Z01/);
});

test('a layer of another server is never asked for', async ({ page, portal }) => {
  openWorkshop(portal);
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).hostname));
  await open(page, { layer: 'https://elsewhere.example/server/rest/services/Trap/FeatureServer/0' });
  await expect(heading(page)).toHaveText('Ce que vous voulez montrer');
  await expect(page.getByText('Aucun indicateur n’est publié pour cette couche.')).toBeVisible();
  await expect(link(page, /Jardin partagé/)).toBeVisible();
  await expectAccessible(page);
  expect(asked).not.toContain('elsewhere.example');
});
