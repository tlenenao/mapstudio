import { type Definition, MAX_PAGES, type Page, pageOf, rename } from '@mapstudio/core';

/** The definition with this page only, for what works on one. */
export const alone = (definition: Definition, page: number): Definition =>
  definition.pages.length === 1 ? definition : { ...definition, pages: [pageOf(definition, page)] };

export function addPage({ pages }: Definition, after: number, id: string): void {
  if (pages.length < MAX_PAGES) pages.splice(after + 1, 0, { id, grid: null, blocks: [] });
}

/** Right after it, without its summary: a document has one. */
export function duplicatePage({ pages }: Definition, index: number, newId: () => string): void {
  const page = pages[index];
  if (!page || pages.length >= MAX_PAGES) return;
  // Of a draft, which cannot be cloned.
  const { grid, blocks }: Page = JSON.parse(JSON.stringify(page));
  const copied = blocks.filter((block) => !(block.type === 'text' && block.role === 'summary'));
  const ids = new Map(copied.map(({ id }) => [id, newId()]));
  for (const block of copied) {
    rename(block, ids.get(block.id) as string);
    // The schema wants it on the same page.
    if (block.type === 'map' && block.link) block.link.block = ids.get(block.link.block) as string;
  }
  pages.splice(index + 1, 0, { id: newId(), grid, blocks: copied });
}

export function movePage({ pages }: Definition, from: number, to: number): void {
  if (from === to || !pages[from] || !pages[to]) return;
  pages.splice(to, 0, ...pages.splice(from, 1));
}

export function removePage({ pages }: Definition, index: number): void {
  if (pages.length > 1) pages.splice(index, 1);
}

/** The page to show after a change of the definition. `isBack`: undone or done again, it may be of another page. */
export function pageAfter(before: Definition, after: Definition, page: number, isBack: boolean): number {
  const known = new Map(before.pages.map((one) => [one.id, one]));
  const added = after.pages.findIndex(({ id }) => !known.has(id));
  if (added >= 0) return added;
  const old = pageOf(before, page);
  const now = after.pages.findIndex(({ id }) => id === old.id);
  if (now < 0) return Math.min(page, after.pages.length - 1);
  const changed = after.pages.findIndex((one) => one !== known.get(one.id));
  return isBack && changed >= 0 && after.pages[now] === old ? changed : now;
}

/** The thumbnail of the page shown gets the focus. False: it is not there. */
export function focusShown(bar: HTMLElement | null): boolean {
  const option = bar?.isConnected && bar.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
  if (option) option.focus();
  return !!option;
}
