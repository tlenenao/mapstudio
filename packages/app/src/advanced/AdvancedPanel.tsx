import {
  type AppSettings,
  type Block,
  type BlockOf,
  COLUMNS,
  type Definition,
  FORMATS,
  type FormatId,
  type Grid,
  type Page,
  type PageLayout,
  pageOf,
} from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { Fragment, type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { type DataBlock, isData } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import { blockOf, nameOf } from '../editor/announce.ts';
import { PlacementFields } from '../editor/PlacementFields.tsx';
import type { EditorStore } from '../editor/store.ts';
import { Committed, NumberField } from '../map/Committed.tsx';
import { OnDemand } from '../OnDemand.tsx';
import { advancedTexts as say } from '../texts/advanced.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { texts } from '../texts.ts';
import styles from './advanced.module.css';
import type { Known } from './data/FilterFields.tsx';
import { advancedPaths, resetTab, type Tab, tabsOf } from './defaults.ts';

type Licences = Pick<AppSettings, 'licences' | 'defaultLicence'>;
export type Change = (label: string, recipe: (draft: Definition) => void) => void;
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

const loadLayers = () => import('../editor/LayersPanel.tsx');
const loadChart = () => import('./ChartTab.tsx');
const loadData = () => import('./data/FilterFields.tsx');
const loadOwn = () => import('./data/OwnMeasure.tsx');

// A cell that is thinner holds nothing.
const MIN_CELL = 3;
function GridFields({
  own,
  shown,
  format,
  onChange,
}: {
  own: Page['grid'];
  // Of the density of the page, unless it has its own.
  shown: Grid;
  format: FormatId;
  onChange: (grid: NonNullable<Page['grid']>) => void;
}): ReactNode {
  const tenth = (value: number) => Math.round(value * 10) / 10;
  const now = own ?? { margin: tenth(shown.margin), gutter: tenth(shown.gutter) };
  const { width, height } = FORMATS[format];
  const least = (left: (size: number, cells: number) => number) =>
    Math.min(left(width, COLUMNS), left(height, shown.rows));
  const most = {
    margin: least((size, cells) => (size - (cells - 1) * now.gutter - cells * MIN_CELL) / 2),
    gutter: least((size, cells) => (size - 2 * now.margin - cells * MIN_CELL) / (cells - 1)),
  };
  const field = (key: 'margin' | 'gutter', min: number, max: number) => (
    <NumberField
      label={say.grid[key]}
      value={now[key]}
      min={min}
      max={Math.floor(Math.min(max, most[key]))}
      onCommit={(value) => onChange({ ...now, [key]: value })}
    />
  );
  return (
    <>
      {field('margin', 5, 30)}
      {field('gutter', 1, 10)}
      <p>{say.grid.hint}</p>
    </>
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

type PanelProps = {
  store: EditorStore;
  /** Null: the page. */
  block: Block | null;
  definition: Definition;
  /** The rank of the one shown. */
  page: number;
  licences: Licences;
  layout: PageLayout | undefined;
  known: Known;
  session: Pick<DataSession, 'settings' | 'data'> | null;
  announce: (text: string) => void;
};
/** What this mode adds to the settings of the simple one, tab by tab. */
function Settings({
  store,
  block,
  definition,
  page,
  licences,
  layout,
  known,
  session,
  announce,
}: PanelProps): ReactNode {
  const id = useId();
  const tabs = tabsOf(block);
  const [asked, setAsked] = useState<Tab | null>(null);
  // The form of a chart may have changed since.
  const tab = asked && tabs.includes(asked) ? asked : (tabs[0] as Tab);
  // Of the fields: a new one forgets what was typed and refused.
  const [round, setRound] = useState(0);
  const target = block?.id ?? null;
  const isOwn = isData(block ?? undefined) && (block as DataBlock).data.from === 'own';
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
    setRound(round + 1);
    if (advancedPaths(definition, tab, target, page).length === 0) return announce(say.nothing(name));
    change(say.resetOf(name), (draft) => resetTab(draft, tab, target, page));
    announce(say.isReset(name));
  };
  return (
    <>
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
        <Fragment key={round}>
          {tab === 'layout' && block && (
            <PlacementFields {...{ store, block, definition, layout, announce }} />
          )}
          {tab === 'map' && block?.type === 'map' && <MapTab {...{ block, definition, change }} />}
          {tab === 'layout' && !block && layout && (
            <GridFields
              own={pageOf(definition, page).grid}
              shown={layout.grid}
              format={definition.parameters.format}
              onChange={(grid) =>
                change(say.steps.grid, (draft) => {
                  pageOf(draft, page).grid = grid;
                })
              }
            />
          )}
          {tab === 'data' && isData(block ?? undefined) && (
            <>
              {!isOwn && session && (
                <OnDemand load={loadData} notLoaded={texts.blocks.notLoaded}>
                  {({ DataTab }) => (
                    <DataTab
                      {...{ block: block as DataBlock, known, session, definition, change, announce }}
                    />
                  )}
                </OnDemand>
              )}
              {session && (
                <OnDemand load={loadOwn} notLoaded={texts.blocks.notLoaded}>
                  {({ OwnMeasure }) => (
                    <OwnMeasure {...{ block: block as DataBlock, session, change, announce }} />
                  )}
                </OnDemand>
              )}
            </>
          )}
          {tab === 'chart' && block?.type === 'chart' && (
            <OnDemand load={loadChart} notLoaded={texts.blocks.notLoaded}>
              {({ ChartTab }) => <ChartTab {...{ block, change }} />}
            </OnDemand>
          )}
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
        </Fragment>
        {/* « Remettre dans la grille » does it for a block, and the choice of an indicator for its own statistic. */}
        {!(tab === 'layout' && block) && !(tab === 'data' && isOwn) && (
          <Button onPress={reset}>{say.reset}</Button>
        )}
      </div>
    </>
  );
}

/** Under the settings of the simple mode, which stay as they are. The list of the blocks stays from one to another. */
export function AdvancedPanel(props: PanelProps): ReactNode {
  const { store, block, definition, page, layout, announce } = props;
  const target = block?.id;
  return (
    <section
      className={styles.panel}
      aria-label={say.title}
      onKeyDown={(event) => {
        // A list that is open is elsewhere in the document, and closes by itself.
        if (event.key !== 'Escape' || !target || !event.currentTarget.contains(event.target as Node)) return;
        document.querySelector<HTMLElement>(`[data-frame="${CSS.escape(target)}"]`)?.focus();
      }}
    >
      <Settings key={target ?? `page-${page}`} {...props} />
      <OnDemand load={loadLayers} notLoaded={texts.blocks.notLoaded}>
        {({ LayersPanel }) => <LayersPanel {...{ store, definition, page, layout, announce }} />}
      </OnDemand>
    </section>
  );
}
