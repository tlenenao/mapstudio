import { type Definition, type PageTheme, SKINS, type Zoning } from '@mapstudio/core';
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
  const { theme: chosen, entity } = definition.parameters;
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
          onChange={(entity) =>
            change(texts.entities.changed, (draft) => {
              draft.parameters.entity = entity ?? null;
            })
          }
        />
      )}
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
              onChange={() =>
                change(say.chosen(name), (draft) => {
                  draft.parameters.theme = theme.ref;
                })
              }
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
