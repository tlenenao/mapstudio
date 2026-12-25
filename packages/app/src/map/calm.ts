/** « Calm »: no button is down, and nothing was pressed, turned or dragged for this long, in milliseconds. */
const CALM = 150;

export type Calm = {
  /** Resolves once the person has finished what they are doing. */
  whenCalm(signal: AbortSignal): Promise<void>;
  close(): void;
};
/** Of a choice that another one may follow: not calm before this long, in milliseconds. */
export type Hold = { hold(ms: number): void };

/** Listens once, for every map: a redraw during a gesture would be felt. */
export function createCalm(target: EventTarget, now: () => number): Calm & Hold {
  const closed = new AbortController();
  const pressed = new Set<number>();
  let last = Number.NEGATIVE_INFINITY;
  let held = Number.NEGATIVE_INFINITY;
  const on = (type: string, act: (event: PointerEvent) => boolean) =>
    target.addEventListener(
      type,
      (event) => {
        if (act(event as PointerEvent)) last = now();
      },
      { capture: true, passive: true, signal: closed.signal },
    );
  const release = ({ pointerId }: PointerEvent) => pressed.delete(pointerId);
  on('pointerdown', ({ pointerId }) => !!pressed.add(pointerId));
  on('pointerup', release);
  on('pointercancel', release);
  // Without a button: it was released where the page could not see it.
  on('pointermove', (event) => (event.buttons === 0 ? release(event) : pressed.has(event.pointerId)));
  on('keydown', () => true);
  on('wheel', () => true);
  return {
    async whenCalm(signal) {
      for (;;) {
        signal.throwIfAborted();
        const left = pressed.size > 0 ? CALM : Math.max(last + CALM, held) - now();
        if (left <= 0) return;
        await new Promise((resolve) => setTimeout(resolve, left));
      }
    },
    hold(ms) {
      held = now() + ms;
    },
    close: () => closed.abort(),
  };
}
