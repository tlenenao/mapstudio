import {
  type BlockOf,
  type ComputedBlock,
  type DecorInput,
  describeMap,
  drawDecor,
  type Entity,
  formatRange,
  groundFactor,
  type LayerFacts,
  type LayerSetting,
  legendOf,
  type MapExtent,
  neutralLayer,
  type PageTheme,
  type PrintFacts,
  type Rect,
  type RichText,
  resolvePeriod,
  type SvgNode,
  sameExactAddress,
  sameProjection,
  type ZoneShapes,
} from '@mapstudio/core';
import type { ZoneExtent } from '@mapstudio/data';
import type { MapHome } from '@mapstudio/map';
// Apart: the SDK does not come with it.
import { type FilterContext, whereOf } from '@mapstudio/map/where';
import { heightOf, type Measurer } from '../text/freeze.ts';
import { mapTexts } from '../texts/map.ts';
import type { BlockProblem } from './compose.ts';

/** What an open map says of itself. Never one of its rows. */
export type SeenMap = {
  /** From the bottom to the top, each with its drawing in the web map or in its service. */
  layers: readonly { facts: LayerFacts; original: unknown }[];
  /** The layers of its background. */
  background: readonly LayerFacts[];
  /** What a print would lose. */
  print: PrintFacts;
  attributions: readonly string[];
  /** Where the web map is by itself. */
  home: MapHome | null;
  /** Another text when the web map was saved with anything else. */
  written: string;
};
type Area = ZoneExtent & { wkid: number };
/** Where the entity of the page is. `area` null: it has no contour. `shapes`: with its neighbours. */
export type EntityPlace = { entity: Entity } & (
  | { status: 'loading' | 'failed' }
  | { status: 'ready'; area: Area | null; shapes: ZoneShapes | null }
);

const say = mapTexts.page;

/** Those of all the maps, in one line. Nothing without any. */
export function creditsOf(maps: readonly (SeenMap | undefined)[]): RichText {
  const all = maps.flatMap((seen) => seen?.attributions ?? []);
  const told = new Set(all.map((text) => text.replace(/[\p{Cc}\s]+/gu, ' ').trim()).filter(Boolean));
  return told.size === 0
    ? []
    : [{ kind: 'body', align: 'left', runs: [{ text: say.credits([...told].join(' ; ')) }] }];
}

type Size = { width: number; height: number };
const MARGIN = 1.05;
// Denominator: an entity that is a point would have none.
const CLOSEST = 500;
function around({ xmin, ymin, xmax, ymax, wkid }: Area, frame: Size): MapExtent {
  const scale = Math.max((xmax - xmin) / frame.width, (ymax - ymin) / frame.height) * 1000 * MARGIN;
  const step = 10 ** (Math.floor(Math.log10(scale)) - 1);
  // Two digits, never closer than what holds the entity.
  const rounded = scale > CLOSEST ? Math.ceil(scale / step) * step : CLOSEST;
  return { x: (xmin + xmax) / 2, y: (ymin + ymax) / 2, wkid, scale: rounded };
}
// Millimetres.
const LOCATOR = 20;
const DETAIL = 0.1;
const DOT = 0.9;
// Of what a document can hold in one drawing.
const LONGEST = 200_000;
type Rings = readonly (readonly (readonly [number, number])[])[];
function boxOf(rings: Rings): ZoneExtent {
  const box = { xmin: Infinity, ymin: Infinity, xmax: -Infinity, ymax: -Infinity };
  for (const [x, y] of rings.flat()) {
    box.xmin = Math.min(box.xmin, x);
    box.ymin = Math.min(box.ymin, y);
    box.xmax = Math.max(box.xmax, x);
    box.ymax = Math.max(box.ymax, y);
  }
  return box;
}
/** The entity among its neighbours. Null: it would not say where it is. */
function locatorOf({ zones }: ZoneShapes, { code }: Entity, { colors }: PageTheme): SvgNode | null {
  const own = zones.filter((zone) => zone.code.trim() === code.trim()).flatMap(({ rings }) => rings);
  const all = zones.flatMap(({ rings }) => rings);
  if (own.length === 0 || own.length === all.length) return null;
  const { xmin, ymin, xmax, ymax } = boxOf(all);
  const scale = LOCATOR / Math.max(xmax - xmin, ymax - ymin);
  const write = (rings: Rings) => {
    let d = '';
    for (const ring of rings) {
      let last = [Infinity, Infinity] as const;
      const kept = ring.flatMap(([x, y]) => {
        const at = [(x - xmin) * scale, (ymax - y) * scale] as const;
        if (Math.hypot(at[0] - last[0], at[1] - last[1]) < DETAIL) return [];
        last = at;
        return [at.map((side) => side.toFixed(2)).join(',')];
      });
      if (kept.length > 2) d += `M${kept.join('L')}Z`;
    }
    return d;
  };
  const [around, inside] = [write(all), write(own)];
  if (around.length > LONGEST) return null;
  const line = { stroke: colors.muted, 'stroke-width': 0.1 };
  const path = (d: string, fill: string): SvgNode => ({
    ...{ tag: 'path', children: [] },
    attributes: { d, fill, 'fill-rule': 'evenodd', ...line },
  });
  const box = boxOf(own);
  // Too small to be seen by its shape.
  const isDot = Math.max(box.xmax - box.xmin, box.ymax - box.ymin) * scale < 2 * DOT;
  const [cx, cy] = [(box.xmin + box.xmax) / 2 - xmin, ymax - (box.ymin + box.ymax) / 2];
  return {
    tag: 'svg',
    attributes: { viewBox: `0 0 ${(xmax - xmin) * scale} ${(ymax - ymin) * scale}` },
    children: [
      path(around, colors.surface),
      isDot
        ? {
            tag: 'circle',
            attributes: { cx: cx * scale, cy: cy * scale, r: DOT, fill: colors.primary },
            children: [],
          }
        : path(inside, colors.primary),
    ],
  };
}

// Between the map and its credits. Millimetres.
const GAP = 1;
const LONGEST_ALT = 2000;
/** Of this layer of the map. One made for another address does nothing. */
const isOf = ({ key, url }: LayerSetting, facts: LayerFacts) =>
  key === facts.key &&
  (url === null || facts.url === null ? url === facts.url : sameExactAddress(url, facts.url));
/** The words of the author, then those of the map: whole sentences, as many as there is room for. */
function altOf(own: string | null, name: string | undefined, told: string): string {
  const all = [own, name].flatMap((text) => (text?.trim() ? [text.trim().replace(/([^.!?…])$/, '$1.')] : []));
  const text = [...all, told].join(' ');
  return text.length <= LONGEST_ALT ? text : text.slice(0, LONGEST_ALT).replace(/[^.]*$/, '');
}

export type ComposedMap = {
  /** Of the map alone, on the page. */
  rect: Rect;
  /** Over the whole block, after the map. */
  decor: ComputedBlock['content'] | null;
  /** Where the decor draws something, in the block. */
  boxes: readonly Rect[];
  /** Null: that of the block. */
  alt: string | null;
  /** Null: that of the web map. Undefined: not known yet, the map waits. */
  extent: MapExtent | null | undefined;
  /** The same one, with that of the web map once it has said it. */
  shows: MapExtent | null;
  /** The filters, by layer. Without its own, a filtered layer shows nothing. */
  where: Record<string, string>;
  problems: Omit<BlockProblem, 'block'>[];
};
/** A map with what is around it. `credits`: only when no block of sources gives them. */
export async function composeMap(
  { alt, extent: chosen, placement, rotation, layers, decor: choice }: BlockOf<'map'>,
  rect: Rect,
  {
    seen,
    entity,
    place,
    period,
    today,
    insets,
    credits,
    theme,
    body,
    measurer,
  }: {
    seen: SeenMap | undefined;
    entity: Entity | null;
    place: EntityPlace | null;
    period: FilterContext['period'];
    today: string;
    /** The maps that this one situates. */
    insets: DecorInput['insets'];
    credits: RichText;
    theme: PageTheme;
    body: number;
    measurer: Measurer;
  },
): Promise<ComposedMap> {
  const isPlaced = !!entity && place?.entity.level === entity.level && place.entity.code === entity.code;
  const isWaiting = !!entity && (!isPlaced || place.status === 'loading');
  const ready = isPlaced && place.status === 'ready' ? place : null;
  const problems: ComposedMap['problems'] = [];
  const isFailed = isPlaced && place.status === 'failed';
  if (chosen === 'auto' && isFailed) problems.push({ kind: 'error', detail: say.placeFailed });
  else if (choice.locator && (isFailed || (ready?.area && !ready.shapes)))
    problems.push({ kind: 'annotation', detail: say.noLocator });
  if (chosen === 'auto' && ready && !ready.area) problems.push({ kind: 'annotation', detail: say.noPlace });
  const extentIn = (frame: Size): MapExtent | null => {
    if (chosen !== 'auto') return { x: chosen.x, y: chosen.y, wkid: chosen.wkid, scale: chosen.scale };
    if (ready?.area) return around(ready.area, frame);
    if (!seen?.home) return null;
    const { x, y, wkid, scale, width, height } = seen.home;
    // As the map itself does.
    const fitting = Math.max(width / frame.width, height / frame.height) * 1000;
    return { x, y, wkid, scale: scale ?? fitting };
  };
  const isLate = chosen === 'auto' && isWaiting;
  const extentFor = (frame: Size) =>
    isLate ? undefined : chosen !== 'auto' || ready?.area ? extentIn(frame) : null;

  const where: ComposedMap['where'] = {};
  const periods = new Set<string>();
  const shown = (seen?.layers ?? []).map(({ facts, original }) => {
    const own = layers.find((setting) => isOf(setting, facts)) ?? neutralLayer(facts.key, facts.url);
    const { visible = null, opacity = null } = facts;
    return {
      ...{ facts, original },
      setting: { ...own, visible: own.visible ?? visible, opacity: own.opacity ?? opacity },
    };
  });
  for (const { setting, facts } of shown) {
    const { filters, visible } = setting;
    const tell = (kind: 'map-source' | 'map-fields', detail: string) => {
      if (visible !== false) problems.push({ kind, detail });
    };
    if (facts.problem === 'forbidden') tell('map-source', say.refused(facts.title));
    else if (facts.problem)
      // Its fields were read: one of its drawing is gone.
      tell(
        setting.style && facts.problem === 'missing' && facts.fields.length > 0 ? 'map-fields' : 'map-source',
        mapTexts.layer(facts.title, facts.problem),
      );
    if (filters.length === 0 || (facts.problem && facts.fields.length === 0)) continue;
    if (!(facts.isFiltered ?? facts.geometry !== null)) {
      tell('map-fields', say.notFiltered(facts.title));
      continue;
    }
    try {
      where[facts.key] = whereOf(filters, facts.fields, { entity: entity?.code ?? null, period, today });
    } catch {
      tell('map-fields', say.badFilter(facts.title));
      continue;
    }
    for (const { test } of visible === false ? [] : filters) {
      const asked = test.is === 'period' && (test.period ?? period);
      if (asked) periods.add(formatRange(resolvePeriod(asked, today)));
    }
  }
  const shows = isLate ? null : extentIn(rect);
  const bare = { rect, decor: null, boxes: [], alt: null, extent: extentFor(rect), shows, where, problems };
  if (shows && insets.some(({ extent }) => !sameProjection(shows, extent)))
    problems.push({ kind: 'annotation', detail: say.noInset });
  if (!seen || !shows) return bare;

  const note = await measurer.freeze({ text: credits, role: 'note', width: rect.width, theme, body });
  const noted = note.length > 0 ? heightOf(note) + GAP : 0;
  // However long they are, half the block stays for the map.
  const size = { width: rect.width, height: Math.max(rect.height - noted, rect.height / 2) };
  const locator = ready?.shapes ? locatorOf(ready.shapes, ready.entity, theme) : null;
  const hasPictures = shown.some(({ original }) => `${JSON.stringify(original)}`.includes('"picture"'));
  // On demand: few maps have a symbol that is drawn by the SDK only. Without it, the legend says that it is not told.
  const kit = hasPictures ? await import('./picture.ts').catch(() => null) : null;
  const legendsAt = (scale: number) =>
    // Groups, tiles and images have no drawing to tell.
    shown.flatMap((one) =>
      one.facts.geometry === null ? [] : (legendOf(one, theme, scale, kit?.paint) ?? []),
    );
  const drawnIn = (frame: Size, legends?: ReturnType<typeof legendsAt>) => {
    const extent = extentIn(frame) as MapExtent;
    // In the projection of the web map, where the same ground has another scale.
    const there = { ...extent, wkid: seen.home?.wkid ?? extent.wkid };
    const told = legends ?? legendsAt((extent.scale * groundFactor(extent)) / groundFactor(there));
    const drawn = drawDecor({
      ...{ size, body, legends: told, decor: choice, extent, rotation, insets, locator, theme },
      measurer: measurer.measureText,
    });
    return { ...drawn, legends: told, extent };
  };
  // The legend takes room from the map, whose scale then changes, and with it perhaps the layers that are shown.
  const second = drawnIn(drawnIn(size).frame);
  const { frame, decor, boxes, overflow, legends, extent } = drawnIn(second.frame, second.legends);

  if (overflow || rect.height - noted < size.height)
    problems.push({ kind: 'map-legend', detail: say.noRoom });

  // Around the middle of the block, with which it turns.
  const angle = ((placement.mode === 'free' ? placement.rotation : 0) * Math.PI) / 180;
  const [dx, dy] = [(frame.width - rect.width) / 2, (frame.height - rect.height) / 2];
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const name = ready?.shapes?.zones.find(({ code }) => code.trim() === entity?.code.trim())?.name;
  return {
    rect: {
      x: rect.x - dx + dx * cos - dy * sin,
      y: rect.y - dy + dx * sin + dy * cos,
      ...{ width: frame.width, height: frame.height },
    },
    decor:
      decor || note.length > 0
        ? {
            kind: 'drawing',
            caption: note.map((one) => ({ ...one, y: one.y + rect.height - noted + GAP })),
            drawingRect: { x: 0, y: 0, ...size },
            drawing: decor ?? {
              tag: 'svg',
              attributes: { viewBox: `0 0 ${size.width} ${size.height}` },
              children: [],
            },
          }
        : null,
    boxes: [
      ...boxes,
      ...(noted > 0 ? [{ x: 0, y: rect.height - noted, width: rect.width, height: noted }] : []),
    ],
    alt: altOf(
      alt,
      name,
      `${periods.size > 0 ? `${say.period([...periods].join(' ; '))} ` : ''}${describeMap(legends, { extent, rotation })}`,
    ),
    ...{ extent: extentFor(frame), shows: extent, where, problems },
  };
}
