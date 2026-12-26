import type { Definition, Entity, FormatId } from '@mapstudio/core';
import { keepGroups } from '../editor/placement.ts';
import { followSkin } from '../map/redraw.ts';
import { pageThemeOf } from '../theme.ts';

/** What the choices of the panel of the page do, there and for the assistant, which does not load it. */
export const pageRecipes = {
  entity: (entity: Entity | null) => (draft: Definition) => {
    draft.parameters.entity = entity;
  },
  format: (format: FormatId) => (draft: Definition) => {
    draft.parameters.format = format;
    keepGroups(draft);
  },
  density: (density: Definition['template']['density']) => (draft: Definition) => {
    draft.template.density = density;
  },
  every: (every: Definition['refresh']['every']) => (draft: Definition) => {
    draft.refresh.every = every;
  },
  theme: (ref: string) => (draft: Definition) => {
    draft.parameters.theme = ref;
    followSkin(draft, pageThemeOf(draft).theme);
  },
};
