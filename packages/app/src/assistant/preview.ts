import {
  type Action,
  type Block,
  commit,
  createHistory,
  type DataResult,
  type Definition,
  type Fact,
  formatNumber,
  type Known,
  pageOf,
  settle,
  type Variant,
  withPageThreshold,
} from '@mapstudio/core';
import { type BlockData, type DataBlock, inputIn, isData } from '../data/bindings.ts';
import { preview as words } from '../texts/assistant.ts';
import { type Applied, applierOf, type ListTools, protectionOf, type Refused, toolsAt } from './apply.ts';
import { indicatorOf, type Names, named } from './names.ts';
import type { Keys, Look } from './turns.ts';

// Of all the pages: the period or the entity changes them all.
const blocksIn = ({ pages }: Definition): Block[] => pages.flatMap(({ blocks }) => blocks);
type Results = ReadonlyMap<string, BlockData>;

/** `off`: the person left it out. */
export type Step = { index: number } & (Applied | Refused | { refused: 'off' });
export type Steps = { steps: readonly Step[]; definition: Definition };
export const isApplied = (step: Step): step is { index: number } & Applied => 'recipe' in step;

/**
 * What a proposal does to a page, action after action, on a history of its own: the same checks as in the editor, whose
 * store does not move. One that is refused does not stop the next ones. `isJudged`: as for `applyActions`.
 */
export function stepsOf(
  actions: readonly Action[],
  base: Definition,
  tools: ListTools,
  isOff: (index: number) => boolean = () => false,
  isJudged = false,
): Steps {
  let history = createHistory(base);
  const steps = actions.map((action, index): Step => {
    if (isOff(index)) return { index, refused: 'off' };
    const result = applierOf(action, history.definition, toolsAt(index, tools), isJudged);
    if ('refused' in result) return { index, ...result };
    const { label, recipe } = result;
    try {
      const info = { id: `${index}`, at: '', author: { kind: 'assistant' }, label } as const;
      ({ history } = commit(history, info, recipe));
    } catch {
      // Too large with the tables of the page.
      return { index, refused: 'impossible' };
    }
    return { index, ...result };
  });
  if (!isJudged && protectionOf(base, history.definition, tools))
    return stepsOf(actions, base, tools, isOff, true);
  return { steps, definition: history.definition };
}

const saidBy = ({ id, word, values }: Fact) => JSON.stringify([id, word, values]);
/** Whether one of the facts that were `told` is not one of `facts`, those of the page beside it. */
export const hasChanged = (told: readonly Fact[], facts: readonly Fact[]): boolean => {
  const current = new Set(facts.map(saidBy));
  return told.some((fact) => !current.has(saidBy(fact)));
};
/** The same for the texts that these steps write. */
export const isOutdated = (steps: readonly Step[], facts: readonly Fact[]): boolean =>
  hasChanged(
    steps.filter(isApplied).flatMap((step) => step.facts ?? []),
    facts,
  );

export type Marks = {
  // By identifier of block, on the page that is proposed.
  shown: ReadonlyMap<string, 'added' | 'changed'>;
  // Of the page before.
  removed: readonly Block[];
};
export function marksOf(base: Definition, { steps, definition }: Steps): Marks {
  const [before, after] = [base, definition].map(
    (one) => new Map(blocksIn(one).map((block) => [block.id, block])),
  ) as [Map<string, Block>, Map<string, Block>];
  const touched = new Set(steps.filter(isApplied).flatMap(({ blocks }) => blocks));
  const shown = [...after.keys()].flatMap((id): [string, 'added' | 'changed'][] => {
    if (!before.has(id)) return [[id, 'added']];
    return touched.has(id) ? [[id, 'changed']] : [];
  });
  return { shown: new Map(shown), removed: [...before.values()].filter(({ id }) => !after.has(id)) };
}

/** `value`: null when it is protected on either side, for its difference would tell it. */
export type FigureChange = { block: string; name: string; value: { before: string; after: string } | null };
/** As on one page: the rule never lets two totals of a layer with a threshold stand side by side. */
function isProtected({ data }: DataBlock, names: Names): boolean {
  if (data.from !== 'catalogue') return false;
  const indicator = indicatorOf(data.request.indicator, names);
  if (!indicator) return true;
  const [applied] = withPageThreshold([{ indicator, spread: false }], names.settings.thresholds);
  return applied?.disclosureThreshold !== null;
}
/** The totals of the blocks that change, before and after. Only once both are there, and only if they differ. */
export function changesOf(
  base: Definition,
  after: Steps,
  results: { before: Results; after: Results },
  names: Names,
): readonly FigureChange[] {
  const { shown } = marksOf(base, after);
  const blocks = new Map(blocksIn(base).map((block) => [block.id, block]));
  const resultOf = (from: Results, id: string) => {
    const data = from.get(id);
    return data?.status === 'ready' ? data.loaded.result : null;
  };
  return blocksIn(after.definition).flatMap((block): FigureChange[] => {
    if (!isData(block) || shown.get(block.id) !== 'changed') return [];
    const [old, next] = [resultOf(results.before, block.id), resultOf(results.after, block.id)];
    if (!old || !next) return [];
    const about = { block: block.id, name: named(block, names) };
    const was = blocks.get(block.id);
    if ((was && isData(was) && isProtected(was, names)) || isProtected(block, names))
      return [{ ...about, value: null }];
    const write = (result: DataResult) =>
      result.total === null ? words.missing : formatNumber(result.total, result);
    const value = { before: write(old), after: write(next) };
    return value.before === value.after ? [] : [{ ...about, value }];
  });
}

export const isLoading = (definition: Definition, results: Results): boolean =>
  blocksIn(definition).some(
    (block) => isData(block) && (results.get(block.id)?.status ?? 'loading') === 'loading',
  );
const isMissing = (data: BlockData | undefined) =>
  data?.status === 'error' || (data?.status === 'ready' && !!data.failed);
export const hasFailed = (definition: Definition, results: Results): boolean =>
  pageOf(definition).blocks.some(({ id }) => isMissing(results.get(id)));
/** What the page says in the place of the data, or beside them. */
export const missingOf = (definition: Definition, results: Results, names: Names): readonly string[] =>
  blocksIn(definition).flatMap((block) => {
    return isMissing(results.get(block.id)) ? [named(block, names)] : [];
  });
/** The forms of a new page, once each of its data has come or failed. */
export const settledOf = (variant: Variant, results: Results): Definition =>
  settle(
    variant,
    new Map(
      pageOf(variant.definition).blocks.flatMap((block) => {
        const data = results.get(block.id);
        return isData(block) && data?.status === 'ready' ? [[block.id, inputIn(block, data.loaded)]] : [];
      }),
    ),
  );

export const LOOK_MS = 10_000;
/** The facts of a page whose data are not there: not the same as a page that has none. */
export const NOT_YET: readonly Fact[] = [];
export type Shown = { definition: Definition; facts: readonly Fact[]; hasFailed?: boolean };
/**
 * The context of the page for the next turn. `change`: the page with these actions, and the same once its data are
 * there. After ten seconds, or if they fail, the model goes on without them.
 */
export const createLook =
  (deps: {
    change: (actions: readonly Action[], keys: Keys) => { definition: Definition; shown: Promise<Shown> };
    contextOf: (shown: Shown, keys: Keys) => Known;
  }): Look =>
  async (actions, keys) => {
    const { definition, shown } = deps.change(actions, keys);
    const without: Shown = { definition, facts: NOT_YET };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<Shown>((resolve) => {
      timer = setTimeout(() => resolve(without), LOOK_MS);
    });
    const now = await Promise.race([shown, late])
      .catch(() => without)
      .finally(() => clearTimeout(timer));
    return deps.contextOf(now, keys);
  };
