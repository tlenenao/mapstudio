import {
  type Action,
  type ActionName,
  type AppSettings,
  availableCharts,
  type DataRequest,
  type Definition,
  DefinitionError,
  type Entity,
  edit,
  type Fact,
  fillHoles,
  MAP_ACTION_NAMES,
  type MapAction,
  mayFilter,
  parseDefinition,
  type Variant,
} from '@mapstudio/core';
import { draw } from '../blocks/advice.ts';
import {
  append,
  changeGrouping,
  changeIndicator,
  dataBlock,
  emptyText,
  insertData,
} from '../blocks/data-blocks.ts';
import { writeText } from '../blocks/rich-text.ts';
import { isData } from '../data/bindings.ts';
import { type Protection, protectedIn } from '../data/useBlockData.ts';
import { blockOf } from '../editor/announce.ts';
import { clampSpan, moveBlock, pageWith, removeBlocks, resizeBlock } from '../editor/placement.ts';
import { labels, panel as say } from '../texts/assistant.ts';
import type { MapTools } from './map-actions.ts';
import { clean, indicatorOf, type Names, named, offered } from './names.ts';
import { PAGE_APPLIERS, setPageEntity, setPagePeriod } from './page-actions.ts';
import type { Keys } from './turns.ts';

export type Tools = Names & {
  settings: Pick<AppSettings, 'subjects' | 'zonings' | 'skins' | 'timeZone'>;
  /** From 0, the page shown: what is added goes there. */
  page: number;
  // What the short keys of the context stand for.
  entities: ReadonlyMap<string, Entity>;
  facts: ReadonlyMap<string, Fact>;
  layers?: Keys['layers'];
  values?: Keys['values'];
  /** Absent: no map is open, and none can be changed. */
  maps?: MapTools | undefined;
  newId: () => string;
  /** The page of `create`, with the form of each block once its data are there. */
  settle: (variant: Variant) => Definition;
};
/**
 * For several actions. `idOf`: always the same identifier for the same key, as long as the proposal lives. The list is
 * done again at each turn, and the model then names the blocks that it saw.
 */
export type ListTools = Omit<Tools, 'newId'> & { idOf: (key: string) => string };
export function stableIds(newId: () => string): ListTools['idOf'] {
  const ids = new Map<string, string>();
  return (key) => {
    const id = ids.get(key) ?? newId();
    ids.set(key, id);
    return id;
  };
}
/** Those of the action of this rank. */
export function toolsAt(index: number, { idOf, ...tools }: ListTools): Tools {
  let count = 0;
  return { ...tools, newId: () => idOf(`${index} ${count++}`) };
}
export type Applied = {
  label: string;
  blocks: readonly string[];
  recipe: (draft: Definition) => void;
  /** What a reader of the page could take wrong once it is applied. */
  notes?: readonly string[];
  /** Those that a text holds, and that the page must still say. */
  facts?: readonly Fact[];
};
/** `label`: what it would have done, for a refusal that has its reason. `why`: that of a map, in words. */
export type Refused =
  | { refused: 'gone' | 'impossible' }
  | { refused: Protection; label: string }
  | { refused: 'map'; label: string; why: string };

export type Named<N extends ActionName> = Extract<Action, { do: N }>;
// Null: impossible. The blocks that the action names are there.
export type Applier<A extends Action> = (
  action: A,
  definition: Definition,
  tools: Tools,
) => Applied | Refused | null;

// Undefined: the panel would not offer it, or `prepareCharts` did not load it yet.
const formOf = (kind: string) => availableCharts().find((one) => one === kind);
/** What the panel of a block shows. Null: it has no such fields, as for a typed table. */
function fieldsOf(id: string, definition: Definition, tools: Tools) {
  const block = blockOf(definition, id);
  if (!isData(block) || block.data.from !== 'catalogue') return null;
  const indicator = indicatorOf(block.data.request.indicator, tools);
  return { type: block.type, name: named(block, tools), indicator };
}
const onRequest = (id: string, label: string, change: (request: DataRequest) => void): Applied => ({
  label,
  blocks: [id],
  recipe: (draft) => {
    const block = blockOf(draft, id);
    if (isData(block) && block.data.from === 'catalogue') change(block.data.request);
  },
});

const APPLIERS: { [N in Exclude<ActionName, MapAction['do']>]: Applier<Named<N>> } = {
  ...PAGE_APPLIERS,
  'add-data': ({ as, indicator: ref, slot, kind }, _, tools) => {
    const indicator = offered(ref, tools);
    // A key figure has no form to choose.
    const form = as === 'chart' && kind !== null ? formOf(kind) : null;
    if (!indicator || form === undefined) return null;
    const [id, sourcesId] = [tools.newId(), tools.newId()];
    return {
      label: labels.addData(as, clean(indicator.name), form),
      blocks: [id],
      recipe: (draft) => {
        const block = dataBlock(as, id, indicator);
        if (form && block.type === 'chart') draw(block, form, indicator);
        insertData(draft, block, sourcesId, tools.page);
        // The template chose the slot of the block: the one that was asked for comes after, as by hand.
        if (slot) moveBlock(draft, id, slot, Number.POSITIVE_INFINITY);
      },
    };
  },
  'add-text': ({ role }, _, { newId, page }) => {
    const id = newId();
    return {
      label: labels.addText(role),
      blocks: [id],
      recipe: (draft) => append(draft, emptyText(role, id), page),
    };
  },
  'write-text': ({ block: id, text }, definition, tools) => {
    const block = blockOf(definition, id);
    const filled = fillHoles(text, tools.facts);
    if (block?.type !== 'text' || block.role === 'sources' || 'problem' in filled) return null;
    const { written, proven } = filled;
    return {
      label: labels.writeText(named(block, tools)),
      blocks: [id],
      notes: proven ? [say.lasting] : [say.lasting, say.unproven],
      facts: [...tools.facts].flatMap(([key, fact]) => (text.includes(`{${key}.`) ? [fact] : [])),
      recipe: (draft) => {
        const target = blockOf(draft, id);
        if (target?.type !== 'text') return;
        target.mode = 'locked';
        writeText(target.text, written.text);
      },
    };
  },
  remove: (action, definition, tools) => {
    const blocks = [...new Set(action.blocks)];
    const [first] = blocks.flatMap((id) => blockOf(definition, id) ?? []);
    if (!first) return null;
    return {
      label: blocks.length > 1 ? labels.removeSeveral(blocks.length) : labels.remove(named(first, tools)),
      blocks,
      recipe: (draft) => removeBlocks(draft, blocks),
    };
  },
  move: ({ block: id, slot, index }, definition, tools) => {
    const block = blockOf(definition, id);
    if (block?.placement.mode !== 'grid') return null;
    return {
      label: labels.move(named(block, tools), slot),
      blocks: [id],
      recipe: (draft) => moveBlock(draft, id, slot, index),
    };
  },
  resize: ({ block: id, cols, rows }, definition, tools) => {
    const block = blockOf(definition, id);
    if (block?.placement.mode !== 'grid') return null;
    const span = clampSpan(definition, block.placement.slot, { cols, rows }, pageWith(definition, id));
    return {
      label: labels.resize(named(block, tools), span),
      blocks: [id],
      recipe: (draft) => resizeBlock(draft, id, span),
    };
  },
  'set-indicator': ({ block: id, indicator: ref }, definition, tools) => {
    const fields = fieldsOf(id, definition, tools);
    const next = offered(ref, tools);
    if (!fields || !next) return null;
    const block = blockOf(definition, id);
    const filter = isData(block) && block.data.from === 'catalogue' ? block.data.request.filter : null;
    const label = labels.indicator(fields.name, clean(next.name), !mayFilter(filter, next.dimensions));
    return onRequest(id, label, (request) => changeIndicator(request, next));
  },
  'set-chart': ({ block: id, kind }, definition, tools) => {
    const block = blockOf(definition, id);
    const form = formOf(kind);
    if (block?.type !== 'chart' || !form) return null;
    return {
      label: labels.chart(named(block, tools), form),
      blocks: [id],
      recipe: (draft) => {
        const target = blockOf(draft, id);
        if (target?.type === 'chart') draw(target, form, fieldsOf(id, draft, tools)?.indicator);
      },
    };
  },
  'set-grouping': ({ block: id, by }, definition, tools) => {
    const fields = fieldsOf(id, definition, tools);
    // A key figure only shows a total.
    if (!fields?.indicator || fields.type === 'kpi') return null;
    const { name, indicator } = fields;
    if (by.kind === 'time')
      return indicator.date
        ? onRequest(id, labels.byTime(name, by), (request) => changeGrouping(request, by, indicator))
        : null;
    const dimension = indicator.dimensions.find((one) => one.id === by.dimension);
    if (!dimension) return null;
    return onRequest(id, labels.byDimension(name, clean(dimension.name), by), (request) =>
      changeGrouping(request, by, indicator),
    );
  },
  'set-compare': ({ block: id, compare }, definition, tools) => {
    const fields = fieldsOf(id, definition, tools);
    if (!fields?.indicator?.date) return null;
    return onRequest(id, labels.compare(fields.name, compare), (request) => {
      request.compare = compare;
    });
  },
  'set-period': ({ target, period }, definition, tools) => {
    if (target === 'page') return setPagePeriod(period, definition, tools);
    const fields = fieldsOf(target, definition, tools);
    if (!fields?.indicator?.date) return null;
    return onRequest(target, labels.period(fields.name, period), (request) => {
      request.period = { ...period };
    });
  },
  'set-entity': ({ target, entity: key }, definition, tools) => {
    if (target === 'page') return setPageEntity(key, definition, tools);
    const fields = fieldsOf(target, definition, tools);
    if (!fields?.indicator) return null;
    if (key === null)
      return onRequest(target, labels.noEntity(fields.name), (request) => {
        request.entity = null;
      });
    const entity = tools.entities.get(key);
    if (!entity || !Object.hasOwn(fields.indicator.entityFields, entity.level)) return null;
    return onRequest(target, labels.entity(fields.name), (request) => {
      request.entity = { ...entity };
    });
  },
};
/** For `can`: what the assistant may offer. */
export const APPLIED = [...Object.keys(APPLIERS), ...MAP_ACTION_NAMES] as readonly ActionName[];

function blocksNamedBy(action: Action): readonly string[] {
  if ('blocks' in action) return action.blocks;
  if ('block' in action) return [action.block];
  return 'target' in action && action.target !== 'page' ? [action.target] : [];
}
// What the service takes, with room for « Annuler : ».
const MAX_LABEL = 200;
const cut = (label: string) =>
  label.length <= MAX_LABEL
    ? label
    : // Never half a sign.
      `${label.slice(0, MAX_LABEL - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;

function isValid(definition: Definition): boolean {
  try {
    parseDefinition(definition);
    return true;
  } catch (error) {
    // Over a limit, or two settings that do not go together.
    if (error instanceof DefinitionError) return false;
    throw error;
  }
}
// The cells take most of the time of a reading, and no action changes them.
const withoutRows = (definition: Definition): Definition => ({
  ...definition,
  tables: definition.tables.map((table) => ({ ...table, rows: [] })),
});

/** Why the thresholds refuse more blocks after than before. Null: they do not. */
export function protectionOf(before: Definition, after: Definition, tools: Names & Pick<Tools, 'settings'>) {
  const [old, now] = [before, after].map((page) =>
    protectedIn(page, (ref) => indicatorOf(ref, tools), tools.settings),
  ) as [ReadonlyMap<string, Protection>, ReadonlyMap<string, Protection>];
  if (now.size <= old.size) return null;
  return [...now].find(([id]) => !old.has(id))?.[1] ?? null;
}

/**
 * What an action does, by the functions of the panels and of the keyboard. It changes nothing itself: `recipe` is for
 * `change`, at once. `definition` is that of the moment, not that of the request. Whether the page is too large with
 * its tables is only known by `applyActions` and by `change`, which throws. `isJudged`: false, whoever calls it asks
 * `protectionOf` for the last page.
 */
export function applierOf(
  action: Action,
  definition: Definition,
  tools: Tools,
  isJudged = true,
): Applied | Refused {
  if (blocksNamedBy(action).some((id) => !blockOf(definition, id))) return { refused: 'gone' };
  const appliers: Record<string, unknown> = { ...APPLIERS, ...tools.maps?.appliers };
  const applied = (appliers[action.do] as Applier<Action> | undefined)?.(action, definition, tools);
  if (!applied) return { refused: 'impossible' };
  if ('refused' in applied) return 'label' in applied ? { ...applied, label: cut(applied.label) } : applied;
  const { next, patches } = edit(definition, applied.recipe);
  if (patches.length === 0 || !isValid(withoutRows(next))) return { refused: 'impossible' };
  const label = cut(applied.label);
  const protection = isJudged && protectionOf(definition, next, tools);
  return protection ? { refused: protection, label } : { ...applied, label };
}

/** `index`: its rank in the list. */
export type Refusal = Refused & { index: number };
/**
 * Several actions, each on the page that the one before leaves: a single change, thus a single step to undo. Those
 * refused are left out, and told. Null: none is left, or the page would be too large with them. `isJudged`: each page
 * on the way, and not only the last one: two blocks may be regrouped one after the other.
 */
export function applyActions(
  actions: readonly Action[],
  definition: Definition,
  tools: ListTools,
  isJudged = false,
): { applied: Applied | null; refused: readonly Refusal[] } {
  const done: Applied[] = [];
  // Of a whole page that takes the place of this one: whatever comes with it, the person must read it.
  let replaced: string | null = null;
  const refused: Refusal[] = [];
  const reasons = actions.map((): Refused => ({ refused: 'impossible' }));
  let page = definition;
  actions.forEach((action, index) => {
    const result = applierOf(action, page, toolsAt(index, tools), isJudged);
    if ('refused' in result) {
      refused.push({ index, ...result });
      reasons[index] = result;
      return;
    }
    done.push(result);
    if (action.do === 'create') replaced = result.label;
    page = edit(page, result.recipe).next;
  });
  if (!isJudged && protectionOf(definition, page, tools))
    return applyActions(actions, definition, tools, true);
  const [first] = done;
  if (!first) return { applied: null, refused };
  if (!isValid(page))
    return { applied: null, refused: reasons.map((reason, index) => ({ index, ...reason })) };
  if (done.length === 1) return { applied: first, refused };
  const applied = {
    label: cut(replaced ? labels.andOthers(replaced, done.length - 1) : labels.several(done.length)),
    blocks: [...new Set(done.flatMap(({ blocks }) => blocks))],
    recipe: (draft: Definition) => {
      for (const { recipe } of done) recipe(draft);
    },
  };
  return { applied, refused };
}
