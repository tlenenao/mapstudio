import type { Definition, Entity, FormatId } from '@mapstudio/core';

/** What the choices of the panel of the page do, there and for the assistant, which does not load it. */
export const pageRecipes = {
  entity: (entity: Entity | null) => (draft: Definition) => {
    draft.parameters.entity = entity;
  },
  format: (format: FormatId) => (draft: Definition) => {
    draft.parameters.format = format;
  },
  density: (density: Definition['template']['density']) => (draft: Definition) => {
    draft.template.density = density;
  },
  theme: (ref: string) => (draft: Definition) => {
    draft.parameters.theme = ref;
  },
};
