import {
  type Block,
  type ComputedBlock,
  contrastRatio,
  convert,
  type DataResult,
  type PageTheme,
  type Rect,
} from '../schema/index.ts';
import type { Finding, RuleId } from './check.ts';
import { chosenIn, huesIn, paletteOf } from './colors.ts';
import { apply, boxOf, cornersOf, distanceOf, gapOf, isNear, type Point, within } from './geometry.ts';
import { type Behind, behind, type Item, type Scene, type Words } from './scene.ts';

export type Rule = (scene: Scene) => Finding[];
type Detail = Finding['detail'];
const warn = (
  rule: RuleId,
  { block }: Pick<Item, 'block'>,
  detail: Detail = {},
  others: string[] = [],
): Finding => ({ rule, level: 'warning', block: block.id, others, detail });
const inform = (...of: Parameters<typeof warn>): Finding => ({ ...warn(...of), level: 'info' });
const tenth = (value: number) => Math.round(value * 10) / 10 + 0;
const wordsOf = ({ drawn }: Item) => drawn.marks.filter((mark) => mark.kind === 'words');

// WCAG 2.1: a large text needs less.
const TEXT = 4.5;
const LARGE = 3;
const neededBy = ({ size, bold }: Words) => (size >= (bold ? 14 : 18) - 0.01 ? LARGE : TEXT);
// Along the line, one per two letters or so: what is behind may change under any of them.
const samplesOf = (corners: readonly Point[]): Point[] => {
  const [[x1, y1], [x2, y2], [x3, y3], [x4, y4]] = corners as [Point, Point, Point, Point];
  const count = Math.max(3, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / (2 * Math.hypot(x4 - x1, y4 - y1))));
  return Array.from({ length: count }, (_, i) => {
    const at = 0.05 + (0.9 * i) / (count - 1);
    return [((x1 + x4) * (1 - at) + (x2 + x3) * at) / 2, ((y1 + y4) * (1 - at) + (y2 + y3) * at) / 2];
  });
};
// The colour of a line that a person placed, and where it runs. A line of the theme is a decoration.
function strokeOf({ block, shown }: Item, theme: PageTheme): { color: string; points: Point[] } | null {
  const { width: w, height: h } = shown.rect;
  if (block.type === 'pictogram') return { color: theme.colors[block.tint], points: [[w / 2, h / 2]] };
  if (block.type !== 'shape' || block.shape === 'rectangle' || block.paint.kind !== 'solid') return null;
  const { color } = block.paint;
  if (color === null) return null;
  const along = [0.1, 0.5, 0.9].map((at): Point => (w >= h ? [at * w, h / 2] : [w / 2, at * h]));
  const around: Point[] = [
    [w / 2, 0],
    [w, h / 2],
    [w / 2, h],
    [0, h / 2],
  ];
  return { color, points: block.shape === 'frame' ? around : along };
}
const contrast: Rule = (scene) =>
  scene.items.flatMap((item, rank) => {
    let worst: { share: number; detail: Detail; under: string | null } | null = null;
    let unknown: Extract<Behind, { unknown: string }> | null = null;
    const look = (color: string, needed: number, before: number, points: readonly Point[]) => {
      for (const point of points) {
        const under = behind(scene, rank, before, apply(item.toPage, point));
        if ('unknown' in under) {
          unknown ??= under;
          continue;
        }
        const ratio = contrastRatio(color, under.color);
        const share = ratio / needed;
        if (share >= (worst?.share ?? 1)) continue;
        // Rounded down: 4.49 must not be shown as enough.
        const detail = { ratio: Math.floor(ratio * 10) / 10, needed, color, background: under.color };
        worst = { share, detail, under: under.block };
      }
    };
    item.drawn.marks.forEach((mark, m) => {
      if (mark.kind === 'words') look(mark.color, neededBy(mark), m, samplesOf(mark.corners));
    });
    const stroke = strokeOf(item, scene.theme);
    if (stroke) look(stroke.color, LARGE, 0, stroke.points);
    // Assigned in a function, which the types do not follow.
    const found = worst as { detail: Detail; under: string | null } | null;
    const seen = unknown as Extract<Behind, { unknown: string }> | null;
    if (found) {
      const { under, detail } = found;
      return [warn('contrast', item, detail, under === null || under === item.block.id ? [] : [under])];
    }
    return seen ? [warn('contrast', item, { over: seen.unknown }, [seen.block])] : [];
  });

// Points: 7 in print, 12 pixels on a screen.
const SMALLEST = { print: 7, screen: 9 };
// What the engine gives by itself to the sources and the notes, whose size nobody chooses.
// On a narrow banner, it is less than 12 pixels.
const OWN_SHARE = 0.8;
const smallText: Rule = ({ items, format, input }) => {
  const own = Math.min(SMALLEST[format.medium], OWN_SHARE * input.layout.grid.body);
  return items.flatMap((item) => {
    const { block } = item;
    const isOwn = block.type === 'text' && (block.role === 'sources' || block.role === 'note');
    const least = isOwn ? own : SMALLEST[format.medium];
    const size = Math.min(...wordsOf(item).map((words) => words.size));
    // The sizes of a drawing are rounded.
    return size < least - 0.02
      ? [warn('small-text', item, { size: Math.floor(size * 10) / 10, least: tenth(least) })]
      : [];
  });
};

export const OUTSIDE = 0.05;
/** In millimetres, how far something goes out of the frame of its block, or 0. */
export function excessOf({ shown, drawn }: Pick<Item, 'shown' | 'drawn'>): number {
  const { width, height } = shown.rect;
  const beyond = ({ x, y, width: w, height: h }: Rect, frame: Rect) =>
    [frame.x - x, x + w - frame.x - frame.width, frame.y - y, y + h - frame.y - frame.height] as const;
  const { text, drawing } = drawn;
  const excess: number[] = [];
  if (text) {
    const [left, right, top, bottom] = beyond(text, { x: 0, y: 0, width, height });
    // A browser lets a cut word that loses its kerning go a little over, without cutting any letter.
    const kerning = Math.max(
      OUTSIDE,
      ...drawn.marks.map((mark) => (mark.kind === 'words' ? mark.size : 0)).map((size) => size * 0.035),
    );
    excess.push(top, bottom, left > kerning ? left : 0, right > kerning ? right : 0);
  }
  if (drawing && shown.content.kind === 'drawing')
    excess.push(
      ...beyond(drawing, shown.content.drawingRect),
      ...beyond(shown.content.drawingRect, { x: 0, y: 0, width, height }),
    );
  const most = Math.max(0, ...excess);
  return most > OUTSIDE + 1e-6 ? most : 0;
}
const textOutside: Rule = ({ items }) =>
  items.flatMap((item): Finding[] => {
    const by = excessOf(item);
    return by > 0
      ? [{ ...warn('text-outside', item, { by: Math.max(0.1, tenth(by)) }), level: 'blocking' }]
      : [];
  });

// Millimetres. Snapped blocks share an edge without covering each other.
const TOUCHING = 0.01;
export const covers = (a: readonly Point[][], b: readonly Point[][]) =>
  a.some((one) => b.some((other) => gapOf(one, other) < -TOUCHING));
// The middle of a frame is empty, and an arrow leaves most of its box.
const isHollow = ({ type, ...block }: Block) =>
  type === 'shape' && 'shape' in block && (block.shape === 'frame' || block.shape === 'arrow');
// Whether `item` hides more than half of the frame of `other`, point by point: both may be turned.
const SIDE = 10;
function hides(item: Item, other: Item): boolean {
  if (!isNear(item.frameBox, other.frameBox, 0)) return false;
  const { width, height } = other.shown.rect;
  const frame = { ...item.shown.rect, x: 0, y: 0 };
  let hidden = 0;
  for (let i = 0; i < SIDE * SIDE; i++) {
    const point: Point = [
      (((i % SIDE) + 0.5) * width) / SIDE,
      ((Math.floor(i / SIDE) + 0.5) * height) / SIDE,
    ];
    if (within(frame, apply(item.toBlock, apply(other.toPage, point)))) hidden++;
  }
  return hidden > (SIDE * SIDE) / 2;
}
const isPhoto = ({ block }: Item) => block.type === 'image' && block.asset !== null;
const overlap: Rule = ({ items }) =>
  items.flatMap((item, rank): Finding[] => {
    const under = items.slice(0, rank);
    if (!item.isFree) {
      const others = under.filter(
        (other) => !other.isFree && covers([cornersOf(item.shown.rect)], [cornersOf(other.shown.rect)]),
      );
      return others.length === 0 ? [] : [{ ...warn('overlap', item, {}, idsOf(others)), level: 'blocking' }];
    }
    if (isHollow(item.block)) return [];
    const others = under.filter(({ words, wordBoxes }) =>
      covers(
        item.outlines,
        words.filter((_, i) => isNear(item.box, wordBoxes[i] as Rect, 0)),
      ),
    );
    if (others.length > 0) return [warn('overlap', item, {}, idsOf(others))];
    const photos = isPhoto(item) ? under.filter((other) => isPhoto(other) && hides(item, other)) : [];
    return photos.length === 0 ? [] : [inform('overlap', item, {}, idsOf(photos))];
  });
const idsOf = (items: readonly Item[]) => items.map(({ block }) => block.id);

const MOST_HUES = 6;
const tooManyColors: Rule = ({ items }) => {
  const chosen = items.filter(({ block }) => chosenIn(block).length > 0);
  // A photograph has the colours that it has; a shape, those of its paint.
  const drawn = items
    .filter(({ block }) => !['shape', 'image', 'map'].includes(block.type))
    .flatMap((item) => [...item.drawn.colors]);
  const count = huesIn([...drawn, ...chosen.flatMap(({ block }) => chosenIn(block))]);
  // Those of the theme alone are not a choice.
  if (count <= Math.max(MOST_HUES, huesIn(drawn))) return [];
  const detail = { count, most: MOST_HUES };
  return [{ rule: 'too-many-colors', level: 'warning', block: null, others: idsOf(chosen), detail }];
};

const crowded: Rule = ({ input: { layout } }) =>
  layout.crowded
    ? [{ rule: 'crowded', level: 'warning', block: null, others: [], detail: { density: layout.density } }]
    : [];

// Points per inch. A screen format is made of its own pixels.
const SHARPEST = { print: 200, screen: 96 };
export const imageOf = (block: Block, { input }: Pick<Scene, 'input'>) =>
  block.type === 'image' && block.asset !== null ? input.images.get(block.asset) : undefined;
const lowResolution: Rule = (scene) =>
  scene.items.flatMap((item) => {
    const { block, shown } = item;
    const image = imageOf(block, scene);
    if (block.type !== 'image' || !image) return [];
    const [width, height] = [image.width * block.crop.width, image.height * block.crop.height];
    const { rect } = shown;
    const density = Math.min(
      width / convert(rect.width, 'mm', 'pt'),
      height / convert(rect.height, 'mm', 'pt'),
    );
    const least = SHARPEST[scene.format.medium];
    return density * 72 < least - 0.01
      ? [warn('low-resolution', item, { density: Math.floor(density * 72), least })]
      : [];
  });

const offPalette: Rule = ({ items, theme }) => {
  const known = new Set(paletteOf(theme));
  return items.flatMap((item) => {
    const color = chosenIn(item.block).find((one) => !known.has(one));
    return color ? [warn('off-palette', item, { color })] : [];
  });
};

const pointsOf = ({ points, series = [] }: DataResult) => [...points, ...series.flatMap((one) => one.points)];
const masked: Rule = ({ items, input }) =>
  items.flatMap((item) => {
    const result = input.results.get(item.block.id);
    if (!result) return [];
    const count =
      pointsOf(result).filter((point) => point.masked || point.previousMasked).length +
      // A crossed table without columns: all its cells are protected.
      Number(result.totalMasked || result.previousTotalMasked || result.series?.length === 0);
    return count > 0 ? [inform('masked', item, { count })] : [];
  });
const provisional: Rule = ({ items, input }) =>
  items.flatMap((item) =>
    input.results.get(item.block.id)?.provisional ? [inform('provisional', item)] : [],
  );

// A caption is meant to be close to its picture.
const isCaptioned = (...blocks: Block[]) =>
  blocks.some(({ type }) => type === 'text') &&
  blocks.some(({ type }) => type === 'image' || type === 'chart' || type === 'map');
// So is a rule under a title.
const tooClose: Rule = ({ items, input }) => {
  const free = items.filter(({ isFree, block }) => isFree && block.type !== 'shape');
  const least = input.layout.grid.gutter;
  return free.flatMap((item, rank) => {
    let nearest = least - TOUCHING;
    const others = free.slice(0, rank).filter((other) => {
      if (isCaptioned(item.block, other.block) || !isNear(item.box, other.box, least)) return false;
      if (covers(item.outlines, other.outlines)) return false;
      const gap = Math.min(
        ...item.outlines.flatMap((one) => other.outlines.map((two) => distanceOf(one, two))),
      );
      if (gap >= least - TOUCHING) return false;
      nearest = Math.min(nearest, gap);
      return true;
    });
    if (others.length === 0) return [];
    return [warn('too-close', item, { gap: tenth(nearest), least: tenth(least) }, idsOf(others))];
  });
};

// Millimetres, that a printer may cut.
const SAFE = 5;
/** The least distance to an edge of the page. Negative: beyond it. */
export const marginOf = ({ x, y, width, height }: Rect, format: Scene['format']): number =>
  Math.min(x, y, format.width - x - width, format.height - y - height);
const safeZone: Rule = ({ items, format, input }) =>
  items.flatMap((item): Finding[] => {
    // A picture is cut on purpose up to the end of the bleed, not further.
    const isPicture = isPhoto(item) || item.block.type === 'map';
    if (!isPicture && item.words.length === 0) return [];
    const margin = marginOf(isPicture ? item.frameBox : boxOf(item.words.flat()), format);
    const least = isPicture ? 0 - input.document.bleed : SAFE;
    const isLost = !isPicture && margin < -OUTSIDE;
    if (!isLost && (format.medium !== 'print' || margin >= least - TOUCHING)) return [];
    const found = warn('safe-zone', item, { margin: tenth(margin), least });
    return [isLost ? { ...found, level: 'blocking' } : found];
  });

const twoHeroes: Rule = ({ items, input: { template } }) => {
  const heroes = items.filter(
    ({ block: { type, placement } }) =>
      type === 'kpi' && placement.mode === 'grid' && placement.slot === 'hero',
  );
  // A template may be made for more.
  const wanted = template.wants.filter(({ slot, block }) => slot === 'hero' && block === 'figure');
  const most = Math.max(1, ...wanted.map(({ count }) => count));
  return heroes.slice(most).map((item) => warn('two-heroes', item, {}, idsOf(heroes.slice(0, most))));
};

// A shape or a pictogram is a decoration; a text, a figure and a chart say themselves what they are.
const speaks = (block: Block, { alt }: ComputedBlock) =>
  alt !== null ||
  !(
    (block.type === 'image' && block.asset !== null) ||
    block.type === 'map' ||
    block.type === 'table' ||
    block.type === 'qr'
  );
const missingAlt: Rule = ({ items }) =>
  items.filter(({ block, shown }) => !speaks(block, shown)).map((item) => warn('missing-alt', item));

// The version of an indicator may change how it is written.
const units: Rule = ({ items, input }) => {
  const first = new Map<string, { item: Item; result: DataResult }>();
  return items.flatMap((item) => {
    const result = input.results.get(item.block.id);
    if (!result || result.typed) return [];
    const id = result.indicator.split('@')[0] as string;
    const known = first.get(id);
    if (!known) first.set(id, { item, result });
    if (!known || (known.result.unit === result.unit && known.result.decimals === result.decimals)) return [];
    const detail = {
      name: result.name,
      ...{ unit: result.unit, otherUnit: known.result.unit },
      ...{ decimals: result.decimals, otherDecimals: known.result.decimals },
    };
    return [warn('units', item, detail, [known.item.block.id])];
  });
};

const MOST_ROWS = 15;
const longTable: Rule = ({ items, input: { definition, results }, format }) =>
  items.flatMap((item) => {
    const { block } = item;
    if (block.type !== 'table' || format.medium !== 'print') return [];
    const { data } = block;
    const rows =
      data.from === 'table'
        ? definition.tables.find(({ id }) => id === data.table)?.rows.length
        : results.get(block.id)?.points.length;
    return (rows ?? 0) > MOST_ROWS ? [warn('long-table', item, { rows: rows ?? 0, most: MOST_ROWS })] : [];
  });

export const RULES: readonly Rule[] = [
  ...[textOutside, overlap, safeZone, contrast, smallText, tooClose, twoHeroes, lowResolution],
  ...[missingAlt, offPalette, units, longTable, crowded, tooManyColors, masked, provisional],
];
