/** One thing at a time, each in its own idle moment: the page answers between two of them. Returns what gives it up. */
export const whenIdle = (draw: () => void): (() => void) => {
  // Safari has none.
  if (!('requestIdleCallback' in window)) {
    const timer = setTimeout(draw, 50);
    return () => clearTimeout(timer);
  }
  const handle = requestIdleCallback(draw);
  return () => cancelIdleCallback(handle);
};
