import {
  blocksOfSlot,
  type Page,
  type PageLayout,
  type Rect,
  rectOf,
  type SlotId,
  slotIdSchema,
} from '@mapstudio/core';

export type Point = { x: number; y: number };
const START_PX = 4;
const MARKER_MM = 1;

const distance = ({ x, y }: Point, rect: Rect) =>
  Math.hypot(
    Math.max(rect.x - x, 0, x - rect.x - rect.width),
    Math.max(rect.y - y, 0, y - rect.y - rect.height),
  );

// Where a block of the grid arrives when it is dropped at `point`, in millimetres of the page.
export function dropTarget(
  page: Page,
  layout: PageLayout,
  id: string,
  point: Point,
): { slot: SlotId; index: number; marker: Rect } {
  const areas = slotIdSchema.options.map((slot) => ({ slot, area: rectOf(layout.grid, layout.slots[slot]) }));
  const { slot, area } = areas.reduce((best, next) =>
    distance(point, next.area) < distance(point, best.area) ? next : best,
  );
  // The blocks without a place come last in their slot.
  const rects = blocksOfSlot(page, slot).flatMap((block) =>
    block.id !== id && Object.hasOwn(layout.rects, block.id) ? [layout.rects[block.id] as Rect] : [],
  );
  const passed = (rect: Rect) =>
    point.y > rect.y + rect.height || (point.y >= rect.y && point.x > rect.x + rect.width / 2);
  const first = rects.findIndex((rect) => !passed(rect));
  const index = first < 0 ? rects.length : first;
  const [before, after] = [rects[index - 1], rects[index]];
  const beside = (rect: Rect, x: number) => ({
    ...rect,
    x: x - MARKER_MM / 2,
    width: MARKER_MM,
  });
  const gap = layout.grid.gutter / 2;
  // At the end of a row, the block arrives after the last one rather than before the next row.
  const marker =
    before && (!after || (point.y <= before.y + before.height && after.y > before.y))
      ? beside(before, before.x + before.width + gap)
      : after
        ? beside(after, after.x - gap)
        : area;
  return { slot, index, marker };
}

export type Tracking = { cancel: () => void; refresh: () => void };
// Follows one pointer from its press. `frame` runs at most once per image, and `end` once, only if the pointer
// moved enough: with null, the gesture was given up and must leave no trace. `refresh` runs `frame` at once, for a
// page that changed under the pointer.
export function track(
  start: PointerEvent,
  target: Element,
  { frame, end }: { frame: (point: Point) => void; end: (point: Point | null) => void },
): Tracking {
  const { pointerId } = start;
  const listening = new AbortController();
  const { signal } = listening;
  const pointOf = ({ clientX, clientY }: PointerEvent) => ({ x: clientX, y: clientY });
  const origin = pointOf(start);
  let point = origin;
  let moving = false;
  let request = 0;

  const finish = (at: Point | null) => {
    if (signal.aborted) return;
    listening.abort();
    cancelAnimationFrame(request);
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
    if (moving) end(at);
  };
  const cancel = () => finish(null);
  const schedule = () => {
    if (!moving) return;
    request ||= requestAnimationFrame(() => {
      request = 0;
      frame(point);
    });
  };
  const ours = (action: (event: PointerEvent) => void) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) action(event);
  };

  target.setPointerCapture(pointerId);
  addEventListener(
    'pointermove',
    ours((event) => {
      // The button was released where the page could not see it.
      if (!(event.buttons & 1)) return cancel();
      point = pointOf(event);
      void fetch('/api/config');
      moving ||= Math.hypot(point.x - origin.x, point.y - origin.y) >= START_PX;
      schedule();
    }),
    { signal },
  );
  addEventListener(
    'pointerup',
    ours((event) => finish(pointOf(event))),
    { signal },
  );
  addEventListener('pointercancel', ours(cancel), { signal });
  addEventListener('lostpointercapture', ours(cancel), { signal });
  addEventListener('blur', cancel, { signal });
  addEventListener(
    'pointerdown',
    (event) => {
      if (event.pointerId !== pointerId) cancel();
    },
    { signal, capture: true },
  );
  addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !moving) return;
      // Escape gives up the gesture only: the block stays selected.
      event.preventDefault();
      cancel();
    },
    { signal, capture: true },
  );
  // The page may scroll under a pointer that does not move.
  addEventListener('scroll', schedule, { signal, capture: true });
  return {
    cancel,
    refresh() {
      if (moving && !signal.aborted) frame(point);
    },
  };
}
