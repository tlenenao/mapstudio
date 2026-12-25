/**
 * Acts once the person has had this page before them for this long, in milliseconds. A hidden page draws nothing: the
 * time starts again when it is shown. Returns what stops it.
 */
export function afterSeen(
  delay: number,
  act: () => void,
  page: EventTarget & { readonly hidden: boolean } = document,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    clearTimeout(timer);
    if (!page.hidden) timer = setTimeout(act, delay);
  };
  start();
  page.addEventListener('visibilitychange', start);
  return () => {
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', start);
  };
}
