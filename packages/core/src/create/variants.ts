import type { ChartInput, Question } from '../charts/index.ts';
import { marksOf, valuesOf } from '../charts/points.ts';
import { adviseCharts, availableCharts, shapeOf } from '../charts/registry.ts';
import type { LayerThreshold } from '../disclosure/index.ts';
import { SUMMARY_HEADING } from '../document/summary.ts';
import type { Angle } from '../facts/index.ts';
import type { Template, Want } from '../layout/index.ts';
import {
  type Block,
  type ChartKind,
  type DataBinding,
  type DataRequest,
  type Definition,
  type Entity,
  type FormatId,
  type Indicator,
  layerId,
  neutralOptions,
  newDefinition,
  type Period,
  type RichText,
  type SlotId,
  type Subject,
  type TextRole,
  type Zoning,
} from '../schema/index.ts';
import { newMapBlock } from '../style/neutral.ts';
import { anglesOf } from './angles.ts';
import { askFor, type Frame, framed, isAmongPeers, unitOf, usableOf } from './requests.ts';

export type Choice = {
  subject: string;
  entity: Entity | null;
  period: Period;
  format: FormatId;
  /** That of the person, for the place of a map. Without one, a map is drawn from the contours of the zones. */
  webmap?: string | null;
};
export type Catalogue = {
  subjects: readonly Subject[];
  // Without the retired ones, as the settings give them.
  indicators: readonly Indicator[];
  zonings: readonly Zoning[];
  // Of every version, as the settings give them: the rule of a page depends on them.
  thresholds: readonly LayerThreshold[];
  templates: readonly Template[];
};
// What the template wants of a block of data.
type Role = { question: Question; optional: boolean };
export type Variant = {
  angle: Angle;
  template: string;
  definition: Definition;
  // By identifier of block, for `settle`.
  wants: Readonly<Record<string, Role>>;
};

const MAX_VARIANTS = 3;
const MAX_INDICATORS = 6;
const MAX_REQUESTS = 8;
// Of the second and the third variant, that the ones before do not ask for: 16 in all.
const MAX_MORE = 4;
const MAX_ALL = MAX_REQUESTS + 2 * MAX_MORE;

// Its identifier and its rank come last, once the blocks of the slot are known.
type Made = { slot: SlotId; block: Block; role: Role | null };
type Draft = {
  angle: Angle;
  template: Template;
  pages: Made[][];
  asked: ReadonlySet<string>;
};
const wantsOf = ({ pages, wants }: Template) => pages ?? [wants];
// Those of the pages after the first one, which says what the document is about.
const PAGE_TITLES = ['Le détail', 'Les valeurs et la méthode'];

const base = {
  id: '',
  mode: 'auto',
  alt: null,
  group: null,
  placement: { mode: 'grid', slot: 'main', order: 0, span: null },
} as const;
const textBlock = (role: TextRole, text: RichText = []): Block => ({ ...base, type: 'text', role, text });
const paragraph = (text: string): RichText => [{ kind: 'body', align: 'left', runs: [{ text }] }];
const figure = (data: DataBinding) =>
  ({ type: 'kpi', kind: 'figure', target: null, data, label: null }) as const;
/** Before the data are there. The forms that are not loaded are not offered; bars always are. */
const firstForm = (question: Question): ChartKind =>
  availableCharts().find((kind) => shapeOf(kind)?.question === question) ?? 'bar';

function dataBlock(
  type: 'figure' | 'chart' | 'table',
  question: Question,
  request: DataRequest,
  highlight: string | null,
): Block {
  const data = { from: 'catalogue', request } as const;
  if (type === 'figure') return { ...base, ...figure(data) };
  if (type === 'table') {
    const decor = { bars: true, arrows: false, heat: false, sparkline: false };
    return { ...base, type, title: null, data, decor };
  }
  const options = { ...neutralOptions(), highlight };
  return { ...base, type, kind: firstForm(question), data, options, title: null };
}

/** Without data. Null: there is nothing to show. */
function plainBlock({ block, optional }: Want, hero: Indicator, subject: Subject): Block | null {
  switch (block) {
    case 'title':
    case 'subtitle':
    case 'takeaways':
    case 'sources':
    case 'method':
      return textBlock(block);
    case 'summary':
      return textBlock(block, SUMMARY_HEADING);
    case 'standfirst':
      return subject.description.trim() ? textBlock(block, paragraph(subject.description)) : null;
    case 'note': {
      const text = `${hero.name}\u00a0: ${hero.definition}`;
      return textBlock(block, paragraph(text));
    }
    case 'pictogram': {
      const { icon, name } = hero.icon === null ? subject : hero;
      return icon === null ? null : { ...base, type: 'pictogram', icon, tint: 'primary', alt: name };
    }
    // Its author chooses it.
    case 'image': {
      const crop = { x: 0, y: 0, width: 1, height: 1 };
      return optional ? null : { ...base, type: 'image', asset: null, crop, tone: 'original' };
    }
    default:
      return null;
  }
}

/** Fills the wants of a template. `elsewhere`: what the variants before ask for. */
function fill(
  template: Template,
  indicators: readonly Indicator[],
  subject: Subject,
  choice: Omit<Choice, 'format'>,
  elsewhere: ReadonlySet<string>,
): { draft: Draft; complete: boolean } {
  const { entity } = choice;
  const asked = new Set<string>();
  const used = new Set<string>();
  const charted = new Set<string>();
  // By layer with a threshold.
  const frames = new Map<string, Frame>();
  let fresh = elsewhere.size === 0 ? MAX_REQUESTS : Math.min(MAX_MORE, MAX_ALL - elsewhere.size);
  const slots = wantsOf(template).flatMap((wants, page) =>
    wants.map((want) => ({ want, page, made: [] as Made[] })),
  );

  function takeData(
    type: 'figure' | 'chart' | 'table',
    question: Question,
    { slot }: Want,
    optional: boolean,
  ) {
    // One figure stands out, not two.
    const isHero = ({ made }: (typeof slots)[number]) =>
      made.some((one) => one.slot === 'hero' && one.block.type === 'kpi');
    if (type === 'figure' && slot === 'hero' && !template.pages && slots.some(isHero)) return null;
    for (const indicator of indicators) {
      const request = askFor(question, indicator, choice);
      if (!request) continue;
      const key = JSON.stringify(request);
      const isNew = !elsewhere.has(key);
      // The last page gives the values of the charts, and asks for nothing more if it can.
      const isAnnex = type === 'table' && !!template.pages && asked.has(key);
      if (template.pages && type === 'table' && optional && !isAnnex) continue;
      if (!isAnnex && (asked.has(key) || asked.size >= MAX_REQUESTS || (isNew && fresh === 0))) continue;
      // And no other one draws the same groups of the same indicator.
      const { groupBy } = request;
      const drawn = JSON.stringify([indicator.id, 'dimension' in groupBy ? groupBy.dimension : groupBy.kind]);
      if (template.pages && type === 'chart' && charted.has(drawn)) continue;
      if (!used.has(indicator.id) && used.size >= MAX_INDICATORS) continue;
      if (indicator.disclosureThreshold !== null) {
        const layer = layerId(indicator.source.layerUrl);
        const frame = framed(frames.get(layer), request, indicator, entity);
        if (!frame) continue;
        frames.set(layer, frame);
      }
      if (isNew && !isAnnex) fresh--;
      asked.add(key);
      used.add(indicator.id);
      if (type === 'chart') charted.add(drawn);
      const highlight = isAmongPeers(request, indicator, entity) ? (entity?.code ?? null) : null;
      const block = dataBlock(type, question, request, highlight);
      return { slot, block, role: { question, optional } };
    }
    return null;
  }
  function take(want: Want, optional: boolean): Made | null {
    const { slot, block, question } = want;
    const data = (type: 'figure' | 'chart' | 'table', first: Question) =>
      takeData(type, first, want, optional) ??
      // A map without zones is sorted bars.
      (first === 'where' ? takeData(type, 'who-leads', want, optional) : null) ??
      // The first of several pages has a chart, even without a date.
      (template.pages && first === 'over-time'
        ? (takeData(type, 'what-share', want, optional) ?? takeData(type, 'who-leads', want, optional))
        : null) ??
      // A page about change is nothing without its curve.
      (optional || (template.angle === 'change' && first === 'over-time')
        ? null
        : takeData('figure', 'how-much', want, optional));
    switch (block) {
      case 'figure':
        return takeData('figure', 'how-much', want, optional);
      case 'map':
        return choice.webmap
          ? { slot, block: newMapBlock('', base.placement, choice.webmap), role: null }
          : data('chart', 'where');
      case 'chart':
      case 'table':
        return data(block, question ?? 'who-leads');
      default: {
        const plain = plainBlock(want, indicators[0] as Indicator, subject);
        return plain && { slot, block: plain, role: null };
      }
    }
  }

  // The hero takes the first indicator, then each required want has its block before any optional one.
  const isHero = ({ want }: (typeof slots)[number]) => want.slot === 'hero' && want.block === 'figure';
  const required = slots.filter(({ want }) => !want.optional);
  for (const { want, made } of [...slots.filter(isHero), ...required.filter((one) => !isHero(one))])
    made.push(...[take(want, want.optional) ?? []].flat());
  for (const { want, made } of slots) {
    const isData =
      ['figure', 'chart', 'table'].includes(want.block) || (want.block === 'map' && !choice.webmap);
    while (made.length < (isData ? want.count : 1)) {
      const more = take(want, true);
      if (!more) break;
      made.push(more);
    }
  }
  return {
    draft: {
      ...{ angle: template.angle, template, asked },
      pages: wantsOf(template).map((_, i) => slots.flatMap(({ page, made }) => (page === i ? made : []))),
    },
    complete: required.every(({ made }) => made.length > 0),
  };
}

// What the data blocks show, whatever the number of groups and the comparison.
const gistOf = ({ pages }: Draft): ReadonlySet<string> =>
  new Set(
    pages.flat().flatMap(({ block }) => {
      if (!('data' in block) || block.data.from !== 'catalogue') return [];
      const { indicator, groupBy, splitBy, reference } = block.data.request;
      const by = [groupBy, splitBy].map((one) => (one?.kind === 'dimension' ? one.dimension : one?.kind));
      return JSON.stringify([indicator, by, reference]);
    }),
  );
/** Its data are all on the other page. A single figure is another way to tell, unless the other is one too. */
function isWithin(draft: Draft, other: Draft): boolean {
  const [own, all] = [gistOf(draft), gistOf(other)];
  return own.isSubsetOf(all) && (draft.angle !== 'figure' || own.size === all.size);
}

/** The format has no part in it: the data can be asked for before it is chosen. */
function draftsOf(
  choice: Omit<Choice, 'format'>,
  catalogue: Catalogue,
): { subject: Subject; draft: Draft }[] {
  const subject = catalogue.subjects.find(({ id }) => id === choice.subject);
  const indicators = usableOf(choice, catalogue);
  if (!subject || indicators.length === 0) return [];
  const drafts: Draft[] = [];
  const asked = new Set<string>();
  // Only if no template can be filled.
  let partial: Draft | null = null;
  // The last one: the versions before are only kept for the pages that use them.
  const templateFor = (angle: Angle) =>
    catalogue.templates.findLast((one) => one.angle === angle && !one.pages);
  const isMapped = (angle: Angle) => templateFor(angle)?.wants.some(({ block }) => block === 'map') ?? false;
  const usual = anglesOf(indicators, catalogue.zonings, choice.entity);
  // The map that the person chose is what they want to see: the pages that show it come first.
  const angles = choice.webmap
    ? [...new Set<Angle>(['place', ...usual])].toSorted((a, b) => Number(isMapped(b)) - Number(isMapped(a)))
    : usual;
  for (const angle of angles) {
    const template = templateFor(angle);
    if (!template) continue;
    const { draft, complete } = fill(template, indicators, subject, choice, asked);
    if (!complete) {
      partial ??= draft;
      continue;
    }
    if (drafts.some((one) => isWithin(draft, one))) continue;
    drafts.push(draft);
    for (const key of draft.asked) asked.add(key);
    if (drafts.length === MAX_VARIANTS) break;
  }
  // The same data in more detail, after those that tell them in one page.
  const report = catalogue.templates.find(({ pages }) => pages);
  if (report && drafts.length > 0) {
    const { draft, complete } = fill(report, indicators, subject, choice, asked);
    if (complete) drafts.push(draft);
  }
  return (drafts.length > 0 || !partial ? drafts : [partial]).map((draft) => ({ subject, draft }));
}

function variantOf({ angle, template, pages: drafted }: Draft, subject: Subject, choice: Choice): Variant {
  const slots = template.slots(choice.format);
  const exists = (slot: SlotId) => slots[slot].cols > 0 && slots[slot].rows > 0;
  const pages = drafted.map((made) => made.filter(({ slot }) => exists(slot)));
  // A page always says where its data come from.
  if (!pages.flat().some(({ block }) => block.type === 'text' && block.role === 'sources')) {
    const slot = (['footer', 'side'] as const).find(exists) ?? 'main';
    pages.at(-1)?.push({ slot, block: textBlock('sources'), role: null });
  }
  const wants: Record<string, Role> = {};
  const blocksOf = (made: readonly Made[], page: number) => {
    const ranks = new Map<SlotId, number>();
    const own = PAGE_TITLES[page - 1];
    return made.map(({ slot, block, role }): Block => {
      const order = ranks.get(slot) ?? 0;
      ranks.set(slot, order + 1);
      const id = `${page > 0 ? `${page + 1}-` : ''}${slot}-${order + 1}`;
      if (role) wants[id] = role;
      const isNamed = own && block.type === 'text' && block.role === 'title';
      const placed = { id, placement: { mode: 'grid', slot, order, span: null } } as const;
      return isNamed
        ? { ...block, ...placed, mode: 'locked', text: paragraph(own) }
        : { ...block, ...placed };
    });
  };
  const definition = newDefinition('page-1', choice.format);
  const { entity, period } = choice;
  definition.title.text = subject.name;
  Object.assign(definition.parameters, {
    subject: subject.id,
    entity: entity && { ...entity },
    period: { ...period },
  });
  definition.template.ref = template.ref;
  definition.pages = pages.map((made, i) => ({ id: `page-${i + 1}`, grid: null, blocks: blocksOf(made, i) }));
  return { angle, template: template.ref, definition, wants };
}

/** Up to three pages that tell different things, the best first, then the document of several pages. None: the subject has nothing to show here. */
export const variantsOf = (choice: Choice, catalogue: Catalogue): Variant[] =>
  draftsOf(choice, catalogue)
    .filter(({ draft: { template } }) => template.formats?.includes(choice.format) ?? true)
    .map(({ subject, draft }) => variantOf(draft, subject, choice));

/** What the variants ask for in any format, without doubles: the key figures first. */
export function asksFor(choice: Omit<Choice, 'format'>, catalogue: Catalogue): DataRequest[] {
  const blocks = draftsOf(choice, catalogue).flatMap(({ draft }) =>
    draft.pages.flat().map(({ block }) => block),
  );
  const requestsOf = (figures: boolean) =>
    blocks.flatMap((block): [string, DataRequest][] =>
      'data' in block && block.data.from === 'catalogue' && (block.type === 'kpi') === figures
        ? [[JSON.stringify(block.data.request), block.data.request]]
        : [],
    );
  return [...new Map([...requestsOf(true), ...requestsOf(false)]).values()];
}

/** The best form for these data. Null: none, not even bars or a curve. `mayBeAlone`: a figure cannot replace it. */
function formOf(question: Question, input: ChartInput, mayBeAlone: boolean): ChartKind | null {
  const { grouping } = input.result;
  const marks = marksOf(input.result);
  // Some forms only show where a place is, whatever the values.
  if (valuesOf(marks).length === 0) return null;
  if (grouping.kind === 'none') return adviseCharts(question, input)[0] ?? null;
  // A single group says no more than a figure.
  if (marks.length < 2 && !mayBeAlone) return null;
  const plain = grouping.kind === 'time' ? 'over-time' : 'who-leads';
  return adviseCharts(question, input)[0] ?? adviseCharts(plain, input)[0] ?? null;
}

/** What a chart that is not a map shows, and of which groups. */
function barsOf(block: Block): string | null {
  if (block.type !== 'chart' || block.data.from !== 'catalogue' || block.kind.endsWith('-map')) return null;
  const { indicator, groupBy } = block.data.request;
  return JSON.stringify([indicator, groupBy.kind === 'dimension' ? groupBy.dimension : groupBy.kind]);
}

/**
 * The pages once every answer is there, by identifier of block; one that is missing has failed. Await
 * `prepareCharts` before, with every form: only the loaded ones are chosen. The requests stay the same.
 */
export function settle({ definition, wants }: Variant, results: ReadonlyMap<string, ChartInput>): Definition {
  const all = definition.pages.flatMap(({ blocks }) => blocks);
  const figures = all.flatMap((block) =>
    block.type === 'kpi' && block.data.from === 'catalogue' ? [block.data.request.indicator] : [],
  );
  const settled = (block: Block): Block | null => {
    const role = Object.hasOwn(wants, block.id) ? wants[block.id] : undefined;
    if (!role || block.mode === 'locked' || !('data' in block) || block.data.from !== 'catalogue')
      return block;
    // A required block stays: it says itself what is wrong.
    const asIs = role.optional ? null : block;
    const input = results.get(block.id);
    if (!input) return asIs;
    if (block.type === 'kpi') return input.result.total === null ? asIs : block;
    if (block.type === 'table' && valuesOf(marksOf(input.result)).length > 0) return block;
    // A figure does not say that it is that of every place, or of a longer period, as a chart does.
    const { entity, period, indicator } = block.data.request;
    // Nor is the same figure written twice.
    const isLeft = entity !== undefined || period !== undefined || figures.includes(indicator);
    const kind = block.type === 'chart' ? formOf(role.question, input, isLeft && !role.optional) : null;
    if (block.type === 'chart' && kind) return { ...block, kind };
    if (role.optional || isLeft) return asIs;
    const { id, mode, alt, group, placement, data } = block;
    return { id, mode, alt, group, placement, ...figure(data) };
  };
  const pages = definition.pages.map((page) => ({
    ...page,
    blocks: page.blocks.flatMap((block) => settled(block) ?? []),
  }));
  const blocks = pages.flatMap((page) => page.blocks);
  // A map without contours became bars, as the chart beside it.
  const repeats = (block: Block) => {
    const role = Object.hasOwn(wants, block.id) ? wants[block.id] : undefined;
    const bars = barsOf(block);
    if (!role?.optional || role.question !== 'where' || bars === null) return false;
    return blocks.some((other) => other !== block && barsOf(other) === bars);
  };
  return {
    ...definition,
    pages: pages.map((page) => ({ ...page, blocks: page.blocks.filter((block) => !repeats(block)) })),
  };
}

/** `today` is not needed: the last whole period is found again each time the page is opened. */
export function defaultsFor(subject: string, catalogue: Catalogue, _today: string): Omit<Choice, 'format'> {
  const date = catalogue.indicators.find((indicator) => indicator.subject === subject)?.date;
  return { subject, entity: null, period: { kind: 'last-complete', unit: date ? unitOf(date) : 'year' } };
}
