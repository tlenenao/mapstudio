// The browser frees a lock with the page that holds it, reloaded, closed or crashed: a sign that needs no last word.
const nameOf = (tab: string) => `mapstudio:tab:${tab}`;

/** Until the function returned is called, or the page is gone. */
export function holdTab(tab: string): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();
  // Absent outside a secure context: `isGone` then never says so.
  navigator.locks?.request(nameOf(tab), () => promise).catch(() => {});
  return resolve;
}
/** Of a tab of this browser: that nothing there writes any more. */
export async function isGone(tab: string): Promise<boolean> {
  return (
    (await navigator.locks?.request(nameOf(tab), { ifAvailable: true }, (lock) => lock !== null)) ?? false
  );
}
