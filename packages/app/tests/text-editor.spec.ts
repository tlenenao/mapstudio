import { execFileSync } from 'node:child_process';
import type { Paragraph, RichText, TextRole } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import type { Kit } from './pages/text-editor.tsx';

declare const kit: Kit;

const one = (text: string, change: Partial<Paragraph> = {}): Paragraph => ({
  kind: 'body',
  align: 'left',
  runs: text === '' ? [] : [{ text }],
  ...change,
});
const box = (page: Page) => page.getByRole('textbox', { name: 'Texte' });
const tool = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const start = async (page: Page, text: RichText, role: TextRole = 'body', zoom = 1) => {
  // A clock that runs: ProseMirror takes a cursor sent to the start within 200 ms of the focus for an error of the
  // browser, and puts it back.
  await page.clock.install({ time: '2026-01-15T10:00:00+01:00' });
  await page.goto('/tests/pages/text-editor.html');
  await page.waitForFunction(() => 'kit' in window);
  await page.evaluate(([t, r, z]) => kit.start(t, r, z), [text, role, zoom] as const);
};
const focused = async (page: Page) => {
  await expect(box(page)).toBeFocused();
  // No person types that fast after the focus, but a test does.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));
};
const open = async (page: Page) => {
  await tool(page, 'Modifier').click();
  await focused(page);
};
const leave = async (page: Page) => {
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeHidden();
};
const textOf = (page: Page) => page.evaluate(() => kit.text());
const changesOf = (page: Page) => page.evaluate(() => kit.changes);
const frozenOf = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-line]')].map((line) => line.textContent ?? '').join('|'),
  );
const paste = (page: Page, data: Record<string, string>) =>
  box(page).evaluate((target, entries) => {
    const clipboardData = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) clipboardData.setData(type, value);
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, data);

test('saves what was typed, and freezes it with its typography', async ({ page }) => {
  await start(page, []);
  await open(page);
  await page.keyboard.type('Bilan : 12 %');
  await leave(page);
  expect(await textOf(page)).toEqual([one('Bilan : 12 %')]);
  expect(await frozenOf(page)).toBe('Bilan\u00a0: 12\u202f%');
});

test('opened then left without a change, emits nothing and gives the focus back', async ({ page }) => {
  // Runs that the editor would write otherwise.
  const text = [one('', { runs: [{ text: 'a', bold: false }, { text: 'b' }] }), one('c', { kind: 'bullet' })];
  await start(page, text);
  const before = await frozenOf(page);
  await open(page);
  await leave(page);
  expect(await changesOf(page)).toEqual([]);
  expect(await textOf(page)).toEqual(text);
  expect(await frozenOf(page)).toBe(before);
  await expect(tool(page, 'Modifier')).toBeFocused();
});

test('undoes the typing in one step of the only history, then redoes it', async ({ page }) => {
  await start(page, [one('Bilan annuel')]);
  await open(page);
  await page.keyboard.press('Home');
  await page.keyboard.type('Le ');
  await expect(box(page)).toHaveText('Le Bilan annuel');
  await page.keyboard.press('Control+z');
  await expect(box(page)).toHaveText('Bilan annuel');
  expect(await textOf(page)).toEqual([one('Bilan annuel')]);
  await page.keyboard.press('Control+z');
  await expect(box(page)).toHaveText('Bilan annuel');
  await page.keyboard.press('Control+Shift+z');
  await expect(box(page)).toHaveText('Le Bilan annuel');
  // The cursor is after what came back.
  await page.keyboard.type('x');
  await expect(box(page)).toHaveText('Le xBilan annuel');
  // The menu of the browser.
  await page.evaluate(() => document.execCommand('undo'));
  await expect(box(page)).toHaveText(await page.evaluate(() => kit.text()[0]?.runs[0]?.text ?? ''));
});

test('a letter writes one run and nothing else, and the cursor stays', async ({ page }) => {
  await start(page, [one('un'), one('', { runs: [{ text: 'deux ', bold: true }, { text: 'trois' }] })]);
  await open(page);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('xy');
  expect((await changesOf(page)).flatMap(({ patches }) => patches)).toEqual([
    { op: 'replace', path: '/pages/0/blocks/0/text/1/runs/1/text', value: 'troixs' },
    { op: 'replace', path: '/pages/0/blocks/0/text/1/runs/1/text', value: 'troixys' },
  ]);
});

test('formats with the keyboard', async ({ page }) => {
  const long = 'La rue du port va de la mer au bois et de là au pré, où les oies ont un abri sûr.';
  await start(page, [one(long)]);
  await open(page);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Control+Shift+e');
  await expect(box(page).locator('p')).toHaveCSS('text-align', 'center');
  expect(await textOf(page)).toEqual([one('', { align: 'center', runs: [{ text: long, bold: true }] })]);
  await page.keyboard.press('Control+Shift+j');
  const typed = await page.evaluate(() => kit.letters());
  await leave(page);
  const [paragraph] = await textOf(page);
  expect(paragraph).toEqual(one('', { align: 'justify', runs: [{ text: long, bold: true }] }));
  expectSame(await page.evaluate(() => kit.letters()), typed);
});

type Letters = ReturnType<Kit['letters']>;
function expectSame(frozen: Letters, typed: Letters) {
  expect(typed.map(({ letter }) => letter).join('')).toBe(frozen.map(({ letter }) => letter).join(''));
  const gap = (key: 'x' | 'y' | 'height') =>
    Math.max(...frozen.map((letter, i) => Math.abs(letter[key] - (typed[i]?.[key] ?? Number.NaN))));
  const gaps = { x: gap('x'), y: gap('y'), height: gap('height') };
  console.log(`largest gaps in mm: ${JSON.stringify(gaps)}`);
  // The threshold of ADR-32. The browser rounds the height of a font to a pixel, the frozen text does not.
  expect(Math.max(...Object.values(gaps))).toBeLessThanOrEqual(0.5);
}
for (const role of ['title', 'subtitle', 'body', 'sources'] as const) {
  test(`the text being typed looks like the frozen text: ${role}`, async ({ page }) => {
    // Short words: the editor does not hyphenate.
    const long = 'La rue du port va de la mer au bois et de là au pré, où les oies ont un abri sûr.';
    await start(
      page,
      [
        one(long, { kind: 'heading' }),
        one(long, { align: 'justify' }),
        one('un', { kind: 'bullet' }),
        one(long, { kind: 'bullet' }),
        one(''),
        one('', {
          align: 'center',
          runs: [
            { text: '10' },
            { text: '3', position: 'super' },
            { text: ' m', italic: true },
            { text: 'CO', bold: true },
            { text: '2', position: 'sub' },
            { text: '\nfin' },
          ],
        }),
        one('Fin', { kind: 'heading', align: 'right' }),
      ],
      role,
    );
    const frozen = await page.evaluate(() => kit.letters());
    await open(page);
    expectSame(frozen, await page.evaluate(() => kit.letters()));
  });
}

test('keeps every character typed as it is', async ({ page }) => {
  await start(page, []);
  await open(page);
  for (const line of ['- un', '1. *deux* **trois**', '# `x` ~~y~~', '---', '> "z" -- (c) ...']) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
  await page.keyboard.type('a');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('b');
  expect(await textOf(page)).toEqual(
    ['- un', '1. *deux* **trois**', '# `x` ~~y~~', '---', '> "z" -- (c) ...', 'a\nb'].map((line) =>
      one(line),
    ),
  );
});

test('makes and leaves a list, and the Tab key is not held', async ({ page }) => {
  await start(page, [one('un', { align: 'center' })]);
  await open(page);
  await tool(page, 'Liste à puces').click();
  await expect(tool(page, 'Liste à puces')).toHaveAttribute('aria-pressed', 'true');
  await expect(box(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('deux');
  expect(await textOf(page)).toEqual([
    one('un', { kind: 'bullet', align: 'center' }),
    one('deux', { kind: 'bullet', align: 'center' }),
  ]);
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('toolbar', { name: 'Mise en forme du texte' }).locator(':focus')).toBeVisible();
  await page.keyboard.press('Tab');
  await focused(page);
  await page.keyboard.press('Tab');
  await expect(tool(page, 'Après')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await focused(page);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('trois');
  expect((await textOf(page)).map(({ kind }) => kind)).toEqual(['bullet', 'bullet', 'body']);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  // As anywhere else, joins what comes before.
  expect(await textOf(page)).toEqual([
    one('undeux', { kind: 'bullet', align: 'center' }),
    one('trois', { align: 'center' }),
  ]);
});

test('the toolbar works with the mouse and with the keyboard', async ({ page }) => {
  await start(page, [one('un deux')]);
  await open(page);
  await page.keyboard.press('Control+Shift+ArrowLeft');
  expect(await page.evaluate(() => String(getSelection()))).toBe('deux');
  await tool(page, 'Gras').click();
  await expect(tool(page, 'Gras')).toHaveAttribute('aria-pressed', 'true');
  await expect(box(page)).toBeFocused();
  await tool(page, 'Exposant').click();
  // One position at a time.
  await tool(page, 'Indice').click();
  await expect(tool(page, 'Exposant')).toHaveAttribute('aria-pressed', 'false');
  expect(await textOf(page)).toEqual([
    one('', { runs: [{ text: 'un ' }, { text: 'deux', bold: true, position: 'sub' }] }),
  ]);
  await tool(page, 'Gras').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tool(page, 'Italique')).toBeFocused();
  await page.keyboard.press('Enter');
  expect((await textOf(page))[0]?.runs[1]).toEqual({
    text: 'deux',
    bold: true,
    italic: true,
    position: 'sub',
  });
  await page.keyboard.press('Control+z');
  expect(await textOf(page)).toEqual([one('un deux')]);
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeHidden();
  await expect(tool(page, 'Modifier')).toBeFocused();
});

test('no click and no key acts on the blocks of the page', async ({ page }) => {
  await start(page, [one('un')]);
  await open(page);
  await box(page).click();
  await tool(page, 'Gras').click();
  await tool(page, 'Gras').focus();
  for (const key of ['Delete', 'ArrowDown', 'ArrowRight', 'Control+d', 'Escape'])
    await page.keyboard.press(key);
  await expect(box(page)).toBeHidden();
  expect(await page.evaluate(() => kit.reached)).toEqual([]);
});

test('shows its toolbar whole on a page that is scaled and cut', async ({ page }) => {
  await start(page, [one('Bilan')], 'title', 0.5);
  await open(page);
  const toolbar = page.getByRole('toolbar', { name: 'Mise en forme du texte' });
  const [tools, text] = [await toolbar.boundingBox(), await box(page).boundingBox()];
  if (!tools || !text) throw new Error('Nothing drawn');
  console.log(`toolbar and text: ${JSON.stringify([tools, text])}`);
  // Its real size, beside the text, near it, and nothing over it.
  expect(tools.height).toBeGreaterThanOrEqual(32);
  const [above, below] = [text.y - (tools.y + tools.height), tools.y - (text.y + text.height)];
  expect(Math.max(above, below)).toBeGreaterThanOrEqual(0);
  expect(Math.max(above, below)).toBeLessThan(40);
  expect(Math.abs(tools.x - text.x)).toBeLessThan(10);
  await tool(page, 'Centrer').click();
  expect((await textOf(page))[0]?.align).toBe('center');
  // Its kind changes nothing in a title.
  await expect(tool(page, 'Intertitre')).toHaveCount(0);
});

test('pastes only the text, its bold, its italic and its positions', async ({ page }) => {
  await start(page, [one('Avant ', { align: 'right' })]);
  await open(page);
  await paste(page, {
    'text/plain': 'x',
    'text/html': `<style>.k { font-style: italic }</style><h1 style="text-align: center">Titre <a href="https://lien.example/">lien</a></h1>
      <p style="color: red">un <span style="font-weight: 700">gras</span> <i>italique</i> <u>souligné</u> <code>code</code>
      <img src="https://image.example/a.png" alt="image" onerror="alert(1)"> 10<sup>3</sup></p>
      <ul><li>point</li></ul><script>alert(1)</script>`,
  });
  const text = await textOf(page);
  expect(text.map(({ kind, align }) => `${kind} ${align}`)).toEqual(Array(3).fill('body right'));
  expect(text.map(({ runs }) => runs)).toEqual([
    [{ text: 'Avant Titre lien' }],
    [
      { text: 'un ' },
      { text: 'gras', bold: true },
      { text: ' ' },
      { text: 'italique', italic: true },
      { text: ' souligné code 10' },
      { text: '3', position: 'super' },
    ],
    [{ text: 'point' }],
  ]);
  await expect(box(page).locator('a, img, u, code, h1, script')).toHaveCount(0);
});

test('pastes a text without what a definition refuses', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  await paste(page, { 'text/plain': 'a\u0000b\u0008c\ud800d\nfin' });
  // `text` reads the definition again.
  expect(await textOf(page)).toEqual([one('abcd'), one('fin')]);
  await expect(box(page)).toHaveText('abcdfin');
  await paste(page, { 'text/html': '<b>e&#8;f&#xffff;g</b>' });
  expect((await textOf(page))[1]?.runs).toEqual([{ text: 'fin' }, { text: 'efg', bold: true }]);
});

test('pastes what other applications write', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  // A normal weight on <b> around everything, and a text that speaks of styles.
  await paste(page, {
    'text/html': `<b id="x" style="font-weight:normal"><p><span style='font-style:italic'>un</span> deux &lt;p style="x"&gt;</p></b>`,
  });
  expect(await textOf(page)).toEqual([
    one('', { runs: [{ text: 'un', italic: true }, { text: ' deux <p style="x">' }] }),
  ]);
});

test('is accessible while a text is edited', async ({ page }) => {
  await start(page, [one('Bilan', { kind: 'heading' }), one('un', { kind: 'bullet' })]);
  await open(page);
  await expect(page.getByRole('region', { name: 'Édition du texte' })).toBeVisible();
  await expect(tool(page, 'Liste à puces')).toHaveAttribute('aria-pressed', 'true');
  await expectAccessible(page);
});

test('comes with its own file, and the editor stays within its budget', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.js')) scripts.push(new URL(request.url()).pathname);
  });
  await start(page, [one('un')]);
  const before = scripts.length;
  await open(page);
  expect(scripts.slice(before).some((path) => path.includes('TextEditor'))).toBe(true);
  // Until the editor screen imports it, the application itself does not have it.
  const answer = execFileSync(process.execPath, ['scripts/weights.mjs', 'packages/app/dist-test'], {
    encoding: 'utf8',
  });
  console.log(answer);
  expect(answer).toMatch(/^editor: [\d.]+ KB of 350$/m);
});
