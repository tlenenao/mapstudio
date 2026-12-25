import {
  type AppSettings,
  type Block,
  type Definition,
  type Fact,
  type FactInput,
  factsOf,
  formatRange,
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
import type { VersionState } from '../data/useBlockData.ts';
import { texts } from '../texts.ts';
import type { BlockProblem, ComposeInput, Composition } from './compose.ts';

/** What the texts need beside the data. */
export type About = {
  // By reference, the indicators of the blocks.
  versions: ReadonlyMap<string, VersionState>;
  subjects: AppSettings['subjects'];
};
export type AutoTexts = {
  // By identifier of block. None for a block without anything to say.
  texts: ReadonlyMap<string, Written>;
  facts: readonly Fact[];
  // By identifier of chart: the sentence of its own best fact.
  said: ReadonlyMap<string, string>;
};

/** How much the frames have room for: a fact in the title or not, and how many takeaways. */
type Room = { title: boolean; takeaways: number };
const ROOM: Room = { title: true, takeaways: 3 };
/** Less of it for the texts that their frames would cut. Null: nothing to take away. */
function lessRoom(blocks: readonly Block[], overflowing: readonly string[], room = ROOM): Room | null {
  const isCut = (...roles: string[]) =>
    blocks.some(
      (block) => block.type === 'text' && roles.includes(block.role) && overflowing.includes(block.id),
    );
  // The title and the subtitle share the banner.
  if (room.title && isCut('title', 'subtitle')) return { ...room, title: false };
  if (room.takeaways > 1 && isCut('takeaways')) return { ...room, takeaways: room.takeaways - 1 };
  return null;
}
type Range = NonNullable<Loaded['result']['period']>;
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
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
  // Their groups are not drawn as such, and a rate has the name of its count.
  if (splitBy || spread || normaliseBy || (block.type === 'chart' && block.kind === 'locator-map'))
    return null;
  const version = versions.get(request.indicator);
  const indicator = version?.status === 'ready' ? version.indicator : null;
  const isPeers = entity === null && indicator !== null && isAmongPeers(request, indicator, page);
  // The sentences name neither the entity nor the period, but for a curve, which names its own.
  if (!isPeers && (entity?.level !== page?.level || entity?.code !== page?.code)) return null;
  const isCurve = result.grouping.kind === 'time';
  const isOwn = !!result.period && !isSame(result.period, range);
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

// ponytail: always here, never in a Worker. A chart has 50 groups at most; a map of 2,000 zones takes 5 to 7 ms.
// Move it if a page holds many such maps.
/** `shown`: the blocks of data that are drawn, in the order of the page. Without a request of its own. */
export function autoTexts(
  definition: Definition,
  shown: readonly DataBlock[],
  results: ReadonlyMap<string, BlockData>,
  about: About,
  room = ROOM,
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
    input: inputFrom(one.block, one.loaded, definition, about, range),
  }));
  const has = ({ loaded: { result } }: (typeof all)[number]) =>
    result.total !== null || result.points.some(({ value }) => value !== null);
  const written = new Map<string, Written>();
  if (!all.some(has)) return { texts: written, facts: [], said: new Map() };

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

  const blocks = pageOf(definition).blocks.flatMap((block) =>
    block.type === 'text' && block.mode === 'auto' ? [block] : [],
  );
  const isThere = (role: string) => blocks.some((block) => block.role === role);
  const names = new Set(all.map(({ loaded: { result } }) => result.name));
  const subject =
    about.subjects.find(({ id }) => id === parameters.subject)?.name ??
    new Intl.ListFormat('fr').format(names);
  const period = range ? formatRange(range) : '';
  // ponytail: the name of the entity is only known when a block shows it. Another one would need a request.
  const entity =
    all
      .filter(({ input }) => input?.self)
      .flatMap(({ loaded }) => loaded.result.points)
      .find(({ key, masked }) => key === parameters.entity?.code && !masked)?.label ?? null;
  const provisional = all.some(({ loaded: { result } }) => result.provisional);

  // Once on the page: a fact alone is for the takeaways, and the title says what the page is about.
  const title = titleFrom(
    room.title && isThere('title') && !(isThere('takeaways') && facts.length < 2) ? facts : [],
    {
      ...{ subject, entity, period: subject && isThere('subtitle') ? '' : period },
    },
  );
  const next = takeaways(
    facts.filter(({ id }) => !title.facts.includes(id)),
    room.takeaways,
  );
  const heading = texts.blocks.takeaways;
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
  // While data load, the last texts stay, pale as the charts are.
  const isWaiting = blocks.some((block) => {
    const data = dataOf(block);
    if (block.data.from !== 'catalogue') return false;
    // The figures of the indicator of before, until the next ones are asked for.
    const isOlder = shownIn(data)?.result.indicator !== block.data.request.indicator;
    return data?.status === 'loading' || (data?.status === 'ready' && isOlder);
  });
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
    const now = autoTexts(definition, shown, results, about ?? { versions: new Map(), subjects: [] }, room);
    const laidOut = await layOutWith(now.texts);
    const { page, layout } = laidOut;
    // A text has no word on a block that finds no room, and is written again without it. One that its own frame
    // would cut is written shorter: each turn takes something away.
    const more = blocks.filter(({ id }) => layout.unplaced.includes(id) && !lost.has(id));
    const less = lessRoom(page.blocks, layout.overflowing, room);
    if (more.length === 0 && !less) return { ...laidOut, now, isWaiting };
    room = less ?? room;
    for (const { id } of more) lost.add(id);
  }
}
