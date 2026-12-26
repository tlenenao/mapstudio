import {
  type AppSettings,
  type Block,
  type BlockOf,
  blocksOfSlot,
  bodyOf,
  type ChartInput,
  type ComputedBlock,
  type ComputedDocument,
  chartRefusal,
  type DataResult,
  type Definition,
  type DrawContext,
  FORMATS,
  type FontFamily,
  type FrozenParagraph,
  figureProblem,
  type Grid,
  hiddenAnnotations,
  layoutPage,
  MIN_BODY,
  missingGlyphs,
  type Page,
  type PageLayout,
  type PageTheme,
  type Paragraph,
  pageOf,
  prepareBlocks,
  type Rect,
  type RichText,
  readableText,
  roleOf,
  type SlotId,
  type SvgNode,
  slotIdSchema,
  slotOrderOf,
  type Template,
  type TextRole,
  tableProblem,
  templateIn,
  withinPage,
} from '@mapstudio/core';
import { isAutoSources, isAutoText } from '../blocks/data-blocks.ts';
import { sourcesText } from '../blocks/sources.ts';
import { inputIn, isData, markOf, shownIn } from '../data/bindings.ts';
import { heightOf, type Measurer } from '../text/freeze.ts';
import { texts } from '../texts.ts';
import type { About, AutoTexts } from './auto-text.ts';
import { altOf, type BlockData, contentOf, needOf, paler, spaceOf, titleTop } from './content.ts';
import { layersOf } from './layers.ts';

export type { BlockData } from './content.ts';
export type ComposeInput = {
  definition: Definition;
  theme: PageTheme;
  // By identifier of block.
  results: ReadonlyMap<string, BlockData>;
  // The rest of it comes from the data.
  metadata: Omit<ComputedDocument['metadata'], 'sources' | 'dataDate'>;
  // Configured, never that of the browser: for the dates of the sources.
  timeZone: string;
  // For the texts that the page writes by itself.
  about?: About & Pick<AppSettings, 'licences' | 'defaultLicence'>;
  // From `composePages`, what a page takes from the others: its list of them and the notes, by role, and the data
  // that its sources cite too.
  others?: { texts: Partial<Record<TextRole, RichText>>; cited: readonly DataResult[] };
};
export type BlockProblem = {
  block: string;
  // The number of its page, from 1. Absent when there is only one.
  page?: number;
  kind:
    | 'too-long'
    | 'unplaced'
    | 'missing-glyph'
    | 'no-data'
    | 'chart'
    // The chart is there, without some of its annotations. `detail` says which ones, and what to do.
    | 'annotation'
    | 'loading'
    | 'error'
    // Shown without its reference, or without another of its indicators.
    | 'partial'
    | 'missing-alt'
    | 'missing-source'
    // A map placed without its file: open it, and wait until it is drawn.
    | 'missing-map'
    // Over a map and under a later one: no layer can show it. Move it, or change the order.
    | 'map-overlap'
    // A type that MapStudio cannot draw yet: remove the block.
    | 'not-drawn'
    // Only for the PDF for a printer, from `preflight`: it touches the edge of the page and cannot go on in the bleed.
    | 'no-bleed'
    // Only for the accessible PDF, from `preflight`. The first two are of the page: their block is ''.
    | 'nothing-to-read'
    | 'no-title'
    | 'empty-drawing'
    | 'off-sheet'
    | 'heavy-map'
    | 'remote-picture'
    | 'title-order'
    | 'blank-title';
  // The missing characters, the message of the error or of what is missing, the problem of the chart, the name of the source, or `text` for
  // words that are off the sheet.
  detail: string;
  // Of `error` and `partial`: another try would fail the same way.
  isLasting?: true;
};
export type Composition = {
  // What was composed: the one of the editor may already be newer.
  definition: Definition;
  document: ComputedDocument;
  // Of each page.
  layouts: readonly PageLayout[];
  // Of the first one, which the editor shows.
  layout: PageLayout;
  problems: readonly BlockProblem[];
  // What the page has to say, the best first. None without an automatic text.
  facts: AutoTexts['facts'];
  // The last text of each automatic block: the definition does not hold it.
  written: AutoTexts['texts'];
  // They are those of before, until the next data are there.
  isWaiting: boolean;
};

// Of the slots, whatever the template and the format: the colours and the sources do not depend on them.
export const slotAfterSlot = (page: Page): Block[] => inOrder(page, slotIdSchema.options);
/** For whoever reads the page or goes through it: as the blocks are on it, then the free ones from the lowest to the highest. */
export const readingOrder = (definition: Definition): Block[] => {
  const page = pageOf(definition);
  return inOrder(page, slotOrderOf(page, templateIn(definition), definition.parameters.format));
};
function inOrder(page: Page, slots: readonly SlotId[]): Block[] {
  const z = ({ placement }: Block) => (placement.mode === 'free' ? placement.z : -1);
  return [
    ...slots.flatMap((slot) => blocksOfSlot(page, slot)),
    ...page.blocks.filter(({ placement }) => placement.mode === 'free').toSorted((a, b) => z(a) - z(b)),
  ];
}

// `layoutPage` is synchronous, the texts are not. It runs until every height it asks for is known: once more
// per density tried, and the texts of a density that is not tried are never measured.
async function layOut(
  page: Page,
  template: Template,
  { definition, theme, results }: ComposeInput,
  measurer: Measurer,
): Promise<PageLayout> {
  const heights = new Map<string, number>();
  // Placed in a larger format, a free block could be out of this one: it is shown at the edge.
  const { format, density } = { ...definition.parameters, ...definition.template };
  const inside = {
    ...page,
    blocks: page.blocks.map((block): Block => {
      const { placement } = block;
      if (placement.mode !== 'free') return block;
      return { ...block, placement: { ...placement, rect: withinPage(format, placement.rect) } };
    }),
  };
  const { even } = template;
  type Asked = { text: RichText; role: TextRole; width: number; body: number; more: number };
  const askedBy = (block: Block, width: number, grid: Grid): Asked | null => {
    if (block.type === 'text') {
      const { text, role } = block;
      const more = even && role === 'takeaways' ? titleTop(theme, grid) : 0;
      return { text, role: roleOf(definition, role), width, body: bodyOf(definition, block.id, grid), more };
    }
    if (!even || !isData(block)) return null;
    return { ...needOf(block, results.get(block.id) ?? null, grid, width, theme), role: 'body' };
  };
  for (;;) {
    const unknown: { key: string; asked: Asked }[] = [];
    const layout = layoutPage(inside, template, format, density, (block, width, grid) => {
      const key = `${block.id} ${width} ${grid.body}`;
      const height = heights.get(key);
      if (height !== undefined) return height;
      const asked = askedBy(block, width, grid);
      if (asked) unknown.push({ key, asked });
      return 0;
    });
    if (unknown.length === 0) {
      const texts = page.blocks.filter(({ type }) => type === 'text');
      const rects = { ...layout.rects };
      if (even)
        for (const block of texts) {
          const rect = rects[block.id];
          if (!rect || block.type !== 'text' || block.role !== 'takeaways') continue;
          const down = Math.min(titleTop(theme, layout.grid), rect.height / 2);
          rects[block.id] = { ...rect, y: rect.y + down, height: rect.height - down };
        }
      // A drawing says by itself that it has no room.
      const overflowing = layout.overflowing.filter((id) => texts.some((block) => block.id === id));
      return { ...layout, rects, overflowing };
    }
    for (const { key, asked } of unknown) {
      const { more, ...text } = asked;
      heights.set(key, heightOf(await measurer.freeze({ ...text, theme })) + more);
    }
  }
}

// By value: neither the identity of a block of the definition nor that of a new drawing says that it changed.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Map && b instanceof Map)
    return a.size === b.size && [...a].every(([key, value]) => b.has(key) && same(value, b.get(key)));
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const [from, to] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(from);
  return (
    keys.length === Object.keys(to).length &&
    keys.every((key) => Object.hasOwn(to, key) && same(from[key], to[key]))
  );
}

const textOf = (paragraphs: readonly FrozenParagraph[]) =>
  paragraphs.flatMap(({ lines }) => lines.flatMap(({ runs }) => runs.map(({ text }) => text))).join('');
// Spaces, hyphens and apostrophes differ between a label and its frozen lines, and an accent may be a character of
// its own.
const letters = (text: string) => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');

export function missingIn(content: ComputedBlock['content'], theme: PageTheme): string {
  const missing = new Set<string>();
  const look = (text: string, family: FontFamily) => {
    const paragraph: Paragraph = { kind: 'body', align: 'left', runs: [{ text }] };
    for (const glyph of missingGlyphs([paragraph], family)) missing.add(glyph);
  };
  const walk = ({ attributes, children }: SvgNode, inherited: FontFamily) => {
    // Written between apostrophes.
    const family = (attributes['font-family']?.slice(1, -1) as FontFamily | undefined) ?? inherited;
    for (const child of children) {
      if (typeof child === 'string') look(child, family);
      else walk(child, family);
    }
  };
  const paragraphs =
    content.kind === 'text' ? content.paragraphs : content.kind === 'drawing' ? content.caption : [];
  for (const paragraph of paragraphs) look(textOf([paragraph]), paragraph.style.family);
  if (content.kind === 'drawing') walk(content.drawing, theme.fonts.body);
  return [...missing].join('');
}

// Not a name that ends so by itself: it is there as a whole.
function isCut(content: ComputedBlock['content'], name: string): boolean {
  const textsIn = ({ children }: SvgNode): string[] =>
    children.flatMap((child) => (typeof child === 'string' ? [child] : textsIn(child)));
  const all = content.kind === 'drawing' ? textsIn(content.drawing) : [];
  return all.some((text) => text.endsWith('…')) && !letters(all.join('')).includes(letters(name));
}

/** Of all that a block shows: its other indicators and its reference may come from elsewhere. */
export function resultsOf(data: BlockData | null | undefined): DataResult[] {
  const { result, others = [], reference } = shownIn(data) ?? {};
  return [result, ...others, reference].flatMap((one) => one ?? []);
}

// The names of the annotations that are not drawn. A larger frame would only show some of them.
function annotationProblem(
  { kind, options }: BlockOf<'chart'>,
  input: ChartInput,
  context: DrawContext | undefined,
): Omit<BlockProblem, 'block'> | null {
  // The usual case: nothing to draw again.
  if (options.annotations.length === 0) return null;
  const never = hiddenAnnotations(kind, input);
  const hidden = never.length > 0 ? never : hiddenAnnotations(kind, input, context);
  if (hidden.length === 0) return null;
  const names = hidden.map((one) => one.label.trim() || texts.blocks.marks[markOf(one)]);
  // Small charts have no room for any.
  const inOne = { ...input, options: { ...options, multiples: false } };
  const fix =
    never.length === 0
      ? 'room'
      : options.multiples && hiddenAnnotations(kind, inOne).length < never.length
        ? 'panels'
        : 'form';
  return { kind: 'annotation', detail: texts.blocks.hiddenMarks(names, fix) };
}

function dataProblem(
  block: Block,
  data: BlockData,
  // Of the drawing: an annotation may find no room in it.
  context?: DrawContext,
): Omit<BlockProblem, 'block'> | null {
  if (data.status === 'loading') return { kind: 'loading', detail: '' };
  const lasting = data.isLasting && { isLasting: data.isLasting };
  if (data.status === 'error') return { kind: 'error', detail: data.message, ...lasting };
  const { loaded, failed } = data;
  const { result } = loaded;
  // Before the form of a chart, which would only say that it lacks what failed.
  if (failed) return { kind: 'partial', detail: failed.join(' '), ...lasting };
  if (block.type === 'chart') {
    const input = inputIn(block, loaded);
    const problem = chartRefusal(block.kind, input);
    if (!problem) return annotationProblem(block, input, context);
    return problem === 'no-data' ? { kind: 'no-data', detail: '' } : { kind: 'chart', detail: problem };
  }
  if (block.type === 'kpi') {
    const problem = figureProblem(block.kind, inputIn(block, loaded));
    if (problem) return { kind: 'chart', detail: problem };
  }
  if (block.type === 'table') {
    const problem = tableProblem();
    if (problem) return { kind: 'chart', detail: problem };
    // Its rows are there, even without a total.
    if (result.points.length > 0) return null;
  }
  return result.total === null && !result.totalMasked ? { kind: 'no-data', detail: '' } : null;
}

// As long as the schema allows, without half a character.
export const cutTo = (text: string, length: number) =>
  text
    .slice(0, length)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trim();

/** For the archive: the page is no fresher than its oldest source. */
function originOf(
  results: readonly DataResult[],
): Pick<ComputedDocument['metadata'], 'sources' | 'dataDate'> {
  const names = results.map(({ source }) => cutTo(source.label, 300)).filter(Boolean);
  const dates = results.flatMap(({ source }) => (source.updatedAt ? [Date.parse(source.updatedAt)] : []));
  return {
    sources: [...new Set(names)].slice(0, 50),
    dataDate: dates.length > 0 ? new Date(Math.min(...dates)).toISOString() : null,
  };
}

// Of the file. Automatic, that of the page: its first main title.
export function titleOf({ title }: Definition, blocks: readonly ComputedBlock[]): string {
  if (title.mode !== 'auto') return title.text;
  const main = blocks
    .flatMap(({ content }) => (content.kind === 'text' ? content.paragraphs : []))
    .filter(({ tag }) => tag === 'h1')
    .map((paragraph) => readableText(paragraph).replace(/\s+/g, ' ').trim())
    .find(Boolean);
  return main ? cutTo(main, 200) : title.text;
}

/** What the blocks of sources of a page say. */
export const citedIn = (page: Page, blocks: readonly ComputedBlock[]): string[] => {
  const ids = page.blocks.flatMap((block) =>
    block.type === 'text' && block.role === 'sources' ? [block.id] : [],
  );
  return blocks.flatMap(({ id, content }) =>
    ids.includes(id) && content.kind === 'text' ? [letters(textOf(content.paragraphs))] : [],
  );
};
// ponytail: a label found inside a longer one counts as cited. Compare whole entries if that hides a source.
export const isCited = (label: string, cited: readonly string[]): boolean =>
  cited.some((text) => text.includes(letters(label)));

export async function compose(
  input: ComposeInput,
  measurer: Measurer,
  previous: Composition | null,
): Promise<Composition> {
  const { pages } = input.definition;
  const isAlone =
    pages.length === 1 &&
    !pageOf(input.definition).blocks.some(
      (block) => block.type === 'text' && (block.role === 'summary' || block.role === 'method'),
    );
  if (isAlone) return composePage(input, measurer, previous);
  // On demand: most documents have one page.
  return (await import('./pages.ts')).composePages(input, measurer, previous);
}

/** The first page, as if it was the only one. */
export async function composePage(
  input: ComposeInput,
  measurer: Measurer,
  previous: Composition | null,
): Promise<Composition> {
  const { definition, theme, results, metadata, timeZone, about, others } = input;
  // A block of data without an entry has not been asked for yet.
  const dataOf = (block: Block): BlockData | null =>
    isData(block) ? (results.get(block.id) ?? { status: 'loading' }) : null;
  const written = pageOf(definition);
  // Without its file, a form says that it is not loaded: the rest of the page is still there.
  await prepareBlocks(written.blocks).catch(() => {});
  const { licence, note } = definition.mentions;
  const licenceId = licence === 'default' ? about?.defaultLicence : licence;
  const inTurn = slotAfterSlot(written);
  const shownData = inTurn.flatMap((block) => resultsOf(dataOf(block)));
  const sources = sourcesText(
    others ? [...shownData, ...others.cited] : shownData,
    timeZone,
    [about?.licences.find(({ id }) => id === licenceId)?.name, note].flatMap((one) => one || []),
  );
  const template = templateIn(definition);
  // Without its file, the page is there without these texts.
  const auto = written.blocks.some(isAutoText) ? await import('./auto-text.ts').catch(() => null) : null;
  const layOutWith = async (texts: AutoTexts['texts']) => {
    // The definition does not hold these texts: they come with the data.
    const textOf = (block: BlockOf<'text'>) =>
      isAutoSources(block)
        ? sources
        : isAutoText(block)
          ? (texts.get(block.id)?.text ?? [])
          : (others?.texts[block.role] ?? block.text);
    const page: Page = {
      ...written,
      blocks: written.blocks.map((block) =>
        block.type === 'text' ? { ...block, text: textOf(block) } : block,
      ),
    };
    return { page, layout: await layOut(page, template, input, measurer) };
  };
  const last = previous?.written ?? new Map();
  const { now, isWaiting, page, layout } = auto
    ? await auto.fitted(input, previous, inTurn.filter(isData), dataOf, dataProblem, layOutWith)
    : { now: { texts: last, facts: [], said: new Map() }, isWaiting: false, ...(await layOutWith(last)) };
  const texted = new Map(page.blocks.map((block) => [block.id, block]));
  const placed = readingOrder(definition).flatMap(({ id }) =>
    Object.hasOwn(layout.rects, id) ? (texted.get(id) ?? []) : [],
  );

  const before = new Map(previous?.document.pages[0]?.blocks.map((block) => [block.id, block]));
  const contextOf = (content: ComputedBlock['content']) =>
    content.kind === 'drawing' ? spaceOf(content.drawing)?.context : undefined;
  const computed: { block: Block; shown: ComputedBlock }[] = [];
  for (const block of placed) {
    const old = before.get(block.id);
    const rect = layout.rects[block.id] as Rect;
    const data = dataOf(block);
    const { placement } = block;
    const content = await contentOf(block, {
      ...{ rect, data, measurer },
      theme: isWaiting && isAutoText(block) ? paler(theme) : theme,
      grid: { ...layout.grid, body: bodyOf(definition, block.id, layout.grid) },
      // In the grid of the first pages, a figure keeps the size it had.
      ...(template.even && {
        isHero: placement.mode === 'grid' && placement.slot === 'hero',
        isPoster: template.angle === 'figure',
        least: MIN_BODY[FORMATS[definition.parameters.format].medium],
      }),
      ...(block.type === 'text' && { role: roleOf(definition, block.role) }),
    });
    const alt = altOf(block, data, contextOf(content));
    const more = now.said.get(block.id);
    const next: ComputedBlock = {
      id: block.id,
      rect: { ...rect },
      rotation: block.placement.mode === 'free' ? block.placement.rotation : 0,
      // One written by the author says all there is to say.
      alt: alt && more && !block.alt ? `${alt} ${more}` : alt,
      content,
    };
    computed.push({ block, shown: old && same(old, next) ? old : next });
  }

  const blocks = computed.map(({ shown }) => shown);
  const cited = citedIn(written, blocks);
  const problems: BlockProblem[] = [
    ...layout.unplaced.map((block) => ({ block, kind: 'unplaced' as const, detail: '' })),
    ...layout.overflowing.map((block) => ({ block, kind: 'too-long' as const, detail: '' })),
  ];
  for (const { block, shown } of computed) {
    const add = (kind: BlockProblem['kind'], detail = '') => problems.push({ block: block.id, kind, detail });
    // Neither saved nor exported so.
    if (isWaiting && isAutoText(block)) add('loading');
    const data = dataOf(block);
    const problem = data && dataProblem(block, data, contextOf(shown.content));
    if (problem) problems.push({ block: block.id, ...problem });
    // Told as the marks that find no room.
    else if (block.type === 'kpi' && isCut(shown.content, block.label || (shownIn(data)?.result.name ?? '')))
      add('annotation', texts.blocks.cutName);
    const missing = missingIn(shown.content, theme);
    if (missing) add('missing-glyph', missing);
    const pictured = shown.content.kind === 'drawing' || shown.content.kind === 'map';
    // A block of data describes itself, once they are there.
    if (pictured && shown.alt === null && !data) add('missing-alt');
    if (!data) continue;
    // Without data yet: a source that nobody can name.
    const labels = new Set(resultsOf(data).map(({ source }) => source.label));
    for (const label of labels.size > 0 ? labels : [''])
      if (!isCited(label, cited)) add('missing-source', label);
  }
  // Not in the definition either: for who opens one of them to write it.
  const listed = written.blocks.flatMap((block) => {
    const text = block.type === 'text' ? others?.texts[block.role] : undefined;
    return text ? [[block.id, { text }] as const] : [];
  });
  const title = titleOf(definition, blocks);
  const drawn = { title, format: definition.parameters.format, blocks };
  for (const block of layersOf(drawn).conflicts) problems.push({ block, kind: 'map-overlap', detail: '' });

  return {
    definition,
    document: {
      version: 2,
      title,
      language: 'fr',
      bleed: definition.export.bleed,
      theme,
      pages: [drawn],
      files: [],
      metadata: { ...metadata, ...originOf(shownData) },
    },
    layouts: [layout],
    layout,
    problems,
    facts: now.facts,
    written: others ? new Map([...now.texts, ...listed]) : now.texts,
    isWaiting,
  };
}

// One composition at a time. Of the requests that wait, only the newest is composed.
export type Composer = {
  request(input: ComposeInput): void;
  // The newest one, once nothing waits any more: for the export.
  settled(): Promise<Composition>;
};
export function createComposer(measurer: Measurer, publish: (composition: Composition) => void): Composer {
  let waiting: ComposeInput | null = null;
  let running = false;
  let last: Composition | null = null;
  let idle = Promise.withResolvers<Composition>();
  let answered = false;
  const run = async () => {
    running = true;
    let failure: { error: unknown } | null = null;
    while (waiting) {
      const input = waiting;
      waiting = null;
      try {
        last = await compose(input, measurer, last);
        failure = null;
        publish(last);
      } catch (error) {
        failure = { error };
      }
    }
    running = false;
    answered = true;
    if (failure) idle.reject(failure.error);
    else idle.resolve(last as unknown as Composition);
  };
  return {
    request(input) {
      waiting = input;
      if (running) return;
      if (answered) idle = Promise.withResolvers();
      answered = false;
      // Whoever waits is told. Nobody has to wait.
      idle.promise.catch(() => {});
      void run();
    },
    settled: () => idle.promise,
  };
}
