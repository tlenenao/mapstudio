import type { AppSettings, Block, BlockOf, Definition, PageLayout } from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { blockOf, nameOf } from '../editor/announce.ts';
import { PlacementFields } from '../editor/PlacementFields.tsx';
import type { EditorStore } from '../editor/store.ts';
import { IconPicker } from '../icons/IconPicker.tsx';
import { Committed, NumberField } from '../map/Committed.tsx';
import { advancedTexts as say } from '../texts/advanced.ts';
import { panelTexts } from '../texts/map-panel.ts';
import styles from './advanced.module.css';
import { advancedPaths, resetTab, type Tab, tabsOf } from './defaults.ts';

type Licences = Pick<AppSettings, 'licences' | 'defaultLicence'>;
type Change = (label: string, recipe: (draft: Definition) => void) => void;
const NONE = 'none:';
const MAX_NOTE = 500;

function MapTab({
  block,
  definition,
  change,
}: {
  block: BlockOf<'map'>;
  definition: Definition;
  change: Change;
}): ReactNode {
  const { id, link, decor } = block;
  const edit = (label: string, recipe: (target: BlockOf<'map'>) => void) =>
    change(label, (draft) => {
      const target = blockOf(draft, id);
      if (target?.type === 'map') recipe(target);
    });
  const maps =
    definition.pages
      .find(({ blocks }) => blocks.some((one) => one.id === id))
      ?.blocks.flatMap((one) => (one.type === 'map' && one.id !== id ? [one] : [])) ?? [];
  // Never a chain: each map is linked to one that stands by itself.
  const others = maps.filter((one) => !one.link);
  const isLinked = maps.some((one) => one.link?.block === id);
  const first = others[0]?.id;
  return (
    <>
      <NumberField
        label={say.map.rotation}
        value={block.rotation}
        min={-180}
        max={180}
        onCommit={(rotation) =>
          edit(say.steps.rotation, (target) => {
            target.rotation = rotation;
          })
        }
      />
      <p>{say.map.turned}</p>
      <fieldset className={styles.group}>
        <legend>{say.map.decor}</legend>
        {(['scaleBar', 'north', 'locator'] as const).map((key) => (
          <label key={key} className={styles.choice}>
            <input
              type="checkbox"
              checked={decor[key]}
              onChange={({ target: { checked } }) =>
                edit(say.steps.decor, (target) => {
                  target.decor[key] = checked;
                })
              }
            />
            {say.map[key]}
          </label>
        ))}
        <p>{say.map.locatorHint}</p>
      </fieldset>
      {isLinked ? (
        <p>{say.map.isLinked}</p>
      ) : first === undefined && !link ? (
        <p>{say.map.noOther}</p>
      ) : (
        <>
          <Select
            label={say.map.link}
            value={link?.as ?? 'none'}
            options={(['none', 'same', 'inset'] as const).map((value) => ({
              value,
              label: say.map.links[value],
            }))}
            onChange={(as) =>
              edit(say.steps.link, (target) => {
                const to = target.link?.block ?? first;
                target.link = as === 'none' || !to ? null : { block: to, as };
              })
            }
          />
          {link && (
            <Select
              label={say.map.linkTo}
              value={link.block}
              options={others.map((one) => ({ value: one.id, label: nameOf(one) }))}
              onChange={(to) =>
                edit(say.steps.link, (target) => {
                  if (target.link) target.link.block = to;
                })
              }
            />
          )}
        </>
      )}
    </>
  );
}

function ChartTab({ block, change }: { block: BlockOf<'chart'>; change: Change }): ReactNode {
  const id = useId();
  return (
    <section aria-labelledby={id} className={styles.group}>
      <h3 id={id}>{say.icon.title}</h3>
      {block.options.icon === null && <p>{say.icon.none}</p>}
      <IconPicker
        value={block.options.icon ?? ''}
        onChange={(icon) =>
          change(say.steps.icon, (draft) => {
            const target = blockOf(draft, block.id);
            if (target?.type === 'chart') target.options.icon = icon;
          })
        }
      />
    </section>
  );
}

function MentionsTab({
  definition: {
    mentions: { licence, note },
  },
  licences: { licences, defaultLicence },
  change,
}: {
  definition: Definition;
  licences: Licences;
  change: Change;
}): ReactNode {
  const isGone = licence !== null && licence !== 'default' && !licences.some(({ id }) => id === licence);
  return (
    <>
      <Select
        label={say.mentions.licence}
        value={licence ?? NONE}
        options={[
          {
            value: 'default',
            label: say.mentions.usual(licences.find(({ id }) => id === defaultLicence)?.name),
          },
          { value: NONE, label: say.mentions.none },
          ...licences.map(({ id, name }) => ({ value: id, label: name })),
          ...(isGone ? [{ value: licence, label: say.mentions.gone(licence) }] : []),
        ]}
        onChange={(next) =>
          change(say.steps.mentions, ({ mentions }) => {
            mentions.licence = next === NONE ? null : next;
          })
        }
      />
      <Committed
        label={say.mentions.note}
        value={note ?? ''}
        description={say.mentions.noteHint}
        check={(text) => (text.length > MAX_NOTE ? panelTexts.tooLong(MAX_NOTE) : null)}
        onCommit={(text) =>
          change(say.steps.mentions, ({ mentions }) => {
            mentions.note = text.trim() || null;
          })
        }
      />
    </>
  );
}

/** Under the settings of the simple mode, which stay as they are: all that this mode adds, tab by tab. */
export function AdvancedPanel({
  store,
  block,
  definition,
  licences,
  layout,
  announce,
}: {
  store: EditorStore;
  /** Null: the page. */
  block: Block | null;
  definition: Definition;
  licences: Licences;
  layout: PageLayout | undefined;
  announce: (text: string) => void;
}): ReactNode {
  const id = useId();
  const tabs = tabsOf(block);
  const [asked, setAsked] = useState<Tab | null>(null);
  // The form of a chart may have changed since.
  const tab = asked && tabs.includes(asked) ? asked : (tabs[0] as Tab);
  const target = block?.id ?? null;
  const { change } = store.getState();
  const name = say.tabs[tab];
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const rank = tabs.indexOf(tab);
    const { length } = tabs;
    const to = new Map([
      ['ArrowRight', (rank + 1) % length],
      ['ArrowLeft', (rank + length - 1) % length],
      ['Home', 0],
      ['End', length - 1],
    ]).get(event.key);
    if (to === undefined) return;
    event.preventDefault();
    setAsked(tabs[to] as Tab);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  const reset = () => {
    if (advancedPaths(definition, tab, target).length === 0) return announce(say.nothing(name));
    change(say.resetOf(name), (draft) => resetTab(draft, tab, target));
    announce(say.isReset(name));
  };
  return (
    <section
      className={styles.panel}
      aria-label={say.title}
      onKeyDown={(event) => {
        // A list that is open is elsewhere in the document, and closes by itself.
        if (event.key !== 'Escape' || target === null || !event.currentTarget.contains(event.target as Node))
          return;
        document.querySelector<HTMLElement>(`[data-frame="${CSS.escape(target)}"]`)?.focus();
      }}
    >
      {tabs.length > 1 && (
        <div role="tablist" aria-label={say.title} className={styles.tabs} onKeyDown={move}>
          {tabs.map((one) => (
            <button
              key={one}
              type="button"
              role="tab"
              id={`${id}-${one}`}
              aria-selected={one === tab}
              aria-controls={`${id}-panel`}
              tabIndex={one === tab ? 0 : -1}
              onClick={() => setAsked(one)}
            >
              {say.tabs[one]}
            </button>
          ))}
        </div>
      )}
      <div
        id={`${id}-panel`}
        className={styles.panel}
        {...(tabs.length > 1 && { role: 'tabpanel', 'aria-labelledby': `${id}-${tab}` })}
      >
        {tab === 'layout' && block && <PlacementFields {...{ store, block, definition, layout, announce }} />}
        {tab === 'map' && block?.type === 'map' && <MapTab {...{ block, definition, change }} />}
        {tab === 'chart' && block?.type === 'chart' && <ChartTab {...{ block, change }} />}
        {tab === 'text' && <MentionsTab {...{ definition, licences, change }} />}
        {tab === 'export' && (
          <>
            <NumberField
              label={say.bleed}
              value={definition.export.bleed}
              min={0}
              max={10}
              onCommit={(bleed) =>
                change(say.steps.bleed, (draft) => {
                  draft.export.bleed = bleed;
                })
              }
            />
            <p>{say.bleedHint}</p>
          </>
        )}
        {/* « Remettre dans la grille » does it for a block. */}
        {!(tab === 'layout' && block) && <Button onPress={reset}>{say.reset}</Button>}
      </div>
    </section>
  );
}
