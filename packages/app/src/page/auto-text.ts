import {
  type AppSettings,
  type Block,
  type Definition,
  type Fact,
  type FactInput,
  factsOf,
  formatRange,
  type Indicator,
  isAmongPeers,
  type Page,
  type PageLayout,
  type Paragraph,
  pageOf,
  phraseOf,
  plainText,
  subtitleFrom,
  takeaways,
  templateIn,
  titleFrom,
  type Written,
} from '@mapstudio/core';
import { type BlockData, type DataBlock, type Loaded, shownIn } from '../data/bindings.ts';
import { texts } from '../texts.ts';
import type { BlockProblem, ComposeInput, Composition } from './compose.ts';

/** What the texts say of an indicator: the renderer is given no more. */
type Named = Pick<Indicator, 'id' | 'name' | 'definition' | 'sentence'> & {
  dimensions: readonly Pick<Indicator['dimensions'][number], 'id' | 'zoning'>[];
};
/** What the texts need beside the data. */
export type About = {
  // By reference, the indicators of the blocks.
  versions: ReadonlyMap<string, { status: 'ready'; indicator: Named } | { status: 'loading' | 'error' }>;
  subjects: readonly Pick<AppSettings['subjects'][number], 'id' | 'name'>[];
  // Of the page. Missing: not known yet.
  entityName?: string | null | undefined;
  // The page has changed, and the results are still those of before.
  isBehind?: boolean;
};
export type AutoTexts = {
  // By identifier of block. None for a block without anything to say.
  texts: ReadonlyMap<string, Written>;
  facts: readonly Fact[];
  // By identifier of chart: the sentence of its own best fact.
  said: ReadonlyMap<string, string>;
};

/**
 * As whole words. What only holds the name may be another place: "Zone 10", "Zone 1-bis", "Val-d'Ocre".
 * ponytail: "Val de Ocre" is not told apart from "Ocre"; it would take the names of all the entities.
 */
const namesIn = (text: string, name: string) => {
  const clean = (one: string) => one.normalize('NFC').replace(/\s+/g, ' ').trim();
  const joined = "[\\p{L}\\p{M}\\p{N}\\p{Pd}_'’]";
  const whole = `(?<!${joined}|\\p{N}[.,/])${RegExp.escape(clean(name))}(?!${joined}|[.,/]\\p{N})`;
  return new RegExp(whole, 'u').test(clean(text));
};

/** How much the frames have room for. The title: 2, a fact; 1, the names of the data; 0, without them;
 * -1, nor the entity, which the takeaways name. */
type Room = { title: number; takeaways: number };
const ROOM: Room = { title: 2, takeaways: 3 };
const MAX_TITLE = 90;
/** Less of it for the texts that their frames would cut. Null: nothing to take away. */
function lessRoom(blocks: readonly Block[], overflowing: readonly string[], room = ROOM): Room | null {
  const isCut = (...roles: string[]) =>
    blocks.some(
      (block) => block.type === 'text' && roles.includes(block.role) && overflowing.includes(block.id),
    );
  // The title and the subtitle share the banner.
  if (room.title > -1 && isCut('title', 'subtitle')) return { ...room, title: room.title - 1 };
  if (room.takeaways > 1 && isCut('takeaways')) return { ...room, takeaways: room.takeaways - 1 };
  return null;
}
type Range = NonNullable<Loaded['result']['period']>;
const isSame = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const line = (kind: Paragraph['kind'], text: string): Paragraph => ({
  ...{ kind, align: 'left', runs: [{ text }] },
});

/** Of a block, only what a reader finds in it: a sentence never says another value. Null: nothing. */
function inputFrom(
  block: DataBlock,
  { result, reference }: Loaded,
  { parameters }: Definition,
  { versions }: About,
  range: Range | undefined,
): FactInput | null {
  if (block.data.from !== 'catalogue') return null;
  const { request } = block.data;
  const page = parameters.entity;
  const { entity = page, splitBy, spread, normaliseBy } = request;
  // Their groups are not drawn as such, a rate has the name of its count, and no sentence says a filter.
  if (
    result.filter ||
    splitBy ||
    spread ||
    normaliseBy ||
    (block.type === 'chart' && block.kind === 'locator-map')
  )
    return null;
  const version = versions.get(request.indicator);
  const indicator = version?.status === 'ready' ? version.indicator : null;
  const isPeers = entity === null && indicator !== null && isAmongPeers(request, indicator, page);
  // The sentences name neither the entity nor the period, but for a curve, which names its own.
  if (!isPeers && (entity?.level !== page?.level || entity?.code !== page?.code)) return null;
  const isCurve = result.grouping.kind === 'time';
  // Data without a date have no place under the period of the others.
  const isOwn = !isSame(result.period, range);
  if (isOwn && !isCurve) return null;
  const isFigure = block.type === 'kpi';
  const { previousTotal, ...rest } = result;
  // Null, a comparison may be protected: `factsOf` must know.
  const hasChange = previousTotal === null || (isFigure && block.kind !== 'gauge' && !isOwn);
  return {
    result: {
      ...rest,
      ...(hasChange && previousTotal !== undefined && { previousTotal }),
      ...(isFigure && !isCurve && { grouping: { kind: 'none' } }),
    },
    sentence: indicator?.sentence ?? null,
    trend: isCurve ? result : null,
    self: isPeers && page ? page.code : null,
    // Of the page or of its peers. Not which one: the identifier chooses the wording, which would jump with it.
    entity: isPeers ? 'peers' : null,
    reference: isFigure && !isOwn && reference ? { label: reference.name, result: reference } : null,
    provisional: !!(result.provisional || reference?.provisional),
  };
}

// The same input for the same data: `factsOf` keeps what it found in it.
const inputs = new WeakMap<Loaded, { from: string; input: FactInput | null }>();
function keptFrom(
  block: DataBlock,
  loaded: Loaded,
  definition: Definition,
  about: About,
  range: Range | undefined,
): FactInput | null {
  const ref = block.data.from === 'catalogue' ? block.data.request.indicator : '';
  const version = about.versions.get(ref)?.status;
  const from = JSON.stringify([
    block.type,
    'kind' in block && block.kind,
    block.data,
    definition.parameters.entity,
    version,
    range,
  ]);
  const old = inputs.get(loaded);
  if (old?.from === from) return old.input;
  const input = inputFrom(block, loaded, definition, about, range);
  inputs.set(loaded, { from, input });
  return input;
}

// Inside a list, a name is a common noun, unless it is an acronym.
const listOf = (names: Iterable<string>) =>
  new Intl.ListFormat('fr').format(
    [...names].map((name, i) => (i ? name.replace(/^\p{Lu}(?!\p{Lu})/u, (one) => one.toLowerCase()) : name)),
  );

/** `shown`: the blocks of data that are drawn, in the order of the page. Without a request of its own. */
export function autoTexts(
  definition: Definition,
  shown: readonly DataBlock[],
  results: ReadonlyMap<string, BlockData>,
  about: About,
  room = ROOM,
  // The blocks that find no room on the page.
  lost: ReadonlySet<string> = new Set(),
): AutoTexts {
  const { angle } = templateIn(definition);
  const { parameters } = definition;
  const loadedBlocks = shown.flatMap((block) => {
    const loaded = shownIn(results.get(block.id));
    return loaded ? [{ block, loaded }] : [];
  });
  // The period of the texts: the only one that the figures have, or else that of those that follow the page.
  type Shown = (typeof loadedBlocks)[number];
  const isOfPage = ({ block: { data } }: Shown) =>
    data.from === 'catalogue' && (!data.request.period || isSame(data.request.period, parameters.period));
  const isCurve = ({ loaded: { result } }: Shown) => result.grouping.kind === 'time';
  const rangesOf = (some: Shown[]) =>
    some
      .flatMap(({ loaded }) => loaded.result.period ?? [])
      .filter((one, i, them) => them.findIndex((other) => isSame(one, other)) === i);
  const own = rangesOf(loadedBlocks.filter((one) => !isCurve(one)));
  const ranges = own.length > 0 ? own : rangesOf(loadedBlocks);
  const range = ranges.length === 1 ? ranges[0] : rangesOf(loadedBlocks.filter(isOfPage))[0];
  const all = loadedBlocks.map((one) => ({
    ...one,
    input: keptFrom(one.block, one.loaded, definition, about, range),
  }));
  const has = ({ loaded: { result } }: (typeof all)[number]) =>
    result.total !== null || result.points.some(({ value }) => value !== null);
  const written = new Map<string, Written>();
  // Nothing to tell, but the page is still about something.
  const failed = pageOf(definition, 0).blocks.flatMap((block) => {
    if (results.get(block.id)?.status !== 'error' || !('data' in block) || block.data.from !== 'catalogue')
      return [];
    const version = about.versions.get(block.data.request.indicator);
    return version?.status === 'ready' ? [version.indicator.name] : [];
  });
  const isEmpty = !all.some(has);
  if (isEmpty && failed.length === 0) return { texts: written, facts: [], said: new Map() };

  const facts = factsOf(
    all.flatMap(({ input }) => input ?? []),
    angle,
  );
  const said = new Map(
    all.flatMap(({ block: { id, type }, input }): [string, string][] => {
      const [best] = type === 'chart' && input ? factsOf([input], angle) : [];
      return best ? [[id, plainText(phraseOf(best).text)]] : [];
    }),
  );

  const blocks = pageOf(definition, 0).blocks.flatMap((block) =>
    block.type === 'text' && block.mode === 'auto' && !lost.has(block.id) ? [block] : [],
  );
  const isThere = (role: string) => blocks.some((block) => block.role === role);
  // The title is read with the period: what has no date is not named beside what has one.
  const told = range ? all.filter(({ loaded: { result } }) => result.period) : all;
  const names = new Set(isEmpty ? failed : told.map(({ loaded: { result } }) => result.name));
  const subject = about.subjects.find(({ id }) => id === parameters.subject)?.name ?? listOf(names);
  const period = range ? formatRange(range) : '';
  const entity = about.entityName ?? null;
  const provisional = all.some(
    ({ loaded: { result } }) => result.provisional && isSame(result.period, range),
  );

  // No sentence names the entity: another text of the page must, of its author or not.
  const isNamed =
    !entity ||
    isThere('subtitle') ||
    pageOf(definition, 0).blocks.some(
      (block) =>
        block.type === 'text' &&
        ['title', 'subtitle'].includes(block.role) &&
        block.mode !== 'auto' &&
        !lost.has(block.id) &&
        namesIn(plainText(block.text), entity),
    );
  const isBelow = room.title < 0 && !isNamed && isThere('takeaways') && facts.length > 0;
  const inTitle = isBelow ? null : entity;
  const rest = { entity: isNamed ? null : inTitle, period: isThere('subtitle') ? '' : period };
  // Rather left out than cut, when there is something else to say.
  const isLong =
    (room.title < 1 && !isBelow) ||
    [subject, rest.entity, rest.period].filter(Boolean).join(', ').length > MAX_TITLE;
  // Once on the page: a fact alone is for the takeaways, and the title says what the page is about.
  const hasFact =
    room.title === 2 && isNamed && isThere('title') && !(isThere('takeaways') && facts.length < 2);
  const title = titleFrom(
    hasFact ? facts : [],
    isLong && (inTitle || period)
      ? { subject: '', entity: inTitle, period: entity ? rest.period : period }
      : { subject, ...rest },
  );
  const next = takeaways(
    facts.filter(({ id }) => !title.facts.includes(id)),
    room.takeaways,
  );
  const heading =
    isNamed || (isThere('title') && !isBelow) || !entity
      ? texts.blocks.takeaways
      : `${texts.blocks.takeaways}\u00a0: ${entity}`;
  const below = heading.length + 1;
  const under = subtitleFrom({ entity, period, provisional });
  const of: Partial<Record<(typeof blocks)[number]['role'], Written>> = {
    title,
    subtitle: { text: under ? [line('body', under)] : [], facts: [], spans: [] },
    takeaways: {
      text: [line('heading', heading), ...next.text],
      facts: next.facts,
      spans: next.spans.map((span) => ({ ...span, start: span.start + below, end: span.end + below })),
    },
  };
  if (next.text.length === 0) delete of.takeaways;
  for (const { id, role } of blocks) {
    const one = of[role];
    if (one && one.text.length > 0) written.set(id, one);
  }
  return { texts: written, facts, said };
}

/** The texts, as long as their frames allow, and the page with them. */
export async function fitted<T extends { page: Page; layout: PageLayout }>(
  { definition, results, about }: ComposeInput,
  previous: Composition | null,
  // In the order of the page.
  blocks: readonly DataBlock[],
  dataOf: (block: Block) => BlockData | null,
  problemOf: (block: Block, data: BlockData) => Omit<BlockProblem, 'block'> | null,
  layOutWith: (texts: AutoTexts['texts']) => Promise<T>,
): Promise<T & { now: AutoTexts; isWaiting: boolean }> {
  // While data load, the last texts stay, pale as the charts are. Nor is a figure given without its entity.
  const isWaiting =
    !!about?.isBehind ||
    (!!about && !!definition.parameters.entity && !about.entityName) ||
    blocks.some((block) => dataOf(block)?.status === 'loading');
  if (isWaiting) {
    const now = { texts: previous?.written ?? new Map(), facts: previous?.facts ?? [], said: new Map() };
    return { ...(await layOutWith(now.texts)), now, isWaiting };
  }
  const lost = new Set<string>();
  let room: Room | undefined;
  for (;;) {
    // Only what is drawn: a sentence about a message or a missing block would say more than the page.
    const shown = blocks.filter((block) => {
      const data = dataOf(block);
      if (!data || lost.has(block.id)) return false;
      return !['error', 'chart', 'no-data'].includes(problemOf(block, data)?.kind ?? '');
    });
    const now = autoTexts(
      definition,
      shown,
      results,
      about ?? { versions: new Map(), subjects: [] },
      room,
      lost,
    );
    const laidOut = await layOutWith(now.texts);
    const { page, layout } = laidOut;
    // A text has no word on a block that finds no room, and is written again without it. One that its own frame
    // would cut is written shorter: each turn takes something away.
    const more = layout.unplaced.filter((id) => !lost.has(id));
    const less = lessRoom(page.blocks, layout.overflowing, room);
    if (more.length === 0 && !less) return { ...laidOut, now, isWaiting };
    room = less ?? room;
    for (const id of more) lost.add(id);
  }
}
