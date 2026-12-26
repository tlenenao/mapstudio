import {
  type Action,
  type AppSettings,
  adviseCharts,
  askFor,
  type BlockOf,
  type ChartKind,
  type Definition,
  PANELS,
  pageOf,
  questionOf,
  TEMPLATES,
  usableOf,
  variantsOf,
} from '@mapstudio/core';
import { refOf } from '../blocks/data-blocks.ts';
import { chartInputOf, type DataBlock, type Loaded } from '../data/bindings.ts';
import type { BlockData } from '../data/useBlockData.ts';
import { labels } from '../texts/assistant.ts';
import { suggestions as words } from '../texts/suggestions.ts';
import { texts } from '../texts.ts';
import { type Names, named } from './names.ts';

export type Suggestion = { label: string; actions: readonly Action[] };
export type SuggestInput = {
  definition: Definition;
  /** From 0, the page shown. */
  page: number;
  selection: readonly string[];
  results: ReadonlyMap<string, BlockData>;
  settings: Pick<AppSettings, 'subjects' | 'indicators' | 'zonings' | 'thresholds'>;
  versions?: Names['versions'];
  canApply: (action: Action) => boolean;
  /** The short key of the entity of the page, `context.page.entity`. Without it, no page is composed for one. */
  entityKey?: string | null;
};

const MAX_SUGGESTIONS = 4;
// The forms leave room for the rest.
const MAX_FORMS = 2;
const MAX_ANGLES = 2;
// Of the groups of a comparison: two bars each. The names of the periods take more room.
const MAX_PAIRS = 24;
const MAX_PERIODS = 12;

// They draw the value of the year before.
const PAIRED: readonly ChartKind[] = ['grouped-bar', 'dumbbell', 'slope'];
// What data may hold beside one value for each group, and the forms that draw it.
const BESIDE: readonly (readonly [isIn: (loaded: Loaded) => boolean, forms: readonly ChartKind[]])[] = [
  [({ result }) => result.compare !== 'none', PAIRED],
  [({ result }) => (result.series?.length ?? 0) > 0, ['stacked-area', 'heatmap', 'pyramid', 'slope']],
  [({ others }) => others.length > 0, ['dumbbell', 'scatter', 'bubble']],
  [({ result }) => result.points.some(({ spread }) => spread), ['box-plot']],
  [({ reference }) => reference !== null, ['reference-bar']],
];
/** Whether the second form shows all that the first one does. */
function keepsAll(from: BlockOf<'chart'>, to: ChartKind, loaded: Loaded): boolean {
  // The small charts are one for each series.
  if (from.options.multiples && PANELS.includes(from.kind)) return PANELS.includes(to);
  return BESIDE.every(([isIn, forms]) => !forms.includes(from.kind) || !isIn(loaded) || forms.includes(to));
}

function formsFor(block: BlockOf<'chart'>, data: BlockData | undefined): Suggestion[] {
  if (data?.status !== 'ready') return [];
  const { loaded } = data;
  // Periods in order are a matter of time, whatever the form.
  const question = loaded.result.grouping.kind === 'time' ? 'over-time' : questionOf(block.kind);
  if (!question) return [];
  return adviseCharts(question, chartInputOf(loaded, block.options))
    .filter((kind) => kind !== block.kind && keepsAll(block, kind, loaded))
    .map((kind) => ({
      label: words.form(texts.blocks.kinds[kind]),
      actions: [{ do: 'set-chart', block: block.id, kind }],
    }));
}

function comparisonFor(block: DataBlock, data: BlockData | undefined, tools: Names): Suggestion[] {
  if (block.data.from !== 'catalogue' || data?.status === 'error') return [];
  const { indicator, compare, ...beside } = block.data.request;
  const isDated = tools.settings.indicators.some((one) => refOf(one) === indicator && one.date !== null);
  // The comparison would take the place of what the block shows beside its values.
  const isTaken = beside.splitBy || beside.with.length > 0 || beside.reference !== null || beside.spread;
  if (!isDated || compare !== 'none' || isTaken) return [];
  const actions: Action[] = [{ do: 'set-compare', block: block.id, compare: 'previous-year' }];
  let form: ChartKind | null = null;
  if (block.type === 'chart') {
    if (data?.status !== 'ready') return [];
    const { grouping, points } = data.loaded.result;
    // By year, each value would be there twice: beside its own, then beside the next one.
    if (grouping.kind === 'none' || (grouping.kind === 'time' && grouping.unit === 'year')) return [];
    if (points.length > (grouping.kind === 'time' ? MAX_PERIODS : MAX_PAIRS)) return [];
    if (!PAIRED.includes(block.kind)) {
      // The other forms would not show it.
      if (!['who-leads', 'over-time'].includes(questionOf(block.kind) ?? '')) return [];
      form = 'grouped-bar';
      actions.push({ do: 'set-chart', block: block.id, kind: form });
    }
  }
  return [{ label: words.compare(named(block, tools), form), actions }];
}

/** At most four, by rules alone, always in the same order: for when no model answers. */
export function suggestionsFor({
  definition,
  page,
  selection,
  results,
  settings,
  versions,
  canApply,
  entityKey = null,
}: SuggestInput): readonly Suggestion[] {
  const { subjects } = settings;
  const { entity, period, format } = definition.parameters;
  const { blocks } = pageOf(definition, page);
  const chosen = blocks.filter(({ id }) => selection.includes(id));
  const [only] = chosen;
  const compared = (selection.length > 0 ? chosen : blocks).filter(
    (block) => block.type === 'kpi' || block.type === 'chart',
  );
  const subject =
    subjects.find(({ id }) => id === definition.parameters.subject) ??
    (definition.parameters.subject === null && subjects.length === 1 ? subjects[0] : undefined);
  const choice = subject && { subject: subject.id, entity, period, format };

  const passes = (action: Action) => {
    try {
      return canApply(action);
    } catch {
      return false;
    }
  };
  const first = (count: number, all: readonly Suggestion[]) =>
    all.filter(({ actions }) => actions.every(passes)).slice(0, count);

  const forms = chosen.length === 1 && only?.type === 'chart' ? formsFor(only, results.get(only.id)) : [];
  const comparisons = compared.flatMap((block) =>
    comparisonFor(block, results.get(block.id), { settings, ...(versions && { versions }) }),
  );
  // A page without its entity would be another one. Only the angles that make a page.
  const angles =
    choice && (!entity || entityKey)
      ? variantsOf(choice, { ...settings, templates: TEMPLATES }).map(({ angle }) => angle)
      : [];
  const pages = angles.map((angle): Suggestion => {
    const about = { subject: choice?.subject as string, entity: entity && entityKey };
    return { label: words.create(angle), actions: [{ do: 'create', ...about, period, format, angle }] };
  });
  // With a threshold, some measures have no figure that may be shown.
  const usable =
    choice && !blocks.some((block) => 'data' in block)
      ? usableOf(choice, settings).filter((one) => askFor('how-much', one, choice) !== null)
      : [];
  const additions = usable.map(
    (one): Suggestion => ({
      label: labels.addData('kpi', one.name, null),
      actions: [{ do: 'add-data', as: 'kpi', indicator: refOf(one), slot: null, kind: null }],
    }),
  );
  return [
    ...first(MAX_FORMS, forms),
    ...first(1, comparisons),
    ...first(MAX_ANGLES, pages),
    ...first(1, additions),
  ].slice(0, MAX_SUGGESTIONS);
}
