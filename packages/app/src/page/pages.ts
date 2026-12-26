import {
  type ComputedBlock,
  type ComputedPage,
  type Definition,
  type Density,
  densitySchema,
  EVEN_GRID,
  FORMATS,
  folioBlock,
  methodText,
  type Page,
  pageOf,
  plainText,
  type RichText,
  summaryText,
  type TextRole,
  templateIn,
} from '@mapstudio/core';
import { isAutoSources, isAutoText } from '../blocks/automatic.ts';
import { dataBlocksOf } from '../data/bindings.ts';
import { blockOf } from '../editor/announce.ts';
import { heightOf, type Measurer } from '../text/freeze.ts';
import { texts } from '../texts.ts';
import {
  type ComposeInput,
  type Composition,
  citedIn,
  composePage,
  cutTo,
  isCited,
  readingOrder,
  resultsOf,
  same,
  titleOf,
} from './compose.ts';

type Part = { input: ComposeInput; composition: Composition };
// By identifier of page and density, what the pages of a composition were made of.
const partsOf = new WeakMap<Composition, ReadonlyMap<string, Part>>();

const keyOf = ({ id }: Page, density: Density | null) => `${id} ${density}`;
const holds = (page: Page, role: TextRole) =>
  page.blocks.some((block) => block.type === 'text' && block.role === role);

const pageIn = ({ document }: Composition) => document.pages[0] as ComputedPage;

/** Its first title, or its first subtitle, whoever wrote it. */
function titleIn({ definition, written }: Composition, number: number): string {
  const inTurn = readingOrder(definition);
  for (const role of ['title', 'subtitle'])
    for (const block of inTurn) {
      if (block.type !== 'text' || block.role !== role) continue;
      const text = isAutoText(block) ? (written.get(block.id)?.text ?? []) : block.text;
      const words = cutTo(plainText(text).replace(/\s+/g, ' ').trim(), 200);
      if (words) return words;
    }
  return texts.page.numbered(number);
}

/** The indicators of all the pages, in their order, as the catalogue defines them. */
function notesOf(definition: Definition, about: ComposeInput['about']) {
  const refs = dataBlocksOf(definition).flatMap(({ data }) =>
    data.from === 'catalogue' ? [data.request.indicator, ...data.request.with] : [],
  );
  return methodText(
    refs.flatMap((ref) => {
      const version = about?.versions.get(ref);
      return version?.status === 'ready' ? [version.indicator] : [];
    }),
  );
}

/** A form, an image or the sentences are not there: another try may bring them. */
const isToRetry = ({ definition, problems, written }: Composition) =>
  problems.some(({ block: id, kind, detail, isLasting }) => {
    if (kind === 'chart') return detail === 'not-loaded';
    // An image that has come since, or a file that did not: neither is told by what the page is made of.
    const type = blockOf(definition, id)?.type;
    return (
      ['loading', 'error'].includes(kind) &&
      !isLasting &&
      ['pictogram', 'image', 'shape', 'qr', 'map'].includes(type ?? '')
    );
  }) ||
  definition.pages.some(({ blocks }) => blocks.some((block) => isAutoText(block) && !written.has(block.id)));

/** Made for several pages, or on the grid of the new ones: nothing moves on the others, which are older. */
const isNew = (definition: Definition) => {
  const { pages, ref } = templateIn(definition);
  return !!pages || ref === EVEN_GRID.ref;
};
// Millimetres at the edge of a sheet, that a printer may cut.
const EDGE = 5;
/** In the middle of the margin, under the grid, or a little higher on a new page. */
async function folioOn(
  { layout: { grid } }: Composition,
  // Whole: no block of any page has the name of this one.
  definition: Definition,
  number: number,
  total: number,
  theme: ComposeInput['theme'],
  measurer: Measurer,
): Promise<ComputedBlock> {
  const { id, role, text } = folioBlock(definition, number, total);
  const { width: sheet, height: bottom } = FORMATS[definition.parameters.format];
  const width = sheet - 2 * grid.margin;
  const paragraphs = await measurer.freeze({ text, role, width, theme, body: grid.body });
  const height = Math.min(heightOf(paragraphs), grid.margin);
  const fromEdge = isNew(definition) ? Math.min(EDGE + height, grid.margin) : 0;
  return {
    ...{ id, rotation: 0, alt: null },
    rect: { x: grid.margin, y: bottom - Math.max((grid.margin + height) / 2, fromEdge), width, height },
    content: { kind: 'text', paragraphs: [...paragraphs] },
  };
}

/** Several pages, or one that lists the pages or the indicators. A page that did not change is not composed again. */
export async function composePages(
  input: ComposeInput,
  measurer: Measurer,
  previous: Composition | null,
): Promise<Composition> {
  const { definition, results, metadata, theme } = input;
  const { pages } = definition;
  const total = pages.length;
  const before = previous && partsOf.get(previous);
  const parts = new Map<string, Part>();
  const notes = notesOf(definition, input.about);
  const blocksOf = (page: Page) => dataBlocksOf({ ...definition, pages: [page] });
  // The last page that writes its sources also cites those of the pages that have no such text.
  const citing = pages.findLast(({ blocks }) => blocks.some(isAutoSources));
  const uncited = pages
    .filter((page) => !holds(page, 'sources'))
    .flatMap(blocksOf)
    .flatMap(({ id }) => resultsOf(results.get(id)));

  // `density`: that of the whole document, once the pages have not chosen the same.
  const composed = async (page: Page, density: Density | null, summary?: RichText): Promise<Composition> => {
    const template = density ? { ...definition.template, density } : definition.template;
    const own: ComposeInput = {
      ...input,
      definition: { ...definition, template, pages: [page] },
      results: new Map(
        blocksOf(page).flatMap(({ id }) => {
          const data = results.get(id);
          return data ? [[id, data] as const] : [];
        }),
      ),
      // Those of the other pages change nothing here.
      maps: input.maps && new Map([...input.maps].filter(([id]) => page.blocks.some((one) => one.id === id))),
      others: {
        texts: { ...(holds(page, 'method') && { method: notes }), ...(summary && { summary }) },
        cited: page === citing ? uncited : [],
      },
    };
    const key = keyOf(page, density);
    const old = parts.get(key) ?? before?.get(key);
    // The page alone of before is the first one of now, or another.
    const last =
      old?.composition ?? (previous && pageOf(previous.definition, 0).id === page.id ? previous : null);
    const composition =
      old && same(old.input, own) && !isToRetry(old.composition)
        ? old.composition
        : await composePage(own, measurer, last);
    parts.set(key, { input: own, composition });
    return composition;
  };

  const composeAll = async (density: Density | null) => {
    const titles = pages.map((_, i) => texts.page.numbered(i + 1));
    const all: Composition[] = [];
    // The one that lists the others needs their titles.
    const last = pages.findIndex((page) => holds(page, 'summary'));
    const order = [...pages.keys()].sort((a, b) => Number(a === last) - Number(b === last));
    for (const i of order) {
      const page = pages[i] as Page;
      const compose = async (summary?: RichText) => {
        const one = await composed(page, density, summary);
        all[i] = one;
        return titleIn(one, i + 1);
      };
      const list = page.blocks.find((block) => block.type === 'text' && block.role === 'summary');
      if (i !== last || list?.type !== 'text') {
        titles[i] = await compose();
        continue;
      }
      // Under a heading, the other pages. A list made before has none, and its own page too: its title is known once
      // it is composed.
      const heading = list.text.filter(({ kind }) => kind === 'heading');
      const old = before?.get(keyOf(page, density));
      if (old) titles[i] = titleIn(old.composition, i + 1);
      for (let turn = 0; turn < 3; turn++) {
        const listed = titles.flatMap((title, at) =>
          heading.length > 0 && at === i ? [] : [{ title, page: at + 1 }],
        );
        const title = await compose([...(listed.length > 0 ? heading : []), ...summaryText(listed)]);
        if (title === titles[i]) break;
        titles[i] = title;
      }
    }
    return { titles, all };
  };
  let made = await composeAll(null);
  // On a new page, one scale for the texts and one margin, whatever each page holds: those of the fullest one.
  const chosen = made.all.map(({ layout }) => layout.density);
  if (isNew(definition) && new Set(chosen).size > 1)
    made = await composeAll(densitySchema.options.findLast((one) => chosen.includes(one)) as Density);
  const { titles, all } = made;
  const [first] = all as [Composition];
  const drawn = await Promise.all(
    all.map(async (one, i): Promise<ComputedPage> => {
      const { format, blocks } = pageIn(one);
      const folio = total > 1 ? [await folioOn(one, definition, i + 1, total, theme, measurer)] : [];
      const next = { title: titles[i] as string, format, blocks: [...blocks, ...folio] };
      const old = previous?.document.pages.find((page) => same(page, next));
      return old ?? next;
    }),
  );
  const cited = pages.flatMap((page, i) => citedIn(page, pageIn(all[i] as Composition).blocks));
  const dates = all.flatMap(({ document }) => document.metadata.dataDate ?? []);
  const composition: Composition = {
    definition,
    document: {
      ...first.document,
      title: titleOf(
        definition,
        drawn.flatMap(({ blocks }) => blocks),
      ),
      pages: drawn,
      files: [
        ...new Map(all.flatMap(({ document }) => document.files.map((file) => [file.id, file]))).values(),
      ],
      metadata: {
        ...metadata,
        sources: [...new Set(all.flatMap(({ document }) => document.metadata.sources))].slice(0, 50),
        // All written the same way: the first one in the alphabet is the oldest.
        dataDate: dates.toSorted()[0] ?? null,
      },
    },
    pages: all.flatMap(({ pages }) => pages),
    layouts: all.map(({ layout }) => layout),
    layout: first.layout,
    problems: all.flatMap(({ problems }, i) => {
      const isElsewhere = !holds(pages[i] as Page, 'sources');
      return problems
        .filter(({ kind, detail }) => !(isElsewhere && kind === 'missing-source' && isCited(detail, cited)))
        .map((problem) => (total > 1 ? { ...problem, page: i + 1 } : problem));
    }),
    facts: all.flatMap(({ facts }) => facts),
    written: new Map(all.flatMap(({ written }) => [...written])),
    isWaiting: all.some(({ isWaiting }) => isWaiting),
    extents: new Map(all.flatMap(({ extents }) => [...extents])),
    wheres: new Map(all.flatMap(({ wheres }) => [...wheres])),
    decors: new Map(all.flatMap(({ decors }) => [...(decors ?? [])])),
    maps: input.maps,
    results: input.results,
  };
  partsOf.set(composition, parts);
  return composition;
}
