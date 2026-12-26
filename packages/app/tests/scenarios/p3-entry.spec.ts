import { entryUrl } from '@mapstudio/core';
import { LOCATED, ZONES } from '@mapstudio/data/testing';
import { test as served } from '../definitions.ts';
import { expect } from '../fixtures.ts';
import { signIn } from '../portal.ts';
import { openWorkshop } from '../workshop.ts';
import { isTimed, listen, measure, untilShown } from './measure.ts';

const test = served.extend({ fixedClock: false });
test.setTimeout(isTimed ? 120_000 : 30_000);

// The way itself, with what it leaves out, is tested by entry.spec.ts.
test('P3 from an entry address, two clicks give a filled page', async ({ page, portal, service }) => {
  openWorkshop(portal);
  portal.indicators = portal.indicators.filter(({ subject }) => subject === LOCATED.subject);
  await listen(page);
  const entity = { level: ZONES.id, code: 'Z01' };
  const { pathname, search } = new URL(
    entryUrl('https://app.example', { layer: LOCATED.source.layerUrl, entity, filter: [] }),
  );
  await page.goto(pathname + search);
  await signIn(page);
  await expect(page.locator('h1:not([inert] h1)')).toHaveText('Sur quel support');

  await page.getByRole('link', { name: 'Suivant' }).click();
  const choose = page.getByRole('button', { name: /^Choisir/ }).first();
  await expect(choose).toBeEnabled();
  await measure(page, 'P3 Second click from an entry address, to the filled page', 2000, () =>
    untilShown(page, 'main section[aria-label="Page"] [data-block] [role="img"]', () => choose.click()),
  );
  await expect(page.getByRole('button', { name: 'Exporter…' })).toBeVisible();
  const created = [...service.definitions.values()];
  expect(created).toHaveLength(1);
  expect(created[0]?.definition.parameters).toMatchObject({ entity });
});
