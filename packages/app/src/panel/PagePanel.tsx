import {
  CHARTER_SKIN,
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
  OWN_SKIN,
  rectOf,
  SKINS,
  type Skin,
  slotIdSchema,
  TEMPLATES,
  type Template,
  templateIn,
  type Zoning,
} from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useId, useState } from 'react';
import { EntityFields } from '../data/EntityFields.tsx';
import type { EditorActions } from '../editor/store.ts';
import type { MapSession } from '../map/open.ts';
import { followSkin } from '../map/redraw.ts';
import { OnDemand } from '../OnDemand.tsx';
import { texts } from '../texts.ts';
import { learnSkins, pageThemeOf, skinOf, skinTheme } from '../theme.ts';
import styles from './panel.module.css';
import { Thumbnail } from './Thumbnail.tsx';

const say = texts.page;
const loadImport = () => import('../themes/ThemeImport.tsx');

/** The charter of the organisation, those of the application, the other ones, then those of the person. */
function skinsFor(session: MapSession | undefined, chosen: string): { skin: Skin; isOld: boolean }[] {
  const { skins = [], ownSkins = [] } = session?.settings ?? {};
  // The settings may have been read again.
  learnSkins([...skins, ...ownSkins]);
  const isCharter = ({ id }: Skin) => id === CHARTER_SKIN;
  const offered = [
    ...skins.filter(isCharter),
    ...SKINS,
    ...skins.filter((skin) => !isCharter(skin)),
    ...ownSkins,
  ];
  const all = offered.map((skin) => ({ skin, isOld: false }));
  const own = skinOf(chosen);
  // The one of the page is always there: an earlier version, or the skin of someone else.
  if (!own || offered.some(({ id, version }) => id === own.id && version === own.version)) return all;
  return [
    ...all,
    { skin: own, isOld: offered.some(({ id, version }) => id === own.id && version > own.version) },
  ];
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
    followSkin(draft, pageThemeOf(draft).theme);
  },
};

/** The settings of the page, when no block is selected. */
export function PagePanel({
  definition,
  change,
  zonings,
  entities,
  session,
}: {
  definition: Definition;
  change: EditorActions['change'];
  zonings: readonly Zoning[];
  entities: DataClient['entities'];
  /** Without it, only the skins of the application. */
  session?: MapSession | undefined;
}): ReactNode {
  const id = useId();
  const [isImporting, setImporting] = useState(false);
  const [, refresh] = useState(0);
  const { theme: chosen, entity, format } = definition.parameters;
  const { ref, density } = definition.template;
  const look: Look = {
    template: templateIn(definition),
    format,
    density: density === 'auto' ? 'standard' : density,
  };
  const skins = skinsFor(session, chosen).flatMap(({ skin, isOld }) => {
    const theme = skinTheme(`${skin.id}@${skin.version}`);
    const isImported = skin.id.startsWith(OWN_SKIN);
    return theme
      ? [{ ...skin, theme, note: isOld ? say.olderSkin : isImported ? say.importedSkin : '' }]
      : [];
  });
  const choose = (name: string, ref: string) => change(say.chosen(name), pageRecipes.theme(ref));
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
        options={[...TEMPLATES, EVEN_GRID, ...(ref === GRID_TEMPLATE.ref ? [GRID_TEMPLATE] : [])].map(
          (template) => ({
            ...{ ...look, template, value: template.ref, name: template.name },
            note: template.wants.length === 0 ? say.grid : say.templates[template.angle],
          }),
        )}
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
        {skins.map(({ name, base, theme, note }) => (
          // Native: the arrows go from one to the next, and choose it.
          <label key={theme.ref} className={styles.skin}>
            <input
              type="radio"
              name={id}
              aria-labelledby={`${id}-${theme.ref}`}
              aria-describedby={`${id}-${theme.ref}-look`}
              checked={theme.ref === chosen}
              onChange={() => choose(name, theme.ref)}
            />
            <Thumbnail theme={theme} />
            <span id={`${id}-${theme.ref}`} className={styles.name}>
              {name}
            </span>
            <span id={`${id}-${theme.ref}-look`} className={styles.note}>
              {note || say.skins[base]}
            </span>
          </label>
        ))}
      </div>
      {session && <Button onPress={() => setImporting(true)}>{say.importSkin}</Button>}
      {session && isImporting && (
        <OnDemand load={loadImport} notLoaded={say.notLoaded}>
          {({ ThemeImport }) => (
            <ThemeImport
              session={session}
              onImported={(skin) => {
                // The settings are read once: this list goes on with them.
                session.settings.ownSkins.push(skin);
                learnSkins([skin]);
                setImporting(false);
                choose(skin.name, `${skin.id}@${skin.version}`);
              }}
              onRemoved={(gone) => {
                const { settings } = session;
                settings.ownSkins = settings.ownSkins.filter(({ id }) => id !== gone);
                refresh((count) => count + 1);
              }}
              onClose={() => setImporting(false)}
            />
          )}
        </OnDemand>
      )}
    </>
  );
}
