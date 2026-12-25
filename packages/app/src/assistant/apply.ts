import {
  type Action,
  type ActionName,
  type AppSettings,
  availableCharts,
  type Block,
  type DataRequest,
  type Definition,
  DefinitionError,
  type Entity,
  edit,
  type Fact,
  type Indicator,
  parseDefinition,
  type Variant,
  withoutInvisible,
} from '@mapstudio/core';
import { draw } from '../blocks/advice.ts';
import {
  append,
  changeGrouping,
  changeIndicator,
  dataBlock,
  emptyText,
  insertData,
  refOf,
} from '../blocks/data-blocks.ts';
import { isData } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { blockOf, nameOf } from '../editor/announce.ts';
import { clampSpan, moveBlock, removeBlocks, resizeBlock } from '../editor/placement.ts';
import { labels } from '../texts/assistant.ts';
import { PAGE_APPLIERS, setPageEntity, setPagePeriod } from './page-actions.ts';

/** What tells the name of a block. */
export type Names = {
  settings: Pick<AppSettings, 'indicators'>;
  // The indicators that the blocks name and that are no longer offered, as for the panels.
  versions?: ReadonlyMap<string, VersionState>;
};
export type Tools = Names & {
  settings: Pick<AppSettings, 'subjects' | 'zonings' | 'skins' | 'timeZone'>;
  // What the short keys of the context stand for.
  entities: ReadonlyMap<string, Entity>;
  facts: ReadonlyMap<string, Fact>;
  newId: () => string;
  /** The form of each block once its data are there. Without it, the first form of each question. */
  settle?: (variant: Variant) => Definition;
};
export type Applied = { label: string; blocks: readonly string[]; recipe: (draft: Definition) => void };
export type Refused = { refused: 'gone' | 'impossible' };

export type Named<N extends ActionName> = Extract<Action, { do: N }>;
// Null: impossible. The blocks that the action names are there.
export type Applier<A extends Action> = (action: A, definition: Definition, tools: Tools) => Applied | null;

const offered = (ref: string, { settings }: Names) => settings.indicators.find((one) => refOf(one) === ref);
export function indicatorOf(ref: string, tools: Names): Indicator | undefined {
  const version = tools.versions?.get(ref);
  return offered(ref, tools) ?? (version?.status === 'ready' ? version.indicator : undefined);
}
// Undefined: the panel would not offer it, or `prepareCharts` did not load it yet.
const formOf = (kind: string) => availableCharts().find((one) => one === kind);
export const clean = (text: string) => withoutInvisible(text).replace(/\s+/g, ' ').trim();
// Without words that can be seen, a block of data is called by its indicator.
export function named(block: Block, tools: Names): string {
  const bare: Block = JSON.parse(
    JSON.stringify(block, (_, value) => (typeof value === 'string' ? clean(value) : value)),
  );
  if (!isData(bare) || bare.data.from !== 'catalogue') return nameOf(bare);
  const name = clean(indicatorOf(bare.data.request.indicator, tools)?.name ?? '');
  return nameOf(
    bare.type === 'kpi' ? { ...bare, label: bare.label || name } : { ...bare, title: bare.title || name },
  );
}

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

const APPLIERS: { [N in ActionName]: Applier<Named<N>> } = {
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
        insertData(draft, block, sourcesId);
        // The template chose the slot of the block: the one that was asked for comes after, as by hand.
        if (slot) moveBlock(draft, id, slot, Number.POSITIVE_INFINITY);
      },
    };
  },
  'add-text': ({ role }, _, { newId }) => {
    const id = newId();
    return {
      label: labels.addText(role),
      blocks: [id],
      recipe: (draft) => append(draft, emptyText(role, id)),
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
    const span = clampSpan(definition, block.placement.slot, { cols, rows });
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
    return onRequest(id, labels.indicator(fields.name, clean(next.name)), (request) =>
      changeIndicator(request, next),
    );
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
export const APPLIED = Object.keys(APPLIERS) as readonly ActionName[];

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

/**
 * What an action does, by the functions of the panels and of the keyboard. It changes nothing itself: `recipe` is for
 * `change`, at once. `definition` is that of the moment, not that of the request. Whether the page is too large with
 * its tables is only known by `applyActions` and by `change`, which throws.
 */
export function applierOf(action: Action, definition: Definition, tools: Tools): Applied | Refused {
  if (blocksNamedBy(action).some((id) => !blockOf(definition, id))) return { refused: 'gone' };
  const applier = APPLIERS[action.do] as Applier<Action>;
  const applied = applier(action, definition, tools);
  if (!applied) return { refused: 'impossible' };
  const { next, patches } = edit(definition, applied.recipe);
  if (patches.length === 0 || !isValid(withoutRows(next))) return { refused: 'impossible' };
  return { ...applied, label: cut(applied.label) };
}

/** `index`: its rank in the list. */
export type Refusal = Refused & { index: number };
/**
 * Several actions, each on the page that the one before leaves: a single change, thus a single step to undo. Those
 * refused are left out, and told. Null: none is left, or the page would be too large with them.
 */
export function applyActions(
  actions: readonly Action[],
  definition: Definition,
  tools: Tools,
): { applied: Applied | null; refused: readonly Refusal[] } {
  const done: Applied[] = [];
  const refused: Refusal[] = [];
  const reasons = actions.map((): Refused['refused'] => 'impossible');
  let page = definition;
  actions.forEach((action, index) => {
    const result = applierOf(action, page, tools);
    if ('refused' in result) {
      refused.push({ index, ...result });
      reasons[index] = result.refused;
      return;
    }
    done.push(result);
    page = edit(page, result.recipe).next;
  });
  const [first] = done;
  if (!first) return { applied: null, refused };
  if (!isValid(page))
    return { applied: null, refused: reasons.map((reason, index) => ({ index, refused: reason })) };
  if (done.length === 1) return { applied: first, refused };
  const applied = {
    label: labels.several(done.length),
    blocks: [...new Set(done.flatMap(({ blocks }) => blocks))],
    recipe: (draft: Definition) => {
      for (const { recipe } of done) recipe(draft);
    },
  };
  return { applied, refused };
}
