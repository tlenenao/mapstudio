import { expect, test } from 'vitest';

test('every action is there, even when the file of the page is loaded first', async () => {
  await import('./page-actions.ts');
  const { APPLIED } = await import('./apply.ts');
  expect(APPLIED).toHaveLength(16);
});
