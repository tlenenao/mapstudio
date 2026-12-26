// What a page shows beside its texts, its data and its maps. On demand: many pages have none of these.
import {
  type Block,
  type BlockOf,
  type ComputedBlock,
  type ComputedDocument,
  contrastRatio,
  drawQr,
  FORMATS,
  type FormatId,
  MAX_IMAGES_BYTES,
  type PageTheme,
  paintNodes,
  qrOf,
  type Rect,
  type SvgNode,
  withinLimits,
} from '@mapstudio/core';
import { loadIcon } from '../icons/icons.ts';
import { heightOf } from '../text/freeze.ts';
import { objectTexts } from '../texts/objects.ts';
import type { BlockProblem } from './compose.ts';
import { blank, type ContentContext } from './content.ts';
import { imageFor, type Pixels, toneOf } from './pixels.ts';

const say = objectTexts.problems;
type Content = ComputedBlock['content'];
type File = ComputedDocument['files'][number];
export type ObjectBlock = BlockOf<'pictogram' | 'image' | 'shape' | 'qr'>;

/** Where the images come from. What was read is kept for each `key`. */
export type ObjectSource = {
  key: object;
  read(asset: string): Promise<Blob | SvgNode>;
  // What failed is asked for again when it changes, and only then.
  tries: number;
  // Something came, or failed: the page is to be composed again. The same function for the life of a screen.
  again(): void;
};
type Problem = Omit<BlockProblem, 'block'>;
type Shown = { content: Content; file?: File; problem?: Problem };

// `screens`: who asked, with their `tries`. Two versions side by side show the same images.
type Job<T> = { screens: Map<ObjectSource['again'], number> } & (
  | { state: 'waiting' }
  | { state: 'ready'; value: T }
  | { state: 'failed'; isLasting: boolean }
);
type Kept = {
  assets: Map<string, Job<Blob | SvgNode>>;
  images: Map<string, Job<{ file: File; density: number }>>;
  // By block: shown until the next one is there.
  last: Map<string, Shown>;
};
const kept = new WeakMap<object, Kept>();
// Images on one page: a document holds no more.
const MAX_IMAGES = 20;
// Those of the editor and of the two versions compared over it, and a few for the undo. With less, each page would
// drop the images of the other, which would read them again, for ever.
const MAX_KEPT = 3 * MAX_IMAGES + 4;
// Of the drawings of a page together. The page has its own texts and charts beside them.
const MAX_DRAWN_VALUES = 30_000;
// Another try changes nothing. Another screen may: a version put back names its images again.
const LASTING = ['not-found', 'forbidden', 'invalid'];

let files = 0;
/** At once: what is there, or that it is asked for. */
function ask<T>(
  jobs: Map<string, Job<T>>,
  key: string,
  source: ObjectSource,
  make: () => Promise<T>,
): Job<T> {
  const { tries, again } = source;
  const old = jobs.get(key);
  const asked = old?.screens.get(again);
  const screens = new Map(old?.screens).set(again, tries);
  if (old && !(old.state === 'failed' && (old.isLasting ? asked === undefined : asked !== tries))) {
    old.screens = screens;
    // The last one used is the last one to go.
    jobs.delete(key);
    jobs.set(key, old);
    return old;
  }
  const job: Job<T> = { screens, state: 'waiting' };
  const end = (result: { state: 'ready'; value: T } | { state: 'failed'; isLasting: boolean }) => {
    Object.assign(job, result);
    for (const tell of job.screens.keys()) tell();
  };
  jobs.set(key, job);
  for (const first of jobs.keys()) {
    if (jobs.size <= MAX_KEPT) break;
    jobs.delete(first);
  }
  make().then(
    (value) => end({ state: 'ready', value }),
    ({ code }: { code?: string }) => end({ state: 'failed', isLasting: LASTING.includes(code ?? '') }),
  );
  return job;
}

const svg = ({ width, height }: Pick<Rect, 'width' | 'height'>, children: SvgNode[]): SvgNode => ({
  ...{ tag: 'svg', attributes: { viewBox: `0 0 ${width} ${height}` }, children },
});
const drawn = (drawing: SvgNode, rect: Rect): Content => ({
  ...{ kind: 'drawing', caption: [], drawingRect: rect, drawing },
});
const inside = ({ width, height }: Rect): Rect => ({ x: 0, y: 0, width, height });
/** As large as the frame allows, in its middle. */
function contained(size: Pick<Rect, 'width' | 'height'>, frame: Rect): Rect {
  const scale = Math.min(frame.width / size.width, frame.height / size.height);
  const [width, height] = [size.width * scale, size.height * scale];
  return { x: (frame.width - width) / 2, y: (frame.height - height) / 2, width, height };
}

async function pictogram(
  { icon, tint }: BlockOf<'pictogram'>,
  { rect, theme }: ContentContext,
): Promise<Shown> {
  const failed = (detail: string, more: Partial<Problem> = {}) => ({
    content: blank(rect, theme),
    problem: { kind: 'error' as const, detail, ...more },
  });
  try {
    const found = await loadIcon(icon);
    if (!found) return failed(say.gonePictogram, { isLasting: true });
    const attributes: SvgNode['attributes'] = {
      ...{ fill: 'none', stroke: theme.colors[tint], 'stroke-width': theme.iconStroke * 24 },
      ...{ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
    };
    const size = { width: 24, height: 24 };
    const drawing = svg(size, [{ tag: 'g', attributes, children: found.nodes }]);
    return { content: drawn(drawing, contained(size, rect)) };
  } catch {
    return failed(say.pictogram);
  }
}

const HEX = /^#[0-9a-f]{6}$/i;
function recolored({ tag, attributes, children }: SvgNode, tone: (hex: string) => string): SvgNode {
  const { fill, stroke } = attributes;
  const to = (color: string) => (HEX.test(color) ? tone(color) : color);
  return {
    tag,
    attributes: { ...attributes, ...(fill && { fill: to(fill) }), ...(stroke && { stroke: to(stroke) }) },
    children: children.map((child) => (typeof child === 'string' ? child : recolored(child, tone))),
  };
}
/** Where a drawing is, in its own units. */
export const boxOfDrawing = ({ attributes: { viewBox = '' } }: SvgNode): Rect => {
  const [x = 0, y = 0, width = 1, height = 1] = viewBox.split(/[\s,]+/).map(Number);
  return { x, y, width, height };
};
async function cutDrawing(
  { crop, tone }: BlockOf<'image'>,
  drawing: SvgNode,
  { rect, theme }: ContentContext,
): Promise<Shown> {
  const box = boxOfDrawing(drawing);
  const part = {
    ...{ x: box.x + crop.x * box.width, y: box.y + crop.y * box.height },
    ...{ width: crop.width * box.width, height: crop.height * box.height },
  };
  const { cut } = await import('./cut.ts');
  const { kept, isOver } = cut(drawing, part);
  const { children } = tone === 'monochrome' ? recolored(kept, toneOf(theme.colors.primary)) : kept;
  const viewBox = `${part.x} ${part.y} ${part.width} ${part.height}`;
  return {
    content: drawn({ tag: 'svg', attributes: { viewBox }, children }, contained(part, rect)),
    ...(isOver &&
      crop.width * crop.height < 1 && { problem: { kind: 'annotation' as const, detail: say.cut } }),
  };
}

async function image(
  block: BlockOf<'image'>,
  context: ContentContext,
  source: ObjectSource | undefined,
  least: number,
): Promise<Shown> {
  const { rect, theme } = context;
  const { id, asset, crop, tone } = block;
  const without = (kind: 'loading' | 'error', detail: string, more: Partial<Problem> = {}): Shown => ({
    content: blank(rect, theme),
    problem: { kind, detail, ...more },
  });
  if (asset === null) return without('error', say.noImage, { isLasting: true });
  if (!source) return without('error', say.signedOut, { isLasting: true });
  const { assets, images, last } = keptFor(source.key);
  const wait = (): Shown => {
    const before = last.get(id);
    return before
      ? { ...before, problem: { kind: 'loading', detail: say.loading } }
      : without('loading', say.loading);
  };
  const lost = (isLasting: boolean) =>
    isLasting ? without('error', say.goneImage, { isLasting }) : without('error', say.image);
  const read = ask(assets, asset, source, () => source.read(asset));
  if (read.state === 'waiting') return wait();
  if (read.state === 'failed') return lost(read.isLasting);
  const { value } = read;
  let shown: Shown;
  if (value instanceof Blob) {
    const color = tone === 'monochrome' ? theme.colors.primary : null;
    const key = [asset, ...Object.values(crop), rect.width, rect.height, color].join(' ');
    const made = ask(images, key, source, async () => {
      const pixels: Pixels = await imageFor(value, rect, crop, color);
      const { type, base64, density } = pixels;
      return { file: { id: `image-${++files}`, type, base64 }, density };
    });
    if (made.state === 'waiting') return wait();
    if (made.state === 'failed') return lost(made.isLasting);
    const { file, density } = made.value;
    shown = {
      ...{ content: { kind: 'image', file: file.id }, file },
      ...(density < least - 0.5 && {
        problem: { kind: 'annotation', detail: say.blurred(Math.floor(density)) },
      }),
    };
  } else {
    const cut = await cutDrawing(block, value, context).catch(() => null);
    if (!cut) return lost(false);
    shown = cut;
  }
  last.set(id, shown);
  return shown;
}
function keptFor(key: object): Kept {
  const found = kept.get(key) ?? { assets: new Map(), images: new Map(), last: new Map() };
  kept.set(key, found);
  return found;
}
/** What is chosen, once it was read for the page. */
export const assetIn = (key: object, asset: string): Blob | SvgNode | null => {
  const job = kept.get(key)?.assets.get(asset);
  return job?.state === 'ready' ? job.value : null;
};

const THICK = 0.8;
/** What is left of a rectangle around a hole. */
function around({ x, y, width, height }: Rect, hole: Rect): Rect[] {
  const [right, bottom] = [x + width, y + height];
  const [top, foot] = [Math.max(y, hole.y), Math.min(bottom, hole.y + hole.height)];
  const parts = [
    { x, y, width, height: Math.min(bottom, hole.y) - y },
    { x, y: Math.max(y, hole.y + hole.height), width, height: 0 },
    { x, y: top, width: Math.min(right, hole.x) - x, height: foot - top },
    { x: Math.max(x, hole.x + hole.width), y: top, width: 0, height: foot - top },
  ];
  (parts[1] as Rect).height = bottom - (parts[1] as Rect).y;
  (parts[3] as Rect).width = right - (parts[3] as Rect).x;
  return parts.filter((part) => part.width > 0 && part.height > 0);
}
function shapeNodes({ shape, paint }: BlockOf<'shape'>, rect: Rect, theme: PageTheme): SvgNode[] {
  const { width, height } = rect;
  const { line, primary, surface } = theme.colors;
  const own = shape === 'rectangle' || shape === 'line' ? line : primary;
  const solid =
    paint.kind === 'gradient'
      ? { ...paint, from: paint.from ?? primary, to: paint.to ?? surface }
      : { ...paint, color: paint.color ?? own };
  if (shape === 'rectangle') return paintNodes(solid, rect);
  // A pattern is told by the way its line is drawn.
  const isDotted = solid.kind === 'pattern' && solid.pattern === 'dots';
  const dash = solid.kind === 'pattern' && {
    'stroke-dasharray': isDotted ? `0 ${3 * THICK}` : `${4 * THICK} ${2 * THICK}`,
    ...(isDotted && { 'stroke-linecap': 'round' as const }),
  };
  const color = solid.kind === 'gradient' ? solid.to : solid.color;
  const path = (d: string): SvgNode => ({
    ...{
      tag: 'path',
      attributes: { d, fill: 'none', stroke: color, 'stroke-width': THICK, ...dash },
      children: [],
    },
  });
  if (shape === 'frame') {
    const [in1, in2] = [width - THICK / 2, height - THICK / 2];
    if (dash) return [path(`M${THICK / 2} ${THICK / 2}H${in1}V${in2}H${THICK / 2}Z`)];
    const hole = { x: THICK, y: THICK, width: width - 2 * THICK, height: height - 2 * THICK };
    return paintNodes(solid, rect).flatMap(({ attributes }) =>
      around(attributes as unknown as Rect, hole).map(
        (part): SvgNode => ({ tag: 'rect', attributes: { ...attributes, ...part }, children: [] }),
      ),
    );
  }
  // Along the longer side: drawn from left to right, then turned.
  const isDown = height > width;
  const [length, breadth] = isDown ? [height, width] : [width, height];
  const head = shape === 'arrow' ? Math.min(5, breadth, length / 2) : 0;
  const middle = breadth / 2;
  const shaft =
    solid.kind === 'pattern'
      ? [path(`M${THICK / 2} ${middle}H${length - head - (isDotted ? THICK : 0)}`)]
      : paintNodes(solid.kind === 'gradient' ? { ...solid, direction: 'right' } : solid, {
          width: length - head,
          height: Math.min(THICK, breadth),
        }).map(({ attributes, ...node }) => ({
          ...node,
          attributes: { ...attributes, y: middle - Math.min(THICK, breadth) / 2 },
        }));
  const tip = `M${length} ${middle}L${length - head} ${middle - head / 2}V${middle + head / 2}Z`;
  const nodes: SvgNode[] = [
    ...shaft,
    ...(head > 0 ? [{ tag: 'path' as const, attributes: { d: tip, fill: color }, children: [] }] : []),
  ];
  return isDown
    ? [{ tag: 'g', attributes: { transform: `translate(${width} 0) rotate(90)` }, children: nodes }]
    : nodes;
}

// A phone at reading distance tells two squares of this side apart, printed.
const SMALLEST_MODULE = 0.5;
async function qr(
  { url, mode }: BlockOf<'qr'>,
  { rect, theme, grid, measurer }: ContentContext,
): Promise<Shown> {
  const caption = await measurer.freeze({
    text: mode === 'auto' ? [{ kind: 'body', align: 'center', runs: [{ text: url }] }] : [],
    ...{ role: 'note', width: rect.width, theme, body: grid.body },
  });
  const below = caption.length > 0 ? heightOf(caption) + 1 : 0;
  const side = Math.max(1, Math.min(rect.width, rect.height - below));
  const { text, background } = theme.colors;
  const isRead =
    contrastRatio(text, background) >= 4.5 &&
    contrastRatio(background, '#000000') > contrastRatio(text, '#000000');
  const modules = qrOf(url);
  const drawing = isRead
    ? drawQr(modules, side, text, background)
    : drawQr(modules, side, '#000000', '#ffffff');
  // With its margin.
  const module = side / boxOfDrawing(drawing).width;
  const top = Math.max(0, (rect.height - below - side) / 2);
  return {
    content: {
      kind: 'drawing',
      caption: caption.map((paragraph) => ({ ...paragraph, y: paragraph.y + top + side + 1 })),
      drawingRect: { x: (rect.width - side) / 2, y: top, width: side, height: side },
      drawing,
    },
    ...(module < SMALLEST_MODULE && { problem: { kind: 'annotation', detail: say.smallQr } }),
  };
}

export const isObject = (block: Block): block is ObjectBlock =>
  ['pictogram', 'image', 'shape', 'qr'].includes(block.type);
export const altOfObject = (block: ObjectBlock): string | null =>
  block.alt ?? (block.type === 'qr' ? objectTexts.qrAlt(block.url) : null);

/** Of one page: its images share their room. In the order of the page. */
export function drawer(source: ObjectSource | undefined, format: FormatId) {
  const least = FORMATS[format].medium === 'print' ? 200 : 96;
  const used = new Map<string, File>();
  const drawings: SvgNode[] = [];
  let asked = 0;
  return {
    files: () => [...used.values()],
    async draw(block: ObjectBlock, context: ContentContext): Promise<Shown> {
      const { rect, theme } = context;
      if (block.type === 'pictogram') return pictogram(block, context);
      if (block.type === 'qr') return qr(block, context);
      if (block.type === 'shape')
        return { content: drawn(svg(rect, shapeNodes(block, rect, theme)), inside(rect)) };
      const refuse = (detail: string): Shown => ({
        content: blank(rect, theme),
        problem: { kind: 'error', detail, isLasting: true },
      });
      if (block.asset !== null && ++asked > MAX_IMAGES) return refuse(say.tooManyImages);
      const shown = await image(block, context, source, least);
      const { file, content } = shown;
      if (file) {
        const bytes = [...used.values(), ...(used.has(file.id) ? [] : [file])].reduce(
          (sum, { base64 }) => sum + (base64.length * 3) / 4,
          0,
        );
        if (bytes > MAX_IMAGES_BYTES) return refuse(say.tooHeavy);
        used.set(file.id, file);
      } else if (content.kind === 'drawing') {
        if (!withinLimits([...drawings, content.drawing], MAX_DRAWN_VALUES)) return refuse(say.tooDetailed);
        drawings.push(content.drawing);
      }
      return shown;
    },
  };
}
