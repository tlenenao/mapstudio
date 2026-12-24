import { expect, test } from './fixtures.ts';

// Headless Chromium hides the scrollbars, and with them the room that they take.
test.use({
  // With the options of the configuration: they block the other hosts.
  launchOptions: ({ launchOptions }, use) =>
    use({ ...launchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] }),
});

for (const [limit, width] of [
  ['height', 700],
  ['width', 380],
  // The settings are beside the page.
  ['width', 800],
] as const) {
  test(`fits the page to the same size from a scrolled view, limited by its ${limit}, ${width} px wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/tests/pages/editor.html');
    const label = page.getByRole('button', { name: 'Taille réelle' });
    await expect(label).not.toHaveText(/^100/);
    const style = () => page.locator('[data-block="intro"]').evaluate((e) => e.getBoundingClientRect().width);
    const fitted = await style();
    await page.keyboard.press('Control+1');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Control+=');
    await expect(label).toHaveText(/^200/);
    // The bars take room, or this test sees nothing.
    const view = page.getByRole('region', { name: 'Page' });
    expect(await view.evaluate((e: HTMLElement) => e.offsetHeight - e.clientHeight)).toBeGreaterThan(5);
    await page.keyboard.press('Control+0');
    const [first] = [await style(), await page.keyboard.press('Control+0')];
    expect(await style()).toBeCloseTo(first, 3);
    expect(first).toBeCloseTo(fitted, 3);
  });
}
