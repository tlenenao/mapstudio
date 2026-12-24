import type { Change, Definition } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';

type Demo = {
  editor: {
    store: {
      getState: () => {
        history: { definition: Definition; past: Change[] };
        setReadOnly: (value: boolean) => void;
        change: (label: string, recipe: (draft: Definition) => void) => void;
      };
    };
    changes: Change[];
  };
};
// ProseMirror compares the time of a key with that of the focus: see text-editor.spec.ts.
test.use({ fixedClock: false });

const URL = '/tests/pages/editor.html';
const MODULE = /\/assets\/TextEditor-.*\.js$/;
const open = async (page: Page, address = URL) => {
  await page.goto(address);
  // The page is fitted to the window after its first image.
  await expect(page.getByRole('button', { name: 'Taille réelle' })).not.toHaveText(/^100/);
};
const frame = (page: Page, id: string) => page.locator(`[data-frame="${id}"]`);
const block = (page: Page, id: string) => page.locator(`[data-block="${id}"]`);
const lines = (page: Page, id: string) => block(page, id).locator('[data-line]');
const box = (page: Page) => page.getByRole('textbox', { name: 'Texte', exact: true });
const status = (page: Page) => page.getByRole('status').first();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const steps = (page: Page) =>
  page.evaluate(() => (window as unknown as Demo).editor.store.getState().history.past.length);
const blockOf = (page: Page, id: string) =>
  page.evaluate(
    (name) =>
      (window as unknown as Demo).editor.store
        .getState()
        .history.definition.pages[0]?.blocks.find((one) => one.id === name),
    id,
  );
const wordsOf = async (page: Page, id: string) => {
  const found = await blockOf(page, id);
  return found?.type === 'text' ? found.text.map(({ runs }) => runs.map(({ text }) => text).join('')) : null;
};
const setReadOnly = (page: Page, value: boolean) =>
  page.evaluate((readOnly) => {
    (window as unknown as Demo).editor.store.getState().setReadOnly(readOnly);
  }, value);
const edit = async (page: Page, id: string) => {
  await frame(page, id).dblclick();
  await expect(box(page)).toBeFocused();
};
const holdModule = async (page: Page) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(MODULE, async (route) => {
    await held;
    await route.fallback();
  });
  return release;
};
// Up to the most values that a definition holds.
const fill = (page: Page) =>
  page.evaluate(() => {
    const { change } = (window as unknown as Demo).editor.store.getState();
    let count = 0;
    const repeat = (recipe: (blocks: NonNullable<Definition['pages'][0]>['blocks']) => void) => {
      try {
        for (;;) change('remplir', (draft) => recipe(draft.pages[0]?.blocks ?? []));
      } catch {
        // Full.
      }
    };
    const rows = (length: number) => Array.from({ length }, () => Array(20).fill(1));
    for (const length of [500, 50, 0])
      repeat((blocks) =>
        blocks.push({
          ...{ id: `table-${count++}`, type: 'table', mode: 'locked', alt: 'Tableau', title: null },
          columns: Array.from({ length: 20 }, () => ({ name: 'a', kind: 'number' })),
          ...{ rows: rows(length), source: 'Atelier', date: '2025-01-01' },
          placement: { mode: 'free', rect: { x: 0, y: 280, width: 5, height: 5 }, rotation: 0, z: 0 },
        }),
      );
    repeat((blocks) => {
      const text = blocks.find(({ id }) => id === 'sources');
      if (text?.type === 'text') text.text[0]?.runs.push({ text: 'a' });
    });
  });
const keysOf = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as Demo).editor.store.getState().history.past.map(({ mergeKey }) => mergeKey),
  );

test('a double click edits the text in its place, and Escape freezes it', async ({ page }) => {
  await open(page);
  const rest = await frame(page, 'title').boundingBox();
  await edit(page, 'title');
  // Once on the page, not twice.
  await expect(lines(page, 'title')).toHaveCount(0);
  expect(await page.getByRole('region', { name: 'Édition du texte' }).boundingBox()).toEqual(rest);
  await expect(page.locator('[data-handle]')).toHaveCount(0);
  // Behind the text: not a stop of the Tab key.
  await expect(frame(page, 'title')).toHaveAttribute('tabindex', '-1');
  await expectAccessible(page);
  await page.keyboard.type(' : 12 %');
  expect(await wordsOf(page, 'title')).toEqual(['Bilan des ateliers : 12 %']);
  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveCount(0);
  await expect(lines(page, 'title')).toHaveText(['Bilan des ateliers\u00a0: 12\u202f%']);
  await expect(frame(page, 'title')).toBeFocused();
  await expect(frame(page, 'title')).toHaveAttribute('aria-pressed', 'true');
  expect(await steps(page)).toBe(1);
});

test('Enter edits the selected text, and no key typed at once is lost', async ({ page }) => {
  const loaded = page.waitForResponse(MODULE);
  await open(page);
  await frame(page, 'title').focus();
  // Loaded by the selection.
  await (await loaded).finished();
  await page.waitForTimeout(100);
  const role = await page.evaluate(async () => {
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(enter);
    // Before any other task: the next key may already be waiting.
    for (let i = 0; i < 10; i++) await null;
    return document.activeElement?.getAttribute('role');
  });
  expect(role).toBe('textbox');
  await page.keyboard.type(' 2025');
  expect(await wordsOf(page, 'title')).toEqual(['Bilan des ateliers 2025']);
  await page.keyboard.press('Delete');
  expect(await blockOf(page, 'title')).toBeDefined();
});

test('no key acts on the block while its editor loads, and Escape gives it up', async ({ page }) => {
  const release = await holdModule(page);
  await open(page);
  await frame(page, 'intro').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Chargement…');
  // The text stays on the page meanwhile.
  await expect(lines(page, 'intro')).not.toHaveCount(0);
  for (const key of ['Delete', 'ArrowUp', 'Control+ArrowUp', 'Control+z']) await page.keyboard.press(key);
  expect(await steps(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(frame(page, 'intro')).toHaveAttribute('aria-pressed', 'false');
  await frame(page, 'title').dblclick();
  await page.keyboard.press('Delete');
  release();
  await expect(box(page)).toBeFocused();
  await expect(box(page)).toHaveText('Bilan des ateliers');
  expect(await steps(page)).toBe(1);
  await expect(status(page)).toHaveText('');
});

test('says that the editor did not load, and tries again', async ({ page }) => {
  await page.route(MODULE, (route) => route.abort());
  await open(page);
  await frame(page, 'title').dblclick();
  await expect(status(page)).toHaveText(
    'L’éditeur de texte n’a pas pu être chargé. Double-cliquez de nouveau sur le texte pour réessayer.',
  );
  await expect(lines(page, 'title')).toHaveText(['Bilan des ateliers']);
  await page.unroute(MODULE);
  await edit(page, 'title');
});

test('a click elsewhere ends the typing and keeps it, a click in the block does not', async ({ page }) => {
  await open(page);
  await edit(page, 'note');
  await page.keyboard.type(' Un');
  // Below its last line.
  const area = await block(page, 'note').boundingBox();
  if (!area) throw new Error('not on the screen');
  await page.mouse.click(area.x + area.width / 2, area.y + area.height - 3);
  await expect(box(page)).toBeFocused();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' deux');
  await button(page, 'Agrandir').click();
  await expect(box(page)).toBeVisible();
  await frame(page, 'comment').click();
  await expect(box(page)).toHaveCount(0);
  await expect(frame(page, 'comment')).toBeFocused();
  await expect(frame(page, 'comment')).toHaveAttribute('aria-pressed', 'true');
  expect((await wordsOf(page, 'note'))?.[0]).toMatch(/pièce\.\s+Un deux$/);
  await edit(page, 'comment');
  await page.keyboard.type(' Trois');
  const view = await page.getByRole('region', { name: 'Page', exact: true }).boundingBox();
  await page.mouse.click((view?.x ?? 0) + 5, (view?.y ?? 0) + 5);
  await expect(box(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('Aucun bloc sélectionné');
  expect((await wordsOf(page, 'comment'))?.[0]).toMatch(/pièce\.\s+Trois$/);
});

test('read only, does not open, and closes without losing what was typed', async ({ page }) => {
  await open(page);
  await setReadOnly(page, true);
  await frame(page, 'title').dblclick();
  await expect(status(page)).toHaveText('Lecture seule : la page ne peut pas être modifiée');
  await page.keyboard.press('Enter');
  await expect(box(page)).toHaveCount(0);
  await setReadOnly(page, false);
  await edit(page, 'title');
  await page.keyboard.type(' 2025');
  await setReadOnly(page, true);
  await expect(box(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('Lecture seule : la page ne peut pas être modifiée');
  await expect(lines(page, 'title')).toHaveText(['Bilan des ateliers 2025']);
  await expect(frame(page, 'title')).toBeFocused();
  // Not by itself.
  await setReadOnly(page, false);
  await expect(page.getByRole('toolbar', { name: 'Insérer' })).toBeVisible();
  await expect(box(page)).toHaveCount(0);
});

test('an undo goes back in the text, then takes the block away with its editor', async ({ page }) => {
  await open(page, `${URL}?empty`);
  await button(page, 'Titre').click();
  await expect(box(page)).toBeFocused();
  await page.keyboard.type('Bilan');
  await page.keyboard.press('Control+z');
  await expect(box(page)).toHaveText('');
  await expect(box(page)).toBeFocused();
  await expect(status(page)).toHaveText('Annulé : modifier un bloc');
  await page.keyboard.press('Control+z');
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator('[data-block]')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toBeFocused();
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('[data-line]')).toHaveText(['Bilan']);
  await expect(box(page)).toHaveCount(0);
});

test('refuses what the definition cannot hold, and says so', async ({ page }) => {
  await open(page);
  await fill(page);
  await edit(page, 'title');
  // One value replaces another.
  await page.keyboard.type(' 2025');
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(
    'La modification n’a pas pu être enregistrée. Le texte précédent est rétabli.',
  );
  await page.keyboard.type(' bis');
  expect(await wordsOf(page, 'title')).toEqual(['Bilan des ateliers 2025 bis']);
  await expect(box(page)).toHaveText('Bilan des ateliers 2025 bis');
});

test('keeps as it is a text that was written automatically, once edited', async ({ page }) => {
  await open(page);
  await page.evaluate(() =>
    (window as unknown as Demo).editor.store.getState().change('préparer', (draft) => {
      for (const one of draft.pages[0]?.blocks ?? [])
        if (one.type === 'text' && (one.id === 'title' || one.id === 'sources')) {
          one.mode = 'auto';
          if (one.id === 'sources') one.role = 'sources';
        }
    }),
  );
  await edit(page, 'title');
  expect(await blockOf(page, 'title')).toMatchObject({ mode: 'auto' });
  await page.keyboard.type('x');
  expect(await blockOf(page, 'title')).toMatchObject({ mode: 'locked' });
  await page.keyboard.press('Escape');
  // Those that the page composes itself would not show what is typed.
  await frame(page, 'sources').focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('Les sources s’écrivent automatiquement à partir des données.');
  await expect(box(page)).toHaveCount(0);
});

test('inserts texts with the keyboard, without an indicator or data settings', async ({ page }) => {
  await open(page, `${URL}?empty`);
  for (const [name, words] of [
    ['Titre', 'Bilan'],
    ['Sous-titre', 'Une année'],
    ['Texte', 'Les ateliers'],
  ] as const) {
    await button(page, name).focus();
    await page.keyboard.press('Enter');
    await expect(box(page)).toBeFocused();
    await page.keyboard.type(words);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-frame]:focus')).toHaveAccessibleName(`Bloc ${words}`);
  }
  await expect(page.locator('[data-line]')).toHaveText(['Bilan', 'Une année', 'Les ateliers']);
  await expect(page.getByRole('heading', { level: 1, name: 'Bilan' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Réglages' })).toContainText(
    'Pour modifier ce texte, double-cliquez dessus ou appuyez sur Entrée.',
  );
  await expectAccessible(page);
});

test('an inserted text without room opens nothing, and leaves its keys to the page', async ({ page }) => {
  await open(page, `${URL}?empty`);
  // The banner of an A4 page has room for eight texts.
  for (let i = 0; i < 9; i++) {
    await expect(page.locator('[data-block]')).toHaveCount(i);
    await button(page, 'Titre').click();
  }
  await expect(page.getByText(/aucune place dans l’emplacement bandeau/)).toBeVisible();
  await expect(box(page)).toHaveCount(0);
  await page.locator('[data-frame]').first().focus();
  await page.keyboard.press('Delete');
  expect(await steps(page)).toBe(10);
});

test('no key is lost on a button after an insertion, while the editor loads', async ({ page }) => {
  const release = await holdModule(page);
  await open(page, `${URL}?empty`);
  await button(page, 'Titre').click();
  await expect(page.getByRole('region', { name: 'Page', exact: true })).toBeFocused();
  await expect(status(page)).toHaveText('Chargement…');
  await page.keyboard.type('Un an de plus');
  await page.keyboard.press('Delete');
  expect(await steps(page)).toBe(1);
  release();
  await expect(box(page)).toBeFocused();
  await expect(status(page)).toHaveText(/^Bloc .+ inséré$/);
  await page.keyboard.type('Bilan');
  await expect(box(page)).toHaveText('Bilan');
  await expect(page.locator('[data-block]')).toHaveCount(1);
});

test('an editor that comes late does not take the focus from a field', async ({ page }) => {
  const release = await holdModule(page);
  await open(page);
  await frame(page, 'title').focus();
  await page.keyboard.press('Enter');
  const name = page.getByRole('textbox', { name: 'Nom' });
  await name.click();
  await page.keyboard.type('abc');
  const loaded = page.waitForResponse(MODULE);
  release();
  await (await loaded).finished();
  await page.waitForTimeout(300);
  await page.keyboard.type('def');
  await expect(name).toHaveValue('abcdef');
  await expect(box(page)).toHaveCount(0);
  await expect(status(page)).toHaveText('');
  expect(await steps(page)).toBe(0);
});

for (const [id, key] of [
  ['comment', 'ArrowUp'],
  ['intro', 'ArrowDown'],
] as const)
  test(`the toolbar stays when an undo moves the block back, after ${key}`, async ({ page }) => {
    await open(page);
    await frame(page, id).focus();
    await page.keyboard.press(key);
    await edit(page, id);
    await expect(button(page, 'Gras')).toBeVisible();
    const before = await frame(page, id).boundingBox();
    await page.keyboard.press('Control+z');
    await expect.poll(() => frame(page, id).boundingBox()).not.toEqual(before);
    await expect(button(page, 'Gras')).toBeVisible();
    await expect(box(page)).toBeFocused();
    await page.keyboard.type('Z');
    expect((await wordsOf(page, id))?.[0]).toContain('Z');
  });

test('each time a text is opened is a step, and so is each block', async ({ page }) => {
  await open(page);
  await edit(page, 'title');
  await page.keyboard.type('a');
  // Closed and opened again at once.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await page.keyboard.type('b');
  await edit(page, 'note');
  await page.keyboard.type('c');
  expect(await wordsOf(page, 'title')).toEqual(['Bilan des ateliersab']);
  const keys = await keysOf(page);
  expect(new Set(keys).size).toBe(3);
  expect(keys.map((key) => key?.replace(/-\d+$/, ''))).toEqual([
    'block-title-text',
    'block-title-text',
    'block-note-text',
  ]);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(lines(page, 'title')).toHaveText(['Bilan des ateliersa']);
});

test('a click elsewhere during a composition keeps what is composed', async ({ page }) => {
  await open(page);
  const input = await page.context().newCDPSession(page);
  await edit(page, 'title');
  await input.send('Input.imeSetComposition', { text: 'ka', selectionStart: 2, selectionEnd: 2 });
  await frame(page, 'comment').click();
  await expect(box(page)).toHaveCount(0);
  await expect(lines(page, 'title')).toHaveText(['Bilan des atelierska']);
  expect(await wordsOf(page, 'title')).toEqual(['Bilan des atelierska']);
});

test('Enter selects a text that is not selected, and does not open it', async ({ page }) => {
  await open(page);
  await frame(page, 'title').focus();
  await page.keyboard.press('Escape');
  await expect(frame(page, 'title')).toHaveAttribute('aria-pressed', 'false');
  await expect(frame(page, 'title')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(frame(page, 'title')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(300);
  await expect(box(page)).toHaveCount(0);
});

test('an insertion that the definition cannot hold is refused, and said', async ({ page }) => {
  await open(page);
  await fill(page);
  const before = await steps(page);
  for (const name of ['Titre', 'Chiffre clé']) {
    await frame(page, 'title').focus();
    await expect(status(page)).toHaveText(/^Bloc /);
    await button(page, name).click();
    await expect(status(page)).toHaveText(
      'Le bloc n’a pas pu être inséré : l’infographie est trop lourde. Supprimez un bloc ou raccourcissez un texte, puis réessayez.',
    );
    await frame(page, 'note').focus();
  }
  expect(await steps(page)).toBe(before);
});
