import type { Paragraph, RichText, TextRole } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { expect, expectAccessible, test } from './fixtures.ts';
import type { Kit } from './pages/text-editor.tsx';

declare const kit: Kit;

// ProseMirror takes a cursor sent to the start within 200 ms of the focus for an error of the browser, and puts it
// back. With a fixed clock, that time never ends.
test.use({ fixedClock: false });

const one = (text: string, change: Partial<Paragraph> = {}): Paragraph => ({
  kind: 'body',
  align: 'left',
  runs: text === '' ? [] : [{ text }],
  ...change,
});
const box = (page: Page) => page.getByRole('textbox', { name: 'Texte' });
const tool = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const start = async (page: Page, text: RichText, role: TextRole = 'body', zoom = 1) => {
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
    // False when the browser must not paste by itself.
    return target.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, data);

test('saves what was typed, and freezes it with its typography', async ({ page }) => {
  await start(page, []);
  await open(page);
  await page.keyboard.type('Bilan : 12 %');
  await leave(page);
  expect(await textOf(page)).toEqual([one('Bilan : 12 %')]);
  expect(await frozenOf(page)).toBe('Bilan\u00a0: 12\u202f%');
});

test('the focus is taken once: whoever leaves at once is not brought back', async ({ page }) => {
  await start(page, [one('Bilan')]);
  await page.evaluate(() => {
    // Before the next task: as a key pressed as soon as the text has the focus.
    const leave = ({ target }: FocusEvent) => {
      if (!(target as HTMLElement).isContentEditable) return;
      document.removeEventListener('focusin', leave);
      queueMicrotask(() => document.querySelector('button')?.focus());
    };
    document.addEventListener('focusin', leave);
  });
  await tool(page, 'Modifier').click();
  await expect(box(page)).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 250)));
  await expect(box(page)).not.toBeFocused();
});
test('on a page zoomed in, a long text opens where its cursor is', async ({ page }) => {
  const text = Array.from({ length: 30 }, (_, i) => one(`Ligne ${i}`));
  await start(page, text, 'body', 3);
  await open(page);
  const cursor = await page.evaluate(() =>
    getSelection()?.focusNode?.parentElement?.getBoundingClientRect().toJSON(),
  );
  expect(cursor.top).toBeGreaterThanOrEqual(0);
  expect(cursor.bottom).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
  await leave(page);
  expect(await changesOf(page)).toEqual([]);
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
  expect(Math.max(...Object.values(gaps))).toBeLessThanOrEqual(0.1);
}
const looks = (role: TextRole, zoom: number, name: string) =>
  test(`the text being typed looks like the frozen text: ${role}, ${name}`, async ({ page }) => {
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
      zoom,
    );
    const frozen = await page.evaluate(() => kit.letters());
    await open(page);
    expectSame(frozen, await page.evaluate(() => kit.letters()));
  });
for (const role of ['title', 'subtitle', 'body', 'sources'] as const) {
  looks(role, 1, '100 %');
  looks(role, 2, 'page at 200 %');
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

const copy = async (page: Page, data: Record<string, string>) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate((entries) => navigator.clipboard.write([new ClipboardItem(entries)]), data);
};
test('Ctrl+Shift+V pastes the words without their look', async ({ page }) => {
  await start(page, [one('')]);
  await copy(page, { 'text/plain': 'un deux', 'text/html': '<b>un</b> <i>deux</i>' });
  await open(page);
  await page.keyboard.press('Control+v');
  expect((await textOf(page))[0]?.runs).toEqual([
    { text: 'un', bold: true },
    { text: ' ' },
    { text: 'deux', italic: true },
  ]);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+Shift+v');
  expect(await textOf(page)).toEqual([one('un deux')]);
});

test('a paste during a composition loses neither what is composed nor what is pasted', async ({ page }) => {
  await start(page, [one('un ')]);
  await copy(page, { 'text/plain': 'collé', 'text/html': '<u>collé</u>' });
  await open(page);
  const session = await page.context().newCDPSession(page);
  const compose = (text: string) =>
    session.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
  await compose('ka');
  await expect(box(page)).toHaveText('un ka');
  await page.keyboard.press('Control+v');
  await expect(box(page)).toHaveText('un kacollé');
  await page.keyboard.type(' fin');
  await expect(box(page)).toHaveText('un kacollé fin');
  expect(await textOf(page)).toEqual([one('un kacollé fin')]);
  await compose('ni');
  await session.send('Input.insertText', { text: 'né' });
  expect(await textOf(page)).toEqual([one('un kacollé finné')]);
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

test('pastes a table without joining its numbers', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  const cells = ['12', '34', '56', '78'];
  const tables = [
    '<table><tr><td>12</td><td>34</td></tr><tr><td>56</td><td>78</td></tr></table>',
    `<table>
      <thead><tr> <th> 12 </th> <th> 34 </th> </tr></thead>
      <tbody><tr>
        <td> 56 </td>
        <td>
          78
        </td>
      </tr></tbody>
    </table>`,
    '<table><tr><td><p>12</p></td><td><p>34</p></td></tr><tr><td> <p>56</p> </td><td><div>78</div></td></tr></table>',
  ];
  for (const table of tables) {
    await page.keyboard.press('Control+a');
    await paste(page, { 'text/html': table });
    expect(await textOf(page)).toEqual(cells.map((cell) => one(cell)));
  }
  // Cells without their table.
  for (const part of [
    '<meta charset="utf-8"><td>12</td><td>34</td>',
    '<!--StartFragment--><td>12</td><td>34</td>',
    '<meta charset="utf-8"><!--StartFragment--><tr><td>12</td><td>34</td></tr><!--EndFragment-->',
  ]) {
    await page.keyboard.press('Control+a');
    await paste(page, { 'text/html': part });
    expect.soft(await textOf(page), part).toEqual([one('12'), one('34')]);
  }
  await page.keyboard.press('Control+a');
  await paste(page, {
    'text/html':
      '<table><caption>Total 2024</caption><tr><td style="font-weight:700">10<sup>3</sup></td><td></td><td>1<br>2</td></tr></table>',
  });
  expect((await textOf(page)).map(({ runs }) => runs)).toEqual([
    [{ text: 'Total 2024' }],
    [
      { text: '10', bold: true },
      { text: '3', bold: true, position: 'super' },
    ],
    [{ text: '1\n2' }],
  ]);
});

test('pastes hostile or unusual tags at once', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  await paste(page, {
    'text/html': `<p title="a > b" style="font-weight: 700">gras</p><p data-x='">' style='font-style: italic'>italique</p>`,
  });
  expect((await textOf(page)).map(({ runs }) => runs)).toEqual([
    [{ text: 'gras', bold: true }],
    [{ text: 'italique', italic: true }],
  ]);
  for (const piece of ['<a', '<a "', "<a '", '<a style', '<a style  ']) {
    const time = await box(page).evaluate((target, html) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', html);
      const from = performance.now();
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      return performance.now() - from;
    }, piece.repeat(100_000));
    console.log(`paste of ${piece} x 100,000: ${Math.round(time)} ms`);
    expect(time).toBeLessThan(1000);
  }
});

test('shows the saved text again when a change is refused, and says so', async ({ page }) => {
  await start(page, [one('un')]);
  await open(page);
  await page.keyboard.type(' deux');
  await page.evaluate(() => kit.refuse(true));
  await page.keyboard.type('x');
  await expect(box(page)).toHaveText('un deux');
  expect(await page.evaluate(() => kit.said)).toEqual([
    'La modification n’a pas pu être enregistrée. Le texte précédent est rétabli.',
  ]);
  await page.evaluate(() => kit.refuse(false));
  await page.keyboard.type(' trois');
  expect(await textOf(page)).toEqual([one('un deux trois')]);
});

test('shows the last accepted text when the next change is refused at once', async ({ page }) => {
  await start(page, [one('abc')]);
  await open(page);
  // In one task: nothing is drawn in between.
  await box(page).evaluate((target) => {
    const write = (text: string) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    };
    write('1');
    kit.refuse(true);
    write('2');
    kit.refuse(false);
  });
  expect(await textOf(page)).toEqual([one('abc1')]);
  await expect(box(page)).toHaveText('abc1');
  await page.keyboard.type('d');
  expect(await textOf(page)).toEqual([one('abc1d')]);
});

test('pastes a very large table, and a very large cell', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  const rows = '<tr><td>1</td></tr>'.repeat(150_000);
  expect(await paste(page, { 'text/html': `<table>${rows}</table>` })).toBe(false);
  expect(await textOf(page)).toEqual(Array.from({ length: 100 }, () => one('1')));
  await page.keyboard.press('Control+a');
  const cell = '<b>1</b>'.repeat(150_000);
  expect(await paste(page, { 'text/html': `<table><tr><td>${cell}</td></tr></table>` })).toBe(false);
  const [paragraph, ...others] = await textOf(page);
  expect(others).toEqual([]);
  // In runs of 5,000 characters.
  expect(paragraph?.runs).toEqual(Array.from({ length: 30 }, () => ({ text: '1'.repeat(5000), bold: true })));
});

test('a paste that fails or is too large changes nothing, and says so', async ({ page }) => {
  await start(page, [one('un')]);
  await open(page);
  const large = { 'text/html': `<p>${'a'.repeat(5_000_000)}</p>` };
  expect(await paste(page, large)).toBe(false);
  await page.evaluate(() => {
    DOMParser.prototype.parseFromString = () => {
      throw new Error('No memory');
    };
  });
  // Not left to the browser, which would paste it as it is.
  expect(await paste(page, { 'text/html': '<p>deux</p>' })).toBe(false);
  expect(await textOf(page)).toEqual([one('un')]);
  expect(await page.evaluate(() => kit.said)).toEqual([
    'Le contenu copié est trop volumineux pour être collé.',
    'Le contenu copié n’a pas pu être collé.',
  ]);
});

test('pastes without the address that changes every link', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  // The fixture refuses what the security policy reports.
  await paste(page, { 'text/html': '<p>un</p><base href="https://lien.example/"><p>deux</p>' });
  expect(await textOf(page)).toEqual([one('un'), one('deux')]);
});

test('says when a paste is cut', async ({ page }) => {
  await start(page, [one('')]);
  await open(page);
  await paste(page, { 'text/plain': Array.from({ length: 101 }, (_, i) => `${i}`).join('\n') });
  expect(await textOf(page)).toHaveLength(100);
  expect(await page.evaluate(() => kit.said)).toEqual([
    'Le texte collé était trop long : la fin n’a pas été collée.',
  ]);
  // A line more is refused.
  await page.keyboard.press('Enter');
  expect(await textOf(page)).toHaveLength(100);
  expect((await page.evaluate(() => kit.said)).at(-1)).toBe(
    'Limite atteinte : 100 paragraphes, et 200 changements de mise en forme par paragraphe.',
  );
});

test('refuses what is dropped', async ({ page }) => {
  await start(page, [one('un')]);
  await open(page);
  const refused = await box(page).evaluate((target) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', 'deux');
    const { x, y } = target.getBoundingClientRect();
    return ['dragover', 'drop'].map((type) => {
      const at = { clientX: x + 2, clientY: y + 2 };
      const event = new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true, ...at });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    });
  });
  expect(refused).toEqual([true, true]);
  expect(await textOf(page)).toEqual([one('un')]);
});

test('is accessible while a text is edited', async ({ page }) => {
  await start(page, [one('Bilan', { kind: 'heading' }), one('un', { kind: 'bullet' })]);
  await open(page);
  await expect(page.getByRole('region', { name: 'Édition du texte' })).toBeVisible();
  await expect(tool(page, 'Liste à puces')).toHaveAttribute('aria-pressed', 'true');
  await expectAccessible(page);
});

test('comes with its own file', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.js')) scripts.push(new URL(request.url()).pathname);
  });
  await start(page, [one('un')]);
  const before = scripts.length;
  await open(page);
  expect(scripts.slice(before).some((path) => path.includes('TextEditor'))).toBe(true);
});
