// Ten web maps as people save them, all invented: what the map SDK says of their layers, what the print is told of
// them, and what is asked of the servers. Without network. After a new version of the SDK, a difference is read, then
// kept with `--update-snapshots` if it is wanted.
import { readdirSync, readFileSync } from 'node:fs';
import type { MapState } from '@mapstudio/map';
import { CENTER, type Maps, simulateMaps } from './arcgis.ts';
import { test as base, expect } from './fixtures.ts';
import type { MapViewPage } from './pages/map-view.ts';
import { expectNoLeak, type Portal, simulatePortal } from './portal.ts';

const test = base.extend<{ portal: Portal; maps: Maps }>({
  portal: async ({ context }, use) => {
    const portal = await simulatePortal(context);
    await context.exposeFunction('authorize', (url: string) => portal.oauth.authorize(url));
    await use(portal);
  },
  maps: async ({ context, portal }, use) => use(await simulateMaps(context, portal)),
});
test.use({
  fixedClock: false,
  // As in map-editor.spec.ts: no graphics card on the machines of the tests.
  launchOptions: {
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  },
});
test.describe.configure({ timeout: 90_000 });

const FOLDER = new URL('./reference-maps/', import.meta.url);
const NAMES = readdirSync(FOLDER).map((file) => file.replace(/\.json$/, ''));
type Harness = { view: MapViewPage };

test('there are ten of them', () => expect(NAMES).toHaveLength(10));

for (const name of NAMES)
  test(`the web map is read as before: ${name}`, async ({ page, portal, maps }) => {
    const data = JSON.parse(readFileSync(new URL(`${name}.json`, FOLDER), 'utf8'));
    const state: MapState = {
      ...{ webmap: maps.addWebMap(name, data), rotation: 0, wkid: null, widthMm: 90, where: {}, layers: [] },
      extent: { x: CENTER[0], y: CENTER[1], wkid: 3857, scale: 400_000 },
      basemap: { source: { from: 'none' }, opacity: 1, grey: false },
    };
    await page.goto('/tests/pages/map-view.html');
    await page.waitForFunction(() => 'view' in window);
    const read = await page.evaluate(async (state) => {
      const { view } = window as unknown as Harness;
      await view.signIn();
      await view.start();
      view.frame(90, 60);
      const opened = await view.open(state);
      return { opened, layers: view.layers(), print: view.printFacts() };
    }, state);
    // What is asked of which layer, and with which filter. Neither how many times nor by which part of the ground.
    const requests = maps.requests
      .filter(({ url }) => url.includes('/Atlas/'))
      .map(({ method, url, params }) =>
        [
          method,
          url.split('/Atlas/')[1],
          `where=${params.where ?? ''}`,
          `fields=${params.outFields ?? ''}`,
        ].join(' '),
      );
    const all = { ...read, requests: [...new Set(requests)].toSorted() };
    expect(`${JSON.stringify(all, null, 2)}\n`).toMatchSnapshot(`${name}.txt`);
    await expectNoLeak(page, portal);
  });
