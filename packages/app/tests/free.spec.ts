import { writeFile } from 'node:fs/promises';
import type { ComputedDocument, Definition } from '@mapstudio/core';
import type { Locator, Page } from '@playwright/test';
import { exportPdf } from '../../render/src/export-pdf.ts';
import { readFonts } from '../../render/src/files.ts';
import { documentToSvg } from '../../render/src/svg.ts';
import { blockOf, documentOf, lineOf, paragraphOf, textOf } from '../../render/src/testing/documents.ts';
import { textsIn } from '../../render/src/testing/pdf-text.ts';
import type { Composer } from '../src/page/compose.ts';
import { expect, expectAccessible, test } from './fixtures.ts';
import { recordFrames } from './frames.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: unknown[] };
        change: (label: string, recipe: (draft: Definition) => void) => void;
      };
    };
    composer: { current: Composer | null };
  };
};
type Free = Extract<Definition['pages'][0]['blocks'][0]['placement'], { mode: 'free' }>;
const URL = '/tests/pages/editor.html';
const open = async (page: Page, address = URL) => {
  await page.goto(address);
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
};
const placementOf = (page: Page, id: string) =>
  page.evaluate((id) => {
    const { history } = (window as unknown as Demo).editor.store.getState();
    return history.definition.pages[0]?.blocks.find((block) => block.id === id)?.placement as Free;
  }, id);
const place = (page: Page, id: string, next: Partial<Free>) =>
  page.evaluate(
    ([id, next]) =>
      (window as unknown as Demo).editor.store.getState().change('essai', (draft) => {
        const block = draft.pages[0]?.blocks.find((one) => one.id === id);
        if (block) Object.assign(block.placement, next);
      }),
    [id, next] as const,
  );
const steps = (page: Page) =>
  page.evaluate(() => (window as unknown as Demo).editor.store.getState().history.past.length);
const settled = (page: Page) =>
  page.evaluate(async () => {
    const composition = await (window as unknown as Demo).editor.composer.current?.settled();
    return composition?.document as ComputedDocument;
  });
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
// They are there for the block selected only.
const handle = (page: Page, id: string, kind: string) =>
  page.locator(`section:has([data-frame="${id}"][aria-pressed="true"]) [data-handle="${kind}"]`);
/** What a press on the middle of the handle would take. */
const hit = async (page: Page, id: string, kind: string) => {
  const { x, y } = await middle(handle(page, id, kind));
  return page.evaluate(
    ([x, y]) => {
      const found = document.elementFromPoint(x, y) as HTMLElement | null;
      return found?.dataset.handle ?? found?.dataset.frame ?? found?.tagName;
    },
    [x, y] as const,
  );
};
const status = (page: Page) => page.getByRole('status').first();
const middle = async (target: Locator) => {
  const box = await target.boundingBox();
  if (!box) throw new Error('not on the screen');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
/** Presses on it and moves, without releasing. */
async function pull(page: Page, target: Locator, dx: number, dy: number) {
  const { x, y } = await middle(target);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
}
const shot = async (page: Page, name: string) => {
  const folder = process.env.SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}.png` });
};
const advanced = (page: Page) => page.getByRole('button', { name: 'Avancé' });
const field = (page: Page, name: string) => page.getByRole('textbox', { name });

test('a block turned by 30 degrees is so in the PDF, for a reader too, and in the SVG', async ({ page }) => {
  await page.goto('/render');
  const said = (text: string) => textOf(paragraphOf({ lines: [lineOf({ runs: [{ text }] })] }));
  const document = documentOf([
    blockOf(said('Droit'), { id: 'straight' }),
    blockOf(said('Tourné'), { id: 'turned', rect: { x: 60, y: 120, width: 80, height: 40 }, rotation: 30 }),
    blockOf(said('Après'), { id: 'after', rect: { x: 10, y: 220, width: 80, height: 40 } }),
  ]);
  const making = {
    signal: new AbortController().signal,
    open: <T>(use: (page: Page) => Promise<T>) => use(page),
  };
  for (const profile of ['standard', 'accessible'] as const) {
    const texts = await textsIn(await exportPdf(making, document, profile));
    expect(texts.map(({ text }) => text)).toEqual(['Droit', 'Tourné', 'Après']);
    for (const [i, angle] of [0, 30, 0].entries()) expect(texts[i]?.angle).toBeCloseTo(angle, 1);
  }
  // The PNG is drawn from the PDF.
  expect(documentToSvg(document, await readFonts())).toContain('translate(60 120) rotate(30 40 20)');
});

test('a block leaves the grid without moving, then goes back, from the settings and with the keys', async ({
  page,
}) => {
  await open(page);
  await frame(page, 'note').click();
  await expect(page.getByRole('heading', { name: 'Position sur la page' })).toHaveCount(0);
  await advanced(page).click();
  const before = await frame(page, 'note').boundingBox();
  const detach = page.getByRole('button', { name: 'Détacher de la grille' });
  await detach.focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('détaché de la grille');
  const attach = page.getByRole('button', { name: 'Remettre dans la grille' });
  await expect(attach).toBeFocused();
  await settled(page);
  const after = await frame(page, 'note').boundingBox();
  for (const side of ['x', 'y', 'width', 'height'] as const)
    expect(after?.[side]).toBeCloseTo(before?.[side] ?? 0, 1);
  expect(await steps(page)).toBe(1);
  await field(page, 'Rotation, en degrés').fill('30');
  await page.keyboard.press('Enter');
  await field(page, 'Largeur, en mm').fill('2');
  await expect(page.getByText('Écrivez un nombre entre 5 et 2000.')).toBeVisible();
  await field(page, 'Largeur, en mm').fill('60,5');
  await page.keyboard.press('Enter');
  expect(await placementOf(page, 'note')).toMatchObject({ rotation: 30, rect: { width: 60.5 } });
  await expectAccessible(page);
  await attach.click();
  expect(await placementOf(page, 'note')).toMatchObject({ mode: 'grid', slot: 'side' });
  await page.keyboard.press('Control+z');
  expect(await placementOf(page, 'note')).toMatchObject({
    mode: 'free',
    slot: 'side',
    rotation: 30,
    rect: { width: 60.5 },
  });
  // Kept by the browser, not by the page.
  await page.reload();
  await frame(page, 'note').click();
  await expect(detach).toBeVisible();
});

test('the opposite corner of a turned block does not move while another is pulled', async ({ page }) => {
  await open(page);
  await place(page, 'badge', { rect: { x: 80, y: 120, width: 60, height: 40 }, rotation: 45 });
  await settled(page);
  await frame(page, 'badge').click();
  const corner = handle(page, 'badge', 'nw');
  const before = await middle(corner);
  await pull(page, handle(page, 'badge', 'se'), 10, 70);
  const during = await middle(corner);
  expect(Math.hypot(during.x - before.x, during.y - before.y)).toBeLessThan(0.5);
  expect((await placementOf(page, 'badge')).rect.width).toBe(60);
  await page.mouse.up();
  await settled(page);
  const after = await middle(corner);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(0.5);
  expect((await placementOf(page, 'badge')).rect.width).toBeGreaterThan(60);
  expect(await steps(page)).toBe(2);
});

const KINDS = ['nw', 'ne', 'se', 'sw', 'turn'];
test('the handles of a block under another one answer, turned or not', async ({ page }) => {
  await open(page);
  await place(page, 'badge', { rect: { x: 50, y: 95, width: 90, height: 70 }, z: 1 });
  for (const rotation of [0, 10]) {
    await place(page, 'band', { rect: { x: 60, y: 110, width: 60, height: 40 }, rotation });
    await settled(page);
    await frame(page, 'band').focus();
    await expect(handle(page, 'band', 'se')).toBeVisible();
    for (const kind of KINDS) expect(await hit(page, 'band', kind)).toBe(kind);
  }
  const { width } = (await placementOf(page, 'band')).rect;
  await pull(page, handle(page, 'band', 'se'), 20, 0);
  await page.mouse.up();
  expect((await placementOf(page, 'band')).rect.width).toBeGreaterThan(width);
  await expect(frame(page, 'band')).toBeFocused();
  await expect(frame(page, 'band')).toHaveAttribute('aria-pressed', 'true');
});

test('the corners of a small block never cover each other, even in the corner of the page', async ({
  page,
}) => {
  await open(page);
  for (const [x, y] of [
    [80, 120],
    [195, 291],
    [-15, -6],
  ] as const)
    for (const rotation of [0, 30, 45, 100]) {
      await place(page, 'badge', { rect: { x, y, width: 30, height: 12 }, rotation });
      await settled(page);
      await frame(page, 'badge').focus();
      for (const kind of ['nw', 'ne', 'se', 'sw', 'turn'])
        expect(await hit(page, 'badge', kind), `${kind}, ${rotation} degrees, at ${x}`).toBe(kind);
    }
  await place(page, 'badge', { rect: { x: 80, y: 120, width: 5, height: 5 }, rotation: 20 });
  await settled(page);
  for (const kind of ['nw', 'ne', 'se', 'sw', 'turn']) expect(await hit(page, 'badge', kind)).toBe(kind);
});

test('the handles of a block at an edge are reached, and the page scrolls no more for them', async ({
  page,
}) => {
  await open(page);
  const room = () =>
    page.evaluate(() => {
      const view = document.querySelector('section:has(> div [data-frame])') as HTMLElement;
      return [view.scrollWidth, view.scrollHeight, view.clientWidth];
    });
  // Larger than the window too, where nothing is around the page but its margin.
  for (const isLarge of [false, true]) {
    if (isLarge) await page.getByRole('button', { name: 'Agrandir' }).click({ clickCount: 3 });
    await frame(page, 'intro').focus();
    const before = await room();
    for (const [x, y, rotation] of [
      [60, 0, 0],
      [190, 100, 0],
      [-20, 285, 20],
      [190, -6, 90],
    ] as const) {
      await place(page, 'badge', { rect: { x, y, width: 40, height: 24 }, rotation });
      await settled(page);
      await frame(page, 'badge').focus();
      for (const kind of KINDS) {
        await handle(page, 'badge', kind).scrollIntoViewIfNeeded();
        expect(await hit(page, 'badge', kind)).toBe(kind);
      }
      expect(await room()).toEqual(before);
      await frame(page, 'intro').focus();
    }
  }
});

test('placed on a larger page, a block is changed from where it is seen', async ({ page }) => {
  await open(page);
  await place(page, 'badge', { rect: { x: 340, y: 60, width: 60, height: 40 } });
  await settled(page);
  await frame(page, 'badge').click({ position: { x: 5, y: 5 } });
  await advanced(page).click();
  await expect(field(page, 'Distance du bord gauche')).toHaveValue('180');
  const right = async () => {
    const box = await frame(page, 'badge').boundingBox();
    return (box?.x ?? 0) + (box?.width ?? 0);
  };
  const before = await right();
  await pull(page, handle(page, 'badge', 'sw'), -20, 0);
  expect(await right()).toBeCloseTo(before, 0);
  await page.mouse.up();
  await settled(page);
  expect(await right()).toBeCloseTo(before, 0);
  expect((await placementOf(page, 'badge')).rect.x).toBeLessThan(180);
});

test('the round handle turns a block, by 15 degrees while Shift is held; Escape writes nothing', async ({
  page,
}) => {
  await open(page);
  await place(page, 'badge', { rect: { x: 80, y: 120, width: 60, height: 40 } });
  await settled(page);
  await frame(page, 'badge').click();
  const angle = () =>
    frame(page, 'badge').evaluate(({ style }) => /rotate\(([^d]+)deg/.exec(style.transform)?.[1]);
  await pull(page, handle(page, 'badge', 'turn'), 47, 5);
  expect(Number(await angle()) % 15).not.toBe(0);
  // Without moving the pointer.
  await page.keyboard.down('Shift');
  await expect.poll(async () => Number(await angle()) % 15).toBe(0);
  await page.keyboard.press('Escape');
  await page.keyboard.up('Shift');
  await page.mouse.up();
  expect(await angle()).toBeUndefined();
  expect(await steps(page)).toBe(1);

  const at = await middle(frame(page, 'badge'));
  const grip = await middle(handle(page, 'badge', 'turn'));
  const radius = at.y - grip.y;
  await page.keyboard.down('Shift');
  await pull(page, handle(page, 'badge', 'turn'), radius * 0.72, radius * 0.3);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(status(page)).toHaveText('Rotation 45 degrés');
  expect(await placementOf(page, 'badge')).toMatchObject({ rotation: 45 });
});

test('a turned block is aligned by the box that the eye sees', async ({ page }) => {
  await open(page);
  await place(page, 'badge', { rect: { x: 100, y: 200, width: 40, height: 20 }, rotation: 30 });
  await settled(page);
  await frame(page, 'badge').click();
  const { sheet, box } = await page.evaluate(() => {
    const seen = document.querySelector('[data-frame="badge"]')?.getBoundingClientRect() as DOMRect;
    const around = document.querySelector('[role=application]')?.getBoundingClientRect() as DOMRect;
    return { sheet: around.x, box: seen.x };
  });
  const { x, y } = await middle(frame(page, 'badge'));
  await page.mouse.move(x, y);
  await page.mouse.down();
  // One pixel from the edge of the page.
  await page.mouse.move(x - (box - sheet) + 1, y + 7, { steps: 5 });
  await expect(page.locator('[data-marker]:visible').first()).toBeVisible();
  await page.mouse.up();
  const { rect } = await placementOf(page, 'badge');
  // Half of 40·cos 30° + 20·sin 30°.
  expect(rect.x + rect.width / 2).toBeCloseTo(22.32, 1);
});

test('with the keys alone: turn, resize, and go over the others', async ({ page }) => {
  await open(page);
  await frame(page, 'badge').focus();
  await expect(handle(page, 'badge', 'turn')).toBeVisible();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect(status(page)).toHaveText('Rotation 1 degré');
  await page.keyboard.press('Control+Alt+Shift+ArrowRight');
  await expect(status(page)).toHaveText('Rotation 16 degrés');
  await page.keyboard.press('Control+ArrowRight');
  await expect(status(page)).toHaveText('Bloc forme, 31 sur 12 mm');
  await page.keyboard.press('Control+Shift+BracketRight');
  await expect(status(page)).toHaveText('Bloc forme, 2 sur 2 à partir du fond');
  expect(await placementOf(page, 'badge')).toMatchObject({ z: 1, rotation: 16, rect: { width: 31 } });
  await page.keyboard.press('Control+[');
  expect(await placementOf(page, 'badge')).toMatchObject({ z: 0 });
  await expect(frame(page, 'badge')).toBeFocused();
});

test('four detached blocks, on the screen and in a PDF', async ({ page }) => {
  await open(page);
  await frame(page, 'note').click();
  await advanced(page).click();
  await page.getByRole('button', { name: 'Détacher de la grille' }).click();
  await place(page, 'note', { rect: { x: 120, y: 190, width: 70, height: 45 }, rotation: -8 });
  await place(page, 'badge', { rect: { x: 150, y: 20, width: 40, height: 14 }, rotation: 15 });
  await place(page, 'band', { rect: { x: 12, y: 262, width: 120, height: 6 } });
  await frame(page, 'delay').click();
  await page.getByRole('button', { name: 'Détacher de la grille' }).click();
  await place(page, 'delay', { rotation: 12 });
  const document = await settled(page);
  await frame(page, 'note').click();
  await expect(handle(page, 'note', 'se')).toBeVisible();
  await shot(page, 'quatre-blocs-ecran');
  const order = document.pages[0]?.blocks.map(({ id }) => id).slice(-4);
  expect(order).toHaveLength(4);
  await page.goto('/render');
  const making = {
    signal: new AbortController().signal,
    open: <T>(use: (page: Page) => Promise<T>) => use(page),
  };
  const pdf = await exportPdf(making, document, 'accessible');
  const angles = (await textsIn(pdf)).map(({ angle }) => Math.round(angle) + 0);
  expect(angles).toEqual(expect.arrayContaining([-8, 12, 0]));
  if (process.env.SHOTS) await writeFile(`${process.env.SHOTS}/quatre-blocs.pdf`, pdf);
});

test('a block is exported as it was once it has left the grid', async ({ page }) => {
  await open(page);
  await frame(page, 'note').click();
  await advanced(page).click();
  const fonts = await readFonts();
  const ids = ['delay', 'intro', 'repairs', 'note'];
  const before = await settled(page);
  const after: ComputedDocument[] = [];
  for (const id of ids) {
    await frame(page, id).click();
    await page.getByRole('button', { name: 'Détacher de la grille' }).click();
    after.push(await settled(page));
    expect(await placementOf(page, id)).toMatchObject({ mode: 'free' });
    await page.keyboard.press('Control+z');
    await settled(page);
  }
  await page.goto('/render');
  const making = {
    signal: new AbortController().signal,
    open: <T>(use: (page: Page) => Promise<T>) => use(page),
  };
  // The others take its place in the grid: it alone is compared, at its place.
  const alone = (document: ComputedDocument, id: string) => ({
    ...document,
    pages: document.pages.map((one) => ({ ...one, blocks: one.blocks.filter((block) => block.id === id) })),
  });
  const NUMBER = /-?\d+(\.\d+)?(e-\d+)?/g;
  for (const [i, id] of ids.entries()) {
    const files = [before, after[i] as ComputedDocument].map((document) => alone(document, id));
    const [grid, free] = files.map((document) => documentToSvg(document, fonts)) as [string, string];
    expect(free.replace(NUMBER, '#'), id).toBe(grid.replace(NUMBER, '#'));
    const numbers = free.match(NUMBER) ?? [];
    // The place is written in hundredths of a millimetre.
    const far = (grid.match(NUMBER) ?? []).filter(
      (one, at) => Math.abs(Number(one) - Number(numbers[at])) > 0.02,
    );
    expect(far, id).toEqual([]);
    const texts: unknown[] = [];
    for (const file of files) texts.push(await textsIn(await exportPdf(making, file, 'standard')));
    expect(texts[1], id).toEqual(texts[0]);
  }
});

test.describe('the images during a gesture', () => {
  test.use({ fixedClock: false });
  test('forty blocks: no long task, no request, and nothing written before the release', async ({ page }) => {
    await open(page, `${URL}?blocks=40`);
    await place(page, 'badge', { rect: { x: 80, y: 120, width: 60, height: 40 } });
    await settled(page);
    await frame(page, 'badge').click();
    await expect(handle(page, 'badge', 'turn')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => {
      const found = { tasks: [] as number[] };
      new PerformanceObserver((list) => {
        found.tasks.push(...list.getEntries().map(({ duration }) => duration));
      }).observe({ type: 'longtask' });
      Object.assign(window, { found });
    });
    const requests: string[] = [];
    page.on('request', (request) => requests.push(request.url()));
    const before = await steps(page);
    for (const kind of ['turn', 'se']) {
      const { x, y } = await middle(handle(page, 'badge', kind));
      await page.mouse.move(x, y);
      await page.mouse.down();
      const { perSecond, slowShare } = await recordFrames(page, () =>
        page.mouse.move(x + 60, y + 60, { steps: 90 }),
      );
      console.log(
        `${kind}: ${perSecond.toFixed(1)} images/s, ${(100 * slowShare).toFixed(1)} % of 25 ms or more`,
      );
      expect(await steps(page)).toBe(before);
      const tasks = await page.evaluate(
        () => (window as unknown as { found: { tasks: number[] } }).found.tasks,
      );
      expect(tasks).toEqual([]);
      await page.keyboard.press('Escape');
      await page.mouse.up();
    }
    expect(requests).toEqual([]);
    expect(await steps(page)).toBe(before);
  });
});
