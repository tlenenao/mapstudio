import {
  type AppSettings,
  availableCharts,
  type Block,
  type BlockOf,
  chartKindSchema,
  type Definition,
  loadedFigures,
  MAX_MAPS,
  missingCharts,
  type PageLayout,
  pageOf,
  prepareCharts,
  tableProblem,
} from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { countOf } from '../advanced/defaults.ts';
import { type DataBlock, isData } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { blockOf, nameOf } from '../editor/announce.ts';
import { addPage } from '../editor/pages.ts';
import { moveBlock, removeBlocks, roomFor } from '../editor/placement.ts';
import type { EditorStore } from '../editor/store.ts';
import { whenIdle } from '../idle.ts';
import type { MapSession } from '../map/open.ts';
import { loadMaps, type PageMaps } from '../map/useMaps.ts';
import { OnDemand } from '../OnDemand.tsx';
import type { BlockData, BlockProblem } from '../page/compose.ts';
import { pagesTexts } from '../texts/pages.ts';
import { texts } from '../texts.ts';
import { logoOf, ranked } from '../theme.ts';
import { canBeAuto, isAutoSources } from './automatic.ts';
import styles from './blocks.module.css';
import type { ChartSettings } from './ChartPanel.tsx';
import type { Edit } from './DataFields.tsx';
import { addSources, append, dataBlock, emptyText, hasAutoSources, insertData } from './data-blocks.ts';
import type { SpaceOf } from './FormFields.tsx';
import { type Insertion, InsertMenu } from './InsertMenu.tsx';
import type { ObjectKind } from './objects.ts';

// Written by the build: false without the SDK of the maps, which would only be a frame.
declare const WITH_MAPS: boolean;
const hasAllMaps = (definition: Definition, page: number) =>
  pageOf(definition, page).blocks.filter(({ type }) => type === 'map').length >= MAX_MAPS;
const DATA = ['kpi', 'chart'] as const;
const OBJECTS = ['pictogram', 'image', 'shape', 'qr'] as const;
const isObject = (type: string): type is ObjectKind => OBJECTS.some((kind) => kind === type);

const isObjectBlock = (block: Block | undefined): block is BlockOf<ObjectKind> =>
  block !== undefined && isObject(block.type);
// Of no use on a document of one page.
const LISTINGS = ['summary', 'method'] as const;

/** Data or a form of chart that did not come, and that another try may bring. */
export const mayWork = ({ kind, detail, isLasting }: BlockProblem) =>
  kind === 'partial' || kind === 'error' ? !isLasting : kind === 'chart' && detail === 'not-loaded';
/** A figure on the page without its source. One that is not there yet has nothing to cite. */
export const isUncited = ({ kind, detail }: BlockProblem) => kind === 'missing-source' && detail !== '';

// On demand: the lists and the fields weigh more than the page, which is shown first.
type Panel = typeof import('./BlockPanel.tsx') & { choices: ChartSettings['choices'] | null };
const loadPanel = async (): Promise<Panel> => ({ ...(await import('./BlockPanel.tsx')), choices: null });
const loadChoices = () => import('./choices.ts');
// With every form of chart, or the panel would change once shown. When a file does not come, the panel says so.
const loadChartPanel = async (): Promise<Panel> => {
  const forms = prepareCharts(chartKindSchema.options).catch(() => {});
  const [panel, choices, options] = await Promise.all([loadPanel(), loadChoices(), import('./options.ts')]);
  await forms;
  return { ...panel, choices: { ...choices, ...options } };
};
const loadObjects = () => import('./ObjectPanel.tsx');
// The tables typed on the page: their dialog, and the settings of the blocks that show them.
const loadTables = () => import('../import/TablePanel.tsx');
const loadPickerAndMaps = async () => {
  const [picker, maps] = await Promise.all([import('../map/MapPicker.tsx'), loadMaps()]);
  return { ...picker, ...maps };
};
const loadSettings = () => import('../map/MapSettings.tsx');
const loadAdvanced = () => import('../advanced/AdvancedPanel.tsx');
const loadPagePanel = () => import('../panel/PagePanel.tsx');

const loadArrange = () => import('../editor/ArrangeBar.tsx');

/** Beside the page, never over it: what to insert, the settings of the selected block, and what is wrong. */
export function SidePanel({
  store,
  settings: { indicators, timeZone, zonings, subjects, licences, defaultLicence },
  entities,
  versions,
  results,
  problems,
  session,
  maps,
  reopenable,
  mayRetry,
  onRetry,
  spaceOf,
  layout,
  announce,
  children,
}: {
  store: EditorStore;
  settings: Pick<
    AppSettings,
    'indicators' | 'timeZone' | 'zonings' | 'subjects' | 'licences' | 'defaultLicence'
  >;
  entities: DataClient['entities'];
  versions: ReadonlyMap<string, VersionState>;
  results: ReadonlyMap<string, BlockData>;
  problems: readonly BlockProblem[];
  // For the maps: without it, none can be inserted.
  session: MapSession | undefined;
  // Null until they are loaded.
  maps: PageMaps | null;
  // How many maps lack something that may come.
  reopenable: number;
  // Something else than the data did not come.
  mayRetry: boolean;
  onRetry: () => void;
  spaceOf: SpaceOf;
  // Of the page shown.
  layout: PageLayout | undefined;
  announce: (text: string) => void;
  // The warnings, before the buttons that solve them.
  children: ReactNode;
}): ReactNode {
  const definition = useStore(store, ({ history }) => history.definition);
  const readOnly = useStore(store, (state) => state.readOnly);
  // The settings are those of one block.
  const selected = useStore(store, ({ selection }) => (selection.length === 1 ? selection[0] : undefined));
  const count = useStore(store, ({ selection }) => selection.length);
  const editing = useStore(store, (state) => state.editing);
  const page = useStore(store, (state) => state.page);
  const side = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // Another object at each insertion. Not a ref: the effect of an earlier drawing, still to run, would read it, and give
  // the focus to a heading that goes away.
  const [inserted, setInserted] = useState<object | null>(null);
  // A new chart starts with a question, a map with its web map: asked until a block is selected. `into`: the block that
  // takes another web map.
  const [choosing, setChoosing] = useState<{
    type: 'chart' | 'map' | 'qr';
    selected: string | undefined;
    into?: string;
  } | null>(null);
  const isChoosing = choosing !== null && choosing.selected === selected && !readOnly;
  // Or it would be asked again once the first block is selected again.
  if (choosing !== null && choosing.selected !== selected) setChoosing(null);
  // Ready before the first block is selected, or the Tab key would find nothing after its heading. A failure is told then.
  // Without the forms of chart, which many pages never need.
  useEffect(() => void loadPanel().catch(() => {}), []);
  const [tries, setTries] = useState(0);
  const isAdvanced = useStore(store, (state) => state.isAdvanced);
  // What is set there is told even when it is closed. Without its file, only the number is missing.
  const [counter, setCounter] = useState<{ of: typeof countOf } | null>(null);
  useEffect(
    () =>
      whenIdle(() => {
        import('../advanced/defaults.ts').then(
          ({ countOf }) => setCounter({ of: countOf }),
          () => {},
        );
      }),
    [],
  );
  // The dialog of the tables. `edited`: one of the page.
  const [tables, setTables] = useState<{ edited: string | null } | null>(null);
  // Asked for: the text alternative of the block selected.
  const [describe, setDescribe] = useState(0);
  // The next step after an insertion is the first field of the new block.
  useEffect(() => {
    if (inserted) heading.current?.focus();
  }, [inserted]);

  // Read only, the settings go away: the focus that was in them, or in a list that they opened, stays beside.
  const hadFocus = useRef(false);
  useEffect(
    () =>
      store.subscribe((state, before) => {
        if (state.readOnly && !before.readOnly) hadFocus.current = document.activeElement !== document.body;
      }),
    [store],
  );
  useEffect(() => {
    if (readOnly && hadFocus.current && document.activeElement === document.body) side.current?.focus();
    hadFocus.current = false;
  }, [readOnly]);

  const { actions, announce: says } = texts.editor;
  const { families } = texts.blocks;
  const { change, select, edit: write } = store.getState();
  /** `recipe` adds the block that it is given the name of, to the page shown. */
  const add = useCallback(
    (recipe: (draft: Definition, id: string, page: number) => void) => {
      const id = crypto.randomUUID();
      try {
        change(actions.insert, (draft) => recipe(draft, id, store.getState().page));
      } catch {
        // Over a limit of the definition.
        announce(texts.blocks.notInserted);
        return false;
      }
      const block = blockOf(store.getState().history.definition, id);
      if (!block) return false;
      setChoosing(null);
      select([id]);
      // The next step after a text is to write it.
      if (block.type === 'text' && block.mode !== 'auto') {
        // Until the page is there to take it: on the button, a space would insert again.
        side.current?.focus();
        write(id);
      } else setInserted({});
      announce(says.inserted(nameOf(block)));
      return true;
    },
    [store, announce],
  );
  const insert = useCallback(
    (type: Insertion) => {
      if (type === 'chart' || type === 'map' || type === 'qr') {
        // Its heading takes the focus.
        setInserted({});
        setChoosing({ type, selected: store.getState().selection[0] });
        return;
      }
      if (type === 'page') {
        // Its button goes away: the next step is to insert something on the page.
        side.current?.focus();
        change(pagesTexts.actions.add, (draft) => addPage(draft, 0, crypto.randomUUID()));
        const { page, history } = store.getState();
        announce(pagesTexts.place(page + 1, history.definition.pages.length));
        return;
      }
      if (type === 'table') return setTables({ edited: null });
      const [indicator] = indicators;
      if (isObject(type)) {
        const { history, page: shown } = store.getState();
        const { definition } = history;
        loadObjects()
          .then(async ({ firstIcon, insertObject, objectBlock }) => {
            const icon = type === 'pictogram' ? await firstIcon(definition, indicators, subjects, shown) : '';
            add((draft, id, page) => insertObject(draft, objectBlock(type, id, { icon, url: '' }), page));
          })
          .catch(() => announce(texts.blocks.notLoaded));
        return;
      }
      add((draft, id, page) => {
        if (type === 'sources' && !hasAutoSources(draft, page)) addSources(draft, id, page);
        else if (type !== 'kpi') append(draft, emptyText(type, id), page);
        else if (indicator) insertData(draft, dataBlock(type, id, indicator), crypto.randomUUID(), page);
      });
    },
    [store, indicators, subjects, add, announce],
  );
  const isFull = hasAllMaps(definition, page);
  const hasPages = definition.pages.length > 1;
  const hasSummary = definition.pages.some(({ blocks }) =>
    blocks.some((block) => block.type === 'text' && block.role === 'summary'),
  );
  // Slow to render, and the same at each press of a key on the page.
  const menu = useMemo(
    () => (
      <InsertMenu
        groups={{
          [families.data]: [
            ...(indicators.length > 0 ? DATA : []),
            'table' as const,
            ...(session && WITH_MAPS ? (['map'] as const) : []),
          ],
          [families.written]: [
            ...(['title', 'subtitle', 'overline', 'standfirst', 'body'] as const),
            ...(indicators.length > 0 ? (['takeaways'] as const) : []),
            ...(['quote', 'note', 'sources'] as const),
            ...(hasPages ? LISTINGS : []),
          ],
          [families.pictures]: ['pictogram', 'image'],
          [families.shapes]: ['shape'],
          [families.codes]: ['qr'],
          [families.pages]: hasPages ? [] : ['page'],
        }}
        refused={[...(isFull ? (['map'] as const) : []), ...(hasSummary ? (['summary'] as const) : [])]}
        insert={insert}
      />
    ),
    [indicators, session, isFull, hasPages, hasSummary, insert],
  );
  const block = selected === undefined ? undefined : blockOf(definition, selected);
  const settings = counter?.of(definition, selected ?? null, page) ?? 0;
  const edit: Edit = useCallback(
    (recipe, field) => {
      const filterOf = ({ data }: DataBlock) => (data.from === 'catalogue' ? data.request.filter : null);
      let isUnfiltered = false;
      change(
        actions.edit,
        (draft) => {
          const target = blockOf(draft, selected ?? '');
          if (!isData(target)) return;
          const before = filterOf(target) !== null;
          recipe(target);
          isUnfiltered = before && filterOf(target) === null;
        },
        field && `block-${selected}-${field}`,
      );
      if (isUnfiltered) announce(texts.blocks.unfiltered);
    },
    [store, selected, announce],
  );
  // The button goes away once it has worked: the focus must not go with it.
  const retries = mayRetry || problems.some(mayWork);
  const reopens = !!maps && reopenable > 0;
  const solve = (action: () => void) => () => {
    side.current?.focus();
    action();
  };
  const retry = () => {
    heading.current?.focus();
    setTries(tries + 1);
  };
  const section = (key: string, title: string, settings: ReactNode) => (
    <section
      key={key}
      className={styles.panel}
      aria-labelledby="block-settings"
      data-tour={key === block?.id ? block.type : key}
    >
      <h2 id="block-settings" ref={heading} tabIndex={-1} className={styles.title}>
        {title}
      </h2>
      {settings}
    </section>
  );
  // What gives its colours to a chart: the skin, and the rank of its indicator.
  const lookOf = ({ id }: DataBlock) =>
    `${definition.parameters.theme} ${ranked(definition, results).get(id)?.rank}`;
  const panelOf = (block: DataBlock) =>
    section(
      block.id,
      texts.blocks[block.type],
      <OnDemand
        key={tries}
        load={block.type === 'kpi' ? loadPanel : loadChartPanel}
        notLoaded={texts.blocks.notLoaded}
      >
        {({ BlockPanel, choices }) => (
          <>
            {block.type === 'chart' && missingCharts().length > 0 && (
              <>
                <p role="alert">{texts.blocks.formsNotLoaded}</p>
                <Button
                  onPress={() => {
                    retry();
                    // The page may miss the same file.
                    onRetry();
                  }}
                >
                  {texts.blocks.reloadForms}
                </Button>
              </>
            )}
            <BlockPanel
              block={block}
              data={results.get(block.id) ?? null}
              indicators={indicators}
              versions={versions}
              timeZone={timeZone}
              zonings={zonings}
              entities={entities}
              pageEntity={definition.parameters.entity}
              edit={edit}
              chart={choices && { choices, page: definition.parameters, look: lookOf(block), spaceOf }}
              forms={
                availableCharts().length + Number(tableProblem() === null) + Number(loadedFigures() !== null)
              }
            />
          </>
        )}
      </OnDemand>,
    );
  const typedPanel = (block: DataBlock, table: string) =>
    section(
      block.id,
      texts.blocks[block.type],
      <OnDemand load={loadTables} notLoaded={texts.blocks.notLoaded}>
        {({ TypedPanel }) => (
          <TypedPanel
            {...{ block, definition, edit }}
            data={results.get(block.id) ?? null}
            onOpen={() => setTables({ edited: table })}
          />
        )}
      </OnDemand>,
    );
  const picker = () =>
    section(
      'question',
      texts.blocks.chart,
      <OnDemand load={loadChoices} notLoaded={texts.blocks.notLoaded}>
        {({ QuestionPicker, blockFor }) => (
          <QuestionPicker
            indicators={indicators}
            page={{ ...definition.parameters, zonings }}
            onChoose={(question, indicator) =>
              add((draft, id, page) => {
                const block = blockFor(question, id, indicator, { ...draft.parameters, zonings });
                if (block) insertData(draft, block, crypto.randomUUID(), page);
              })
            }
            onCancel={solve(() => setChoosing(null))}
          />
        )}
      </OnDemand>,
    );
  const mapPicker = (session: MapSession, into: string | undefined) =>
    section(
      'web-map',
      texts.blocks.map,
      <OnDemand load={loadPickerAndMaps} notLoaded={texts.blocks.mapsNotLoaded}>
        {({ MapPicker, mapBlock, pickMap }) => (
          <MapPicker
            session={session}
            onChoose={(webmap, title) => {
              if (into === undefined) {
                // An undo may have brought one back since the picker was opened.
                const { history, page: shown } = store.getState();
                if (hasAllMaps(history.definition, shown)) return announce(texts.blocks.fullOfMaps);
                return add((draft, id, page) => append(draft, mapBlock(id, webmap, title), page));
              }
              side.current?.focus();
              setChoosing(null);
              pickMap(store, into, webmap, title);
            }}
            onCancel={solve(() => setChoosing(null))}
          />
        )}
      </OnDemand>,
    );
  const mapPanel = (session: MapSession, block: BlockOf<'map'>) =>
    section(
      block.id,
      texts.blocks.map,
      maps ? (
        <OnDemand load={loadSettings} notLoaded={texts.blocks.mapsNotLoaded}>
          {({ MapSettings }) => (
            <MapSettings
              {...{ maps, session, store, block, announce }}
              onPick={() => {
                setInserted({});
                setChoosing({ type: 'map', selected, into: block.id });
              }}
            />
          )}
        </OnDemand>
      ) : (
        <p>{mayRetry ? '' : texts.loading}</p>
      ),
    );
  const objectPanel = (block: BlockOf<ObjectKind>, { auth, settings: { skins } }: MapSession) =>
    section(
      block.id,
      texts.blocks[block.type],
      <OnDemand load={loadObjects} notLoaded={texts.blocks.notLoaded}>
        {({ ObjectPanel }) => (
          <ObjectPanel {...{ store, block, auth, layout, describe }} logo={logoOf(skins)} />
        )}
      </OnDemand>,
    );
  const newQr = () =>
    section(
      'new-qr',
      texts.blocks.qr,
      <OnDemand load={loadObjects} notLoaded={texts.blocks.notLoaded}>
        {({ NewQr, insertObject, objectBlock }) => (
          <NewQr
            onAdd={(url) =>
              add((draft, id, page) => insertObject(draft, objectBlock('qr', id, { icon: '', url }), page))
            }
            onCancel={solve(() => setChoosing(null))}
          />
        )}
      </OnDemand>,
    );
  const pagePanel = () =>
    section(
      'page',
      texts.page.title,
      <OnDemand load={loadPagePanel} notLoaded={texts.page.notLoaded}>
        {({ PagePanel }) => <PagePanel {...{ definition, change, announce, zonings, entities, session }} />}
      </OnDemand>,
    );
  // The others are told with the number of their page.
  const here = problems.filter((problem) => (problem.page ?? 1) === page + 1);
  const undescribed = here.find(
    ({ block: id, kind }) => kind === 'missing-alt' && isObject(blockOf(definition, id)?.type ?? ''),
  );
  const lost = here.flatMap(({ block: id, kind }) =>
    kind === 'unplaced' ? (blockOf(definition, id) ?? []) : [],
  );
  const roomOf = lost.length > 0 ? roomFor(definition, page) : () => null;
  const lostOne = (block: Block) => {
    const name = nameOf(block);
    const slot = roomOf(block);
    return (
      <li key={block.id}>
        {name}{' '}
        {slot && (
          <Button
            aria-label={texts.blocks.placeOne(name)}
            onPress={solve(() =>
              change(actions.move, (draft) => moveBlock(draft, block.id, slot, Number.POSITIVE_INFINITY)),
            )}
          >
            {texts.blocks.place}
          </Button>
        )}{' '}
        <Button
          aria-label={texts.blocks.removeOne(name)}
          onPress={solve(() => change(actions.remove, (draft) => removeBlocks(draft, [block.id])))}
        >
          {texts.blocks.remove}
        </Button>
      </li>
    );
  };
  return (
    <aside ref={side} tabIndex={-1} className={styles.side} aria-label={texts.blocks.side} data-panel>
      {readOnly ? (
        <p>{says.readOnly}.</p>
      ) : (
        <>
          {menu}
          {isFull && <p>{texts.blocks.fullOfMaps}</p>}
          {hasPages && hasSummary && <p>{pagesTexts.oneSummary}</p>}
          {indicators.length === 0 && <p>{texts.blocks.noIndicator}</p>}
          {pageOf(definition, page).blocks.length === 0 && !isChoosing && <p>{texts.blocks.empty}</p>}
          {block?.type === 'text' && editing !== block.id && (
            <p data-tour={isAutoSources(block) ? undefined : 'text'}>
              {isAutoSources(block) ? texts.blocks.automatic : texts.blocks.write}
            </p>
          )}
          {block && canBeAuto(block) && block.mode !== 'auto' && (
            <Button
              onPress={solve(() => {
                write(null);
                change(actions.edit, (draft) => {
                  const target = blockOf(draft, block.id);
                  if (target?.type === 'text') Object.assign(target, { mode: 'auto', text: [] });
                });
              })}
            >
              {texts.blocks.toAutomatic}
            </Button>
          )}
        </>
      )}
      {children}
      {lost.length > 0 && !readOnly && (
        <section aria-labelledby="lost-blocks">
          <h2 id="lost-blocks" className={styles.title}>
            {texts.blocks.lost(lost.length)}
          </h2>
          <p>{texts.blocks.lostHint}</p>
          <ul className={styles.lost}>{lost.map(lostOne)}</ul>
        </section>
      )}
      {(retries || reopens) && (
        <Button
          onPress={solve(() => {
            if (retries) onRetry();
            if (reopens) void maps?.live.reopenFailed();
          })}
        >
          {texts.blocks.retry}
        </Button>
      )}
      {undescribed && !readOnly && (
        <Button
          onPress={() => {
            setChoosing(null);
            select([undescribed.block], true);
            setDescribe(describe + 1);
          }}
        >
          {texts.blocks.describe}
        </Button>
      )}
      {here.some(isUncited) && !hasAutoSources(definition, page) && !readOnly && (
        <Button
          onPress={solve(() =>
            change(actions.sources, (draft) => addSources(draft, crypto.randomUUID(), page)),
          )}
        >
          {texts.blocks.addSources}
        </Button>
      )}
      {isChoosing && choosing.type === 'chart' && picker()}
      {isChoosing && choosing.type === 'map' && session && mapPicker(session, choosing.into)}
      {isChoosing && choosing.type === 'qr' && newQr()}
      {!readOnly && !isChoosing && count === 0 && pagePanel()}
      {!readOnly &&
        !isChoosing &&
        count > 1 &&
        section(
          'many',
          texts.blocks.many(count),
          <OnDemand load={loadArrange} notLoaded={texts.blocks.notLoaded}>
            {({ ArrangeBar }) => (
              <ArrangeBar {...{ store, announce }} onLeave={() => side.current?.focus()} />
            )}
          </OnDemand>,
        )}
      {!readOnly &&
        !isChoosing &&
        isData(block) &&
        (block.data.from === 'table' ? typedPanel(block, block.data.table) : panelOf(block))}
      {tables && !readOnly && (
        <OnDemand load={loadTables} notLoaded={texts.blocks.notLoaded}>
          {({ ImportDialog, blockOfTable }) => (
            <ImportDialog
              store={store}
              edited={tables.edited}
              onAdd={(table, form) =>
                add((draft, id, page) => {
                  if (!draft.tables.some((one) => one.id === table.id)) draft.tables.push(table);
                  insertData(draft, blockOfTable(form, id, table), crypto.randomUUID(), page);
                })
              }
              onClose={() => setTables(null)}
            />
          )}
        </OnDemand>
      )}
      {!readOnly && !isChoosing && session && block?.type === 'map' && mapPanel(session, block)}
      {!readOnly && !isChoosing && session && isObjectBlock(block) && objectPanel(block, session)}
      {!readOnly && !isChoosing && (block || count === 0) && (
        <>
          <Button
            data-commands=""
            aria-expanded={isAdvanced}
            onPress={() => store.getState().setAdvanced(!isAdvanced)}
          >
            {texts.blocks.advanced}
            {settings > 0 && ` · ${settings}`}
          </Button>
          {isAdvanced && (
            <OnDemand load={loadAdvanced} notLoaded={texts.blocks.notLoaded}>
              {({ AdvancedPanel }) => (
                <AdvancedPanel
                  {...{ store, definition, page, layout, announce }}
                  block={block ?? null}
                  licences={{ licences, defaultLicence }}
                  known={{ versions, results }}
                  session={session ?? null}
                />
              )}
            </OnDemand>
          )}
        </>
      )}
    </aside>
  );
}
