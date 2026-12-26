import type { AppSettings } from '../api/index.ts';
import { clean } from '../charts/draw.ts';
import type { Fact } from '../facts/index.ts';
import { blocksOfSlot } from '../layout/index.ts';
import { fold } from '../phrases/figures.ts';
import { holesOf } from '../phrases/index.ts';
import {
  type Block,
  type ChartKind,
  type DataRequest,
  type Definition,
  type Entity,
  type Indicator,
  type Page,
  pageOf,
  slotIdSchema,
} from '../schema/index.ts';
import { holdsAddress, withoutAddress, withoutInvisible } from './address.ts';
import { type ActionName, type AssistContext, MAX_CONTEXT } from './catalogue.ts';
import { type KnownMaps, layersOf, MAP_ACTION_NAMES, MAX_BLOCKS_BESIDE_MAPS, type MapsInput } from './map.ts';

export type ContextInput = {
  definition: Definition;
  /** From 0, the page shown: the only one that is told. */
  page: number;
  selection: readonly string[];
  request: string;
  can: readonly ActionName[];
  settings: Pick<AppSettings, 'subjects' | 'indicators' | 'skins'>;
  // Found in the request, by the browser.
  entities: readonly { level: string; code: string; name: string }[];
  templates: readonly { ref: string; name: string }[];
  kinds: readonly ChartKind[];
  // The best first, as `factsOf` gives them.
  facts: readonly Fact[];
  // Without it, the maps are blocks like the others.
  maps?: MapsInput;
};
export type Known = Partial<KnownMaps> & {
  context: AssistContext;
  // Never sent: what the short keys stand for.
  entities: ReadonlyMap<string, Entity>;
  facts: ReadonlyMap<string, Fact>;
};

// The limits of `assistContextSchema`.
const MAX = {
  ...{ name: 120, about: 200, selection: 50, blocks: 60, subjects: 50, indicators: 40, dimensions: 20 },
  ...{ entities: 20, templates: 20, themes: 40, kinds: 30, facts: 24, holes: 10 },
};
// The schema of the answer only holds the first ones: the model could not choose another.
const MAX_DIFFERENT_DIMENSIONS = 60;
// In characters. The assistant does not write the sources.
const ROOM: Partial<Record<string, number>> = { title: 90, subtitle: 140, sources: 0 };
const PARAGRAPH = 400;

/** A name written by a source or a person, without what would say where the data are. */
function safe(text: string, limit: number): string {
  // The ellipsis of `clean` is one more character.
  const name = clean(withoutAddress(clean(withoutInvisible(text), Number.POSITIVE_INFINITY)), limit - 1);
  return holdsAddress(name) ? '…' : name;
}
const named = <T extends string>(key: T, name: string) => ({ key, name: safe(name, MAX.name) });

const requestOf = (block: Block) =>
  'data' in block && block.data.from === 'catalogue' ? block.data.request : null;
const groupsOf = ({ groupBy }: DataRequest) => {
  if (groupBy.kind === 'none') return null;
  return groupBy.kind === 'time' ? groupBy.unit : groupBy.dimension;
};
// Nothing that the author typed: no title, text, note, description or cell. A selection says which block is meant.
function blockFor(block: Block): AssistContext['blocks'][number] {
  const request = requestOf(block);
  return {
    id: block.id,
    type: block.type,
    role: block.type === 'text' ? block.role : null,
    slot: block.placement.mode === 'grid' ? block.placement.slot : null,
    kind: block.type === 'chart' ? block.kind : null,
    indicator: request?.indicator ?? null,
    by: request && groupsOf(request),
    compare: request?.compare ?? null,
    period: request?.period ? { ...request.period } : null,
    room: block.type === 'text' ? (ROOM[block.role] ?? PARAGRAPH) : 0,
  };
}
// As the page is read: the rank in a slot is that in this list.
function inOrder(page: Page): Block[] {
  const placed: Block[] = slotIdSchema.options.flatMap((slot) => blocksOfSlot(page, slot));
  return [...placed, ...page.blocks.filter((block) => !placed.includes(block))];
}

const wordsOf = (text: string) =>
  (
    fold(text)
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu) ?? []
  ).map((word) => word.replace(/[sx]$/, ''));
/** From 0 to 1: how much of the name, or of one of the other words to find it by, is in the request. */
function matchOf({ name, keywords }: Indicator, asked: ReadonlySet<string>): number {
  const shares = [name, ...keywords].map((text) => {
    const words = wordsOf(text);
    return words.length === 0 ? 0 : words.filter((word) => asked.has(word)).length / words.length;
  });
  return Math.max(...shares);
}
const idOf = (ref: string) => ref.split('@')[0] as string;
/** Those of the page first: only the first dimensions can be chosen. */
function rankedIndicators({ definition, page, settings, request }: ContextInput) {
  // By identifier: the page may use an older version.
  const shown = new Set(
    pageOf(definition, page).blocks.flatMap((block) => {
      const asked = requestOf(block);
      return asked ? [asked.indicator, ...asked.with].map(idOf) : [];
    }),
  );
  const { subject } = definition.parameters;
  const asked = new Set(wordsOf(request));
  const rankOf = (one: Indicator) => {
    if (shown.has(one.id)) return 3;
    return subject !== null && one.subject === subject ? 2 : matchOf(one, asked);
  };
  const ranked = settings.indicators
    .map((one) => ({ one, rank: rankOf(one) }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, MAX.indicators);
  return {
    indicators: ranked.map(({ one }) => one),
    onPage: ranked.filter(({ rank }) => rank === 3).length,
  };
}
function offerOf(indicators: readonly Indicator[]): AssistContext['offer']['indicators'] {
  const known = new Set<string>();
  return indicators.map((one) => ({
    key: `${one.id}@${one.version}`,
    name: safe(one.name, MAX.name),
    about: safe(one.definition, MAX.about),
    dated: one.date !== null,
    dimensions: one.dimensions
      .slice(0, MAX.dimensions)
      .filter(({ id }) => known.has(id) || (known.size < MAX_DIFFERENT_DIMENSIONS && known.add(id)))
      .map(({ id, name }) => named(id, name)),
  }));
}

const firstWith = <T>(list: readonly T[], isFirst: (one: T) => boolean): T[] => [
  ...list.filter(isFirst),
  ...list.filter((one) => !isFirst(one)),
];
const lengthOf = (value: unknown) => JSON.stringify(value).length;
/**
 * Shortens the least useful first, until the context can be sent. `onPage`: how many of the first indicators the page
 * uses; they go last.
 */
function trim(context: AssistContext, onPage: number): AssistContext {
  let length = lengthOf(context);
  const isLong = () => length > MAX_CONTEXT;
  const pop = (list: unknown[], least: number) => {
    // With its comma.
    while (list.length > least && isLong()) length -= lengthOf(list.pop()) + 1;
  };
  const { subjects, indicators, templates, themes } = context.offer;
  for (const one of indicators.toReversed()) {
    if (!isLong()) break;
    length -= lengthOf(one.about) - 2;
    one.about = '';
  }
  pop(indicators, Math.max(1, onPage));
  for (const list of [themes, templates, subjects, context.layers ?? []]) pop(list, 1);
  for (let least = MAX.dimensions; least >= 0; least--)
    for (const { dimensions } of indicators.toReversed()) pop(dimensions, least);
  pop(indicators, 1);
  pop(context.layers ?? [], 0);
  return context;
}

/** What the assistant may know of the page. Written field by field: nothing leaves the browser by itself. */
export function contextOf(input: ContextInput): Known {
  const { definition, settings, can, templates, kinds } = input;
  const { format, theme, subject, entity, period } = definition.parameters;
  const chosen = new Set(input.selection);
  const page = pageOf(definition, input.page);
  const hasMaps = !!input.maps && page.blocks.some(({ type }) => type === 'map');
  const ranked = firstWith(
    firstWith(inOrder(page), ({ type }) => hasMaps && type === 'map'),
    ({ id }) => chosen.has(id),
  );
  const kept = new Set(ranked.slice(0, hasMaps ? MAX_BLOCKS_BESIDE_MAPS : MAX.blocks));
  const blocks = inOrder(page).filter((block) => kept.has(block));

  const isHome = (one: Entity) => one.level === entity?.level && one.code === entity.code;
  const candidates = input.entities.slice(0, MAX.entities);
  // Its name is not known here.
  if (entity && !candidates.some(isHome))
    candidates.splice(MAX.entities - 1, 1, { ...entity, name: 'Entité de la page' });
  const facts = new Map(input.facts.slice(0, MAX.facts).map((fact, i) => [`f${i + 1}`, fact]));
  const { indicators, onPage } = rankedIndicators(input);

  const maps = blocks.filter((block) => block.type === 'map');
  const known =
    input.maps && maps.length > 0
      ? layersOf(
          firstWith(maps, ({ id }) => chosen.has(id)),
          input.request,
          input.maps,
          (name) => safe(name, MAX.name),
        )
      : null;
  const isOfMaps = (name: ActionName) => (MAP_ACTION_NAMES as readonly string[]).includes(name);

  const context: AssistContext = {
    can: can.filter((name) => known || !isOfMaps(name)),
    page: {
      ...{ format, theme, subject, period: { ...period } },
      template: definition.template.ref,
      density: definition.template.density,
      entity: entity && `e${candidates.findIndex(isHome) + 1}`,
    },
    selection: blocks.flatMap(({ id }) => (chosen.has(id) ? [id] : [])).slice(0, MAX.selection),
    blocks: blocks.map(blockFor),
    offer: {
      subjects: firstWith(settings.subjects, ({ id }) => id === subject)
        .slice(0, MAX.subjects)
        .map(({ id, name }) => named(id, name)),
      indicators: offerOf(indicators),
      entities: candidates.map(({ name }, i) => named(`e${i + 1}`, name)),
      templates: firstWith(templates, ({ ref }) => ref === definition.template.ref)
        .slice(0, MAX.templates)
        .map(({ ref, name }) => named(ref, name)),
      themes: firstWith(settings.skins, ({ id, version }) => `${id}@${version}` === theme)
        .slice(0, MAX.themes)
        .map(({ id, version, name }) => named(`${id}@${version}`, name)),
      kinds: kinds.slice(0, MAX.kinds),
    },
    facts: [...facts].map(([id, fact]) => ({
      ...{ id, kind: fact.kind, indicator: fact.indicator },
      holes: holesOf(fact).slice(0, MAX.holes),
    })),
    ...(known && { layers: known.context }),
  };
  return {
    context: trim(context, onPage),
    entities: new Map(candidates.map(({ level, code }, i) => [`e${i + 1}`, { level, code }])),
    facts,
    ...(known && { layers: known.layers, values: known.values }),
  };
}
