/** In order. Each one is also the `data-tour` of what it speaks of, on the screen. */
export const STEPS = ['create', 'variant', 'block', 'undo', 'export'] as const;
export type StepId = (typeof STEPS)[number];

/** On the screen, and within reach: a dialog makes the rest of the page inert. */
export const isThere = (element: Element) =>
  element.checkVisibility() && !element.closest('[inert], [aria-hidden="true"]');

export type Shown = { index: number; anchor: HTMLElement };
/** The first step from this one whose mark is on the screen: the others are skipped. Null: none is. */
export function stepFrom(from: number, root: ParentNode = document): Shown | null {
  for (let index = from; index < STEPS.length; index++) {
    const anchor = [...root.querySelectorAll<HTMLElement>(`[data-tour="${STEPS[index]}"]`)].find(isThere);
    if (anchor) return { index, anchor };
  }
  return null;
}
/** What is on the screen, in its order, and once. */
export const marksOf = (root: ParentNode = document): string[] => [
  ...new Set(
    [...root.querySelectorAll<HTMLElement>('[data-tour]')]
      .filter(isThere)
      .map(({ dataset }) => dataset.tour ?? ''),
  ),
];
