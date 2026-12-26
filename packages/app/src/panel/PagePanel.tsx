import {
  changeTemplate,
  type Definition,
  type Density,
  densitySchema,
  type Entity,
  EVEN_GRID,
  FORMATS,
  type FormatId,
  formatIdSchema,
  GRID_TEMPLATE,
  gridOf,
  type PageTheme,
  rectOf,
  SKINS,
  slotIdSchema,
  type Template,
  templateIn,
  templatesFor,
  type Zoning,
} from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { type ReactNode, useId } from 'react';
import { EntityFields } from '../data/EntityFields.tsx';
import type { EditorActions } from '../editor/store.ts';
import { texts } from '../texts.ts';
import { skinTheme } from '../theme.ts';
import styles from './panel.module.css';

const say = texts.page;

/** A page in small, in the colours, the fonts and the panels of the skin. */
function Thumbnail({ theme }: { theme: PageTheme }): ReactNode {
  const { colors, fonts, panel, radius, strokes, titleWeight } = theme;
  const isSolid = panel === 'solid';
  const block = (x: number, width: number) => (
    <>
      {panel !== 'none' && <rect x={x} y="21" width={width} height="28" rx={radius} fill={colors.surface} />}
      <rect
        {...{ x, width }}
        y="21"
        height={isSolid ? 6 : strokes.accent * 2}
        fill={isSolid ? colors.primary : panel === 'none' ? colors.text : 'none'}
      />
    </>
  );
  return (
    <svg viewBox="0 0 80 54" aria-hidden="true" className={styles.thumbnail}>
      <rect width="80" height="54" fill={colors.background} />
      <text
        {...{ x: 5, y: 15, fontSize: 13, fontFamily: `'${fonts.title}'`, fontWeight: titleWeight }}
        fill={isSolid ? colors.primary : colors.text}
      >
        Titre
      </text>
      {block(5, 40)}
      {block(49, 26)}
      {[17, 12, 8, 14].map((height, i) => (
        <rect key={height} x={9 + 9 * i} y={46 - height} width="6" height={height} fill={theme.series[0]} />
      ))}
      {[16, 10, 13].map((width, i) => (
        <rect key={width} x="53" y={31 + 5 * i} width={width} height="2.5" fill={theme.series[1]} />
      ))}
    </svg>
  );
}

type Look = { template: Template; format: FormatId; density: Density };
type Option = Look & { value: string; name: string; note?: string };
/** Where the slots are, on a page in small. */
function Sketch({ template, format, density }: Look): ReactNode {
  const { width, height } = FORMATS[format];
  const grid = gridOf(format, density);
  const slots = template.slots(format);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className={styles.sketch}>
      {slotIdSchema.options.map((slot) => (
        <rect key={slot} {...rectOf(grid, slots[slot])} data-slot={slot} />
      ))}
    </svg>
  );
}
function Sketches({
  title,
  value,
  options,
  onChange,
}: {
  title: string;
  value: string;
  options: readonly Option[];
  onChange: (option: Option) => void;
}): ReactNode {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className={styles.sketches}>
      <h3 id={id} className={styles.label}>
        {title}
      </h3>
      {options.map((option) => (
        <label key={option.value} className={styles.choice}>
          <input
            type="radio"
            name={id}
            checked={option.value === value}
            aria-labelledby={`${id}-${option.value}`}
            aria-describedby={option.note && `${id}-${option.value}-note`}
            onChange={() => onChange(option)}
          />
          <Sketch {...option} />
          <span id={`${id}-${option.value}`} className={styles.name}>
            {option.name}
          </span>
          {option.note && (
            <span id={`${id}-${option.value}-note`} className={styles.note}>
              {option.note}
            </span>
          )}
        </label>
      ))}
    </div>
  );
}

/** What the choices of this panel do, here and for the assistant. */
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

/** The settings of the page, when no block is selected. */
export function PagePanel({
  definition,
  change,
  zonings,
  entities,
}: {
  definition: Definition;
  change: EditorActions['change'];
  zonings: readonly Zoning[];
  entities: DataClient['entities'];
}): ReactNode {
  const id = useId();
  const { theme: chosen, entity, format } = definition.parameters;
  const { ref, density } = definition.template;
  const look: Look = {
    template: templateIn(definition),
    format,
    density: density === 'auto' ? 'standard' : density,
  };
  const skins = SKINS.flatMap((skin) => {
    const theme = skinTheme(`${skin.id}@${skin.version}`);
    return theme ? [{ ...skin, theme }] : [];
  });
  return (
    <>
      {(zonings.length > 0 || entity) && (
        <EntityFields
          {...{ zonings, entities }}
          value={entity}
          onChange={(entity) => change(texts.entities.changed, pageRecipes.entity(entity ?? null))}
        />
      )}
      <Sketches
        title={say.template}
        value={ref}
        // The first grid is only for the pages that have it.
        options={[
          ...templatesFor(definition),
          EVEN_GRID,
          ...(ref === GRID_TEMPLATE.ref ? [GRID_TEMPLATE] : []),
        ].map((template) => ({
          ...{ ...look, template, value: template.ref, name: template.name },
          note: template.wants.length === 0 ? say.grid : say.templates[template.angle],
        }))}
        onChange={({ value, name }) =>
          change(say.set(say.template, name), (draft) => changeTemplate(draft, value))
        }
      />
      <p className={styles.note}>{say.templateHint}</p>
      <Sketches
        title={say.format}
        value={format}
        options={formatIdSchema.options.map((format) => ({
          ...{ ...look, format, value: format, name: texts.formats[format] },
        }))}
        onChange={({ format, name }) => change(say.set(say.format, name), pageRecipes.format(format))}
      />
      <Sketches
        title={say.density}
        value={density}
        options={(['auto', ...densitySchema.options] as const).map((value) => ({
          ...{ ...look, value, name: say.densities[value] },
          density: value === 'auto' ? 'standard' : value,
        }))}
        onChange={({ value, name }) =>
          change(say.set(say.density, name), pageRecipes.density(value as typeof density))
        }
      />
      <div role="radiogroup" aria-labelledby={id} className={styles.skins}>
        <h3 id={id} className={styles.label}>
          {say.skin}
        </h3>
        {chosen === 'default@1' && <p className={styles.note}>{say.firstSkin}</p>}
        {skins.map(({ name, base, theme }) => (
          // Native: the arrows go from one to the next, and choose it.
          <label key={theme.ref} className={styles.skin}>
            <input
              type="radio"
              name={id}
              aria-labelledby={`${id}-${theme.ref}`}
              aria-describedby={`${id}-${theme.ref}-look`}
              checked={theme.ref === chosen}
              onChange={() => change(say.chosen(name), pageRecipes.theme(theme.ref))}
            />
            <Thumbnail theme={theme} />
            <span id={`${id}-${theme.ref}`} className={styles.name}>
              {name}
            </span>
            <span id={`${id}-${theme.ref}-look`} className={styles.note}>
              {say.skins[base]}
            </span>
          </label>
        ))}
      </div>
    </>
  );
}
