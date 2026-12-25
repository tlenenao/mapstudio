import { produce } from '../history/draft.ts';
import { blocksOfSlot, COLUMNS, layoutPage } from '../layout/index.ts';
import {
  type Block,
  type ComputedBlock,
  convert,
  type Definition,
  densitySchema,
  type Page,
  pageOf,
  type Rect,
  type SlotId,
  slotIdSchema,
} from '../schema/index.ts';
import { type CheckInput, checkPage, type Finding, LEVELS, type RuleId } from './check.ts';
import { closestIn, recolor } from './colors.ts';
import { boxOf, distanceOf, type Point } from './geometry.ts';
import { covers, marginOf, OUTSIDE } from './rules.ts';
import { type Item, type Scene, sceneOf } from './scene.ts';

type Fix = (draft: Definition) => void;

// Painting order, as the application composes it.
const ordered = (page: Page): Block[] => {
  const z = ({ placement }: Block) => (placement.mode === 'free' ? placement.z : -1);
  return [
    ...slotIdSchema.options.flatMap((slot) => blocksOfSlot(page, slot)),
    ...page.blocks.filter((block) => z(block) >= 0).toSorted((a, b) => z(a) - z(b)),
  ];
};

// `renderChart` tries sizes of text in steps of this.
const STEP = 0.92;
// The same content in its new frame, without measuring any text. Null: nobody can tell.
function moved(block: Block, shown: ComputedBlock, rect: Rect, theme: CheckInput['document']['theme']) {
  const { content } = shown;
  const [before, after] = [shown.rect, rect];
  const isSame = Math.abs(before.width - after.width) + Math.abs(before.height - after.height) < 0.01;
  const rotation = block.placement.mode === 'free' ? block.placement.rotation : 0;
  const next = { ...shown, rect, rotation };
  if (content.kind === 'shape' && block.type === 'shape' && block.paint.kind === 'solid')
    return { ...next, content: { ...content, fill: block.paint.color ?? theme.colors.line } };
  // In a narrower column, the lines are broken again.
  if (content.kind === 'text') return after.width < before.width - 0.01 ? null : next;
  if (content.kind !== 'drawing' || isSame) return next;
  // What fits a frame still fits when both change in the same proportion.
  const { x, y, width, height } = content.drawingRect;
  const scale = Math.min(after.width / width, (after.height - y) / height) * STEP;
  if (!(scale > 0) || (content.caption.length > 0 && after.width < before.width - 0.01)) return null;
  return {
    ...next,
    content: { ...content, drawingRect: { x, y, width: width * scale, height: height * scale } },
  };
}

/** The page once the definition is changed, as far as it can be told without composing it. */
function expected(input: CheckInput, fix: Fix): CheckInput | null {
  const { document, layout, template, page: rank = 0 } = input;
  const definition = produce(input.definition, fix);
  const page = pageOf(definition, rank);
  const { density: asked } = definition.template;
  const density = asked === 'auto' ? layout.density : asked;
  const before = new Map(document.pages[rank]?.blocks.map((block) => [block.id, block]));
  // As high as now: a height places the texts of a stack, and tells what overflows.
  const next = layoutPage(
    page,
    template,
    definition.parameters.format,
    density,
    ({ id }) => layout.rects[id]?.height ?? 0,
  );
  if (next.unplaced.some((id) => !layout.unplaced.includes(id))) return null;
  const blocks: ComputedBlock[] = [];
  for (const block of ordered(page)) {
    const [shown, rect] = [before.get(block.id), next.rects[block.id]];
    if (!shown || !rect) continue;
    const after = moved(block, shown, rect, document.theme);
    if (!after) return null;
    blocks.push(after);
  }
  const { format } = definition.parameters;
  const pages = document.pages.map((one, i) => (i === rank ? { ...one, format, blocks } : one));
  return { ...input, definition, layout: next, document: { ...document, pages } };
}

const change = (draft: Definition, id: string, recipe: (block: Block, page: Page) => void) => {
  // An identifier is that of a single block, whatever its page.
  for (const page of draft.pages)
    for (const block of page.blocks)
      if (block.id === id) {
        recipe(block, page);
        return;
      }
};
const toSlot =
  (id: string, slot: SlotId): Fix =>
  (draft) =>
    change(draft, id, (block, page) => {
      const order = Math.max(-1, ...blocksOfSlot(page, slot).map(({ placement }) => placement.order));
      block.placement = { mode: 'grid', slot, order: Math.min(999, order + 1), span: null };
    });
const place =
  (id: string, rect: Partial<Rect>): Fix =>
  (draft) =>
    change(draft, id, ({ placement }) => {
      if (placement.mode === 'free') Object.assign(placement.rect, rect);
    });
// A free block takes the size; one of the grid, the cells that hold it, or that it holds.
function resize(
  { block, shown }: Item,
  { input }: Scene,
  width: number,
  height: number,
  round: 'ceil' | 'floor',
): Fix {
  if (block.placement.mode === 'free') return place(block.id, { width, height });
  const { cellWidth, cellHeight, gutter, rows: most } = input.layout.grid;
  const count = (length: number, before: number, cell: number, limit: number) => {
    // A side that does not change keeps its cells, whatever the rounding.
    const cells = (length + gutter) / (cell + gutter);
    const whole = Math.abs(length - before) < 0.01 ? Math.round(cells) : Math[round](cells);
    return Math.min(limit, Math.max(1, whole));
  };
  const span = {
    cols: count(width, shown.rect.width, cellWidth, COLUMNS),
    rows: count(height, shown.rect.height, cellHeight, most),
  };
  return (draft) =>
    change(draft, block.id, ({ placement }) => {
      if (placement.mode === 'grid') placement.span = span;
    });
}

// From the best to the last resort.
type Ways = (item: Item, scene: Scene, finding: Finding) => Fix[];
const ofBlock: Partial<Record<RuleId, Ways>> = {
  contrast: ({ block }, _, { others }) => [
    (draft) => {
      for (const id of [block.id, ...others])
        change(draft, id, (one) => {
          recolor(one, () => null);
          if (one.type === 'pictogram') one.tint = 'text';
        });
    },
  ],
  'small-text': (item, scene, { detail }) => {
    const { rect, content } = item.shown;
    const { width, height } = rect;
    // However large its frame, a drawing never writes larger than the body of the page.
    const own = content.kind === 'drawing' ? content.drawing.attributes['font-size'] : undefined;
    const most = (Number(detail.size) * scene.input.layout.grid.body) / convert(own ?? 0, 'mm', 'pt');
    if (most < Number(detail.least)) return [];
    const scale = Number(detail.least) / (Number(detail.size) * STEP);
    return [resize(item, scene, width * scale, height * scale, 'ceil')];
  },
  'text-outside': (item, scene) => {
    const { text } = item.drawn;
    return text ? [resize(item, scene, item.shown.rect.width, text.y + text.height, 'ceil')] : [];
  },
  overlap: ({ block, isFree, shown: { rect } }, { input }) => {
    // A panel of colour is its place and its size.
    if (!isFree || block.type === 'shape') return [];
    const { grid, slots } = input.layout;
    const [x, y] = [rect.x + rect.width / 2, rect.y + rect.height / 2];
    const col = (x - grid.margin) / (grid.cellWidth + grid.gutter);
    const row = (y - grid.margin) / (grid.cellHeight + grid.gutter);
    const under = slotIdSchema.options.filter((slot) => {
      const area = slots[slot];
      return col >= area.col && col < area.col + area.cols && row >= area.row && row < area.row + area.rows;
    });
    return [...under, 'main' as const, 'side' as const].map((slot) => toSlot(block.id, slot));
  },
  'low-resolution': (item, scene, { detail }) => {
    const { width, height } = item.shown.rect;
    const scale = Number(detail.density) / Number(detail.least);
    return [resize(item, scene, width * scale, height * scale, 'floor')];
  },
  'off-palette': ({ block }, { theme }, { detail }) =>
    closestIn(theme, String(detail.color))
      .slice(0, 3)
      .map((closest) => (draft) => {
        change(draft, block.id, (one) =>
          recolor(one, (color) => (color === detail.color ? closest : closestIn(theme, color)[0]) ?? null),
        );
      }),
  'too-close': ({ block, shown: { rect } }, { input }) => {
    const { margin, gutter, cellWidth, cellHeight } = input.layout.grid;
    const lines = (at: number, cell: number) => {
      const step = cell + gutter;
      const line = Math.floor((at - margin) / step);
      return [line, line + 1].map((n) => margin + n * step);
    };
    const far = ({ x, y }: { x: number; y: number }) => Math.hypot(x - rect.x, y - rect.y);
    return lines(rect.x, cellWidth)
      .flatMap((x) => lines(rect.y, cellHeight).map((y) => ({ x, y })))
      .sort((a, b) => far(a) - far(b))
      .map((corner) => place(block.id, corner));
  },
  'safe-zone': ({ block, shown: { rect }, outlines }, { input, format }) => {
    const { margin } = input.layout.grid;
    const box = boxOf(outlines.flat());
    const into = (start: number, length: number, page: number) =>
      Math.max(margin - start, Math.min(0, page - margin - start - length));
    const x = rect.x + into(box.x, box.width, format.width);
    const y = rect.y + into(box.y, box.height, format.height);
    return [place(block.id, { x, y })];
  },
  'two-heroes': ({ block }) => [toSlot(block.id, 'main')],
};

// Whether a block that the fix moves or resizes leaves the page, or covers one that it did not cover.
function damages(before: Scene, after: Scene): boolean {
  const old = new Map(before.items.map((item) => [item.block.id, item]));
  const isMoved = ({ block, frame }: Item) =>
    old.get(block.id)?.frame.some((corner, i) => distanceOf([corner], [frame[i] as Point]) > 0.01);
  const meet = (a?: Item, b?: Item) => a && b && covers([a.frame], [b.frame]);
  return after.items
    .filter(isMoved)
    .some(
      (item) =>
        marginOf(item.frameBox, after.format) < -OUTSIDE ||
        after.items.some(
          (other) =>
            other !== item && meet(item, other) && !meet(old.get(item.block.id), old.get(other.block.id)),
        ),
    );
}
const same = (a: Finding, b: Finding) => a.rule === b.rule && a.block === b.block;

/**
 * What removes the finding without causing another one, as far as it can be told before the page is composed again.
 * Null: nothing does. It checks the page once or more: only for a finding that is shown.
 */
export function fixOf(finding: Finding, input: CheckInput): ((draft: Definition) => void) | null {
  const scene = sceneOf(input);
  const item = scene.items.find(({ block }) => block.id === finding.block);
  let ways: Fix[] = [];
  if (item) ways = ofBlock[finding.rule]?.(item, scene, finding) ?? [];
  else if (finding.rule === 'too-many-colors')
    ways = [
      (draft) => {
        for (const block of pageOf(draft, input.page).blocks) recolor(block, () => null);
      },
    ];
  else if (finding.rule === 'crowded') {
    const { options } = densitySchema;
    ways = options.slice(options.indexOf(input.layout.density) + 1).map((density) => (draft) => {
      draft.template.density = density;
    });
  }
  const before = checkPage(input).filter((other) => !same(other, finding));
  const works = (way: Fix) => {
    const after = expected(input, way);
    if (after === null || damages(scene, sceneOf(after))) return false;
    // Neither another finding, nor the same one at a worse level.
    return checkPage(after).every((one) =>
      before.some((other) => same(one, other) && LEVELS.indexOf(one.level) >= LEVELS.indexOf(other.level)),
    );
  };
  return ways.find(works) ?? null;
}
