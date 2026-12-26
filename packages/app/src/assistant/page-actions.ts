import {
  changeTemplate,
  type Definition,
  type Period,
  pageOf,
  TEMPLATES,
  templateOf,
  type Variant,
  variantsOf,
} from '@mapstudio/core';
import { dataBlocksOf } from '../data/bindings.ts';
import { pageRecipes } from '../panel/recipes.ts';
import { labels } from '../texts/assistant.ts';
import { texts } from '../texts.ts';
import { skinTheme } from '../theme.ts';
import type { Applied, Applier, Named, Tools } from './apply.ts';
import { clean, indicatorOf } from './names.ts';

const say = texts.page;

/** The blocks whose data follow this setting, on every page: they share it. */
const following = (key: 'period' | 'entity', definition: Definition, tools: Tools): string[] =>
  dataBlocksOf(definition).flatMap((block) => {
    if (block.data.from !== 'catalogue' || block.data.request[key] !== undefined) return [];
    const isDated = indicatorOf(block.data.request.indicator, tools)?.date;
    return key === 'entity' || isDated ? [block.id] : [];
  });

export const setPagePeriod = (period: Period, definition: Definition, tools: Tools): Applied => ({
  label: labels.pagePeriod(period),
  blocks: following('period', definition, tools),
  recipe: (draft) => {
    draft.parameters.period = { ...period };
  },
});
/** `key`: the short one of the context. */
export function setPageEntity(key: string | null, definition: Definition, tools: Tools): Applied | null {
  const entity = key === null ? null : tools.entities.get(key);
  if (entity === undefined) return null;
  return {
    label: entity ? labels.pageEntity : labels.noPageEntity,
    blocks: following('entity', definition, tools),
    recipe: pageRecipes.entity(entity && { ...entity }),
  };
}

type OfPage = 'create' | 'set-template' | 'set-density' | 'set-theme' | 'set-format';
export const PAGE_APPLIERS: { [N in OfPage]: Applier<Named<N>> } = {
  // As the first steps of a new page, with the same choices. The skin and the tables stay. Of several pages, only the
  // one shown changes: it takes the period, the entity, the format and the template that they share.
  create: (
    { subject, entity: key, period, format, angle },
    { parameters: shared, template, pages: { length } },
    { settings, entities, page, newId, settle },
  ) => {
    const entity = key === null ? null : entities.get(key);
    if (entity === undefined) return null;
    const isOne = length === 1;
    const variants = variantsOf(
      { ...(isOne ? { entity, period, format } : shared), subject },
      { ...settings, templates: TEMPLATES },
    );
    const variant = variants.find((one) => one.angle === angle) ?? variants[0];
    if (!variant) return null;
    const definition = structuredClone(variant.definition);
    const wants: Record<string, Variant['wants'][string]> = {};
    // Those of a variant are always the same: an action on a block of the page before would find a new one.
    for (const block of pageOf(definition, 0).blocks) {
      const [role, id] = [variant.wants[block.id], newId()];
      if (role) wants[id] = role;
      block.id = id;
    }
    const made = settle({ ...variant, definition, wants });
    const missing = angle === variant.angle ? null : angle;
    if (!isOne) {
      changeTemplate(made, template.ref);
      // An automatic title would name the subject of the document.
      for (const block of pageOf(made, 0).blocks)
        if (block.type === 'text' && block.role === 'title' && shared.subject !== subject) {
          block.mode = 'locked';
          block.text = [{ kind: 'heading', align: 'left', runs: [{ text: made.title.text }] }];
        }
    }
    return {
      label: labels.create(clean(made.title.text), variant.angle, missing, !isOne),
      blocks: pageOf(made, 0).blocks.map(({ id }) => id),
      recipe: (draft) => {
        const { parameters, template, title, pages } = structuredClone(made);
        const { theme } = draft.parameters;
        if (isOne) Object.assign(draft, { parameters: { ...parameters, theme }, template, title });
        // The page keeps its name: the request that is in progress knows it by that.
        pageOf(draft, page).blocks = pageOf({ ...made, pages }, 0).blocks;
      },
    };
  },
  'set-template': ({ template: ref }) => {
    const template = templateOf(ref);
    if (!template) return null;
    return {
      label: say.set(say.template, template.name),
      blocks: [],
      recipe: (draft) => changeTemplate(draft, ref),
    };
  },
  'set-density': ({ density }) => ({
    label: say.set(say.density, say.densities[density]),
    blocks: [],
    recipe: pageRecipes.density(density),
  }),
  'set-theme': ({ theme: ref }, _, { settings }) => {
    // Of the list that the context offers, and that this application can draw.
    const skin = settings.skins.find(({ id, version }) => `${id}@${version}` === ref);
    if (!skin || !skinTheme(ref)) return null;
    return { label: say.chosen(skin.name), blocks: [], recipe: pageRecipes.theme(ref) };
  },
  'set-format': ({ format }) => ({
    label: say.set(say.format, texts.formats[format]),
    blocks: [],
    recipe: pageRecipes.format(format),
  }),
};
