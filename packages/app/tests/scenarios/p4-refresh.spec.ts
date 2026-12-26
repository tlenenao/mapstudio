import { type Indicator, newDefinition, pageOf } from '@mapstudio/core';
import { type LayerRow, REPAIRS } from '@mapstudio/data/testing';
import { addSources, dataBlock } from '../../src/blocks/data-blocks.ts';
import { test as served } from '../definitions.ts';
import { expect } from '../fixtures.ts';
import { signIn } from '../portal.ts';
import { isTimed, listen, measure, untilShown } from './measure.ts';

const test = served.extend({ fixedClock: false });
test.setTimeout(isTimed ? 120_000 : 30_000);

const ID = '00000000-0000-4000-8000-000000000001';
const ROWS = Array.from(
  { length: 1310 },
  (_, i): LayerRow => ({
    ...{ OBJECTID: i + 1, zone_code: 'Z1', zone_name: 'Zone 1', outcome: 'fixed', parts: 1, wait_min: 5 },
    repaired_on: Date.UTC(2024, 5, 1 + (i % 28)),
  }),
);

// The comparison with the edition before, and what is frozen, are tested by refresh.spec.ts.
test('P4 the draft of an infographic to refresh', async ({ page, portal, service }) => {
  const indicators = Array.from(
    { length: 8 },
    (_, i): Indicator => ({
      ...REPAIRS,
      ...{ id: `figure-${i}`, name: `Atelier ${i}` },
      source: { ...REPAIRS.source, layerUrl: `${REPAIRS.source.layerUrl}${i}` },
    }),
  );
  portal.indicators = indicators;
  portal.tables = Object.fromEntries(indicators.map(({ source }) => [source.layerUrl, ROWS]));
  const definition = newDefinition('page-1');
  definition.title = { mode: 'locked', text: 'Bilan' };
  definition.parameters.period = { kind: 'year', year: 2024 };
  definition.refresh.every = 'year';
  for (const [i, indicator] of indicators.entries())
    pageOf(definition).blocks.push({
      ...dataBlock('kpi', `kpi-${i}`, indicator),
      placement: {
        mode: 'free',
        rect: { x: 15 + 95 * (i % 2), y: 15 + 45 * Math.floor(i / 2), width: 85, height: 40 },
        ...{ rotation: 0, z: i, slot: null, density: null },
      },
    });
  addSources(definition, 'sources');
  service.seed(ID, definition);
  service.refreshes.push({ id: ID, title: 'Bilan', every: 'year', isRolling: true, lastEdition: null });
  await listen(page);
  await page.goto('/');
  await signIn(page);
  const draft = 'section[aria-label="Brouillon du jour"]';
  const filled = indicators.map((_, i) => `:has([data-block="kpi-${i}"] [role="img"])`).join('');
  await measure(page, 'P4 Draft of the day, 8 layers', 10_000, () =>
    untilShown(page, draft + filled, () => page.getByRole('link', { name: /à actualiser$/ }).click()),
  );
  await expect(
    page.getByRole('region', { name: 'Brouillon du jour' }).getByRole('img', { name: /: 1 310, / }),
  ).toHaveCount(8);
  expect(portal.queries.length).toBeGreaterThanOrEqual(8);
});
