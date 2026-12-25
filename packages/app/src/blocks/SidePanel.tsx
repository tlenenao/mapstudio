import {
  type AppSettings,
  availableCharts,
  chartKindSchema,
  missingCharts,
  pageOf,
  prepareCharts,
} from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { VersionState } from '../data/useBlockData.ts';
import { blockOf, nameOf } from '../editor/announce.ts';
import type { EditorStore } from '../editor/store.ts';
import type { BlockData, BlockProblem } from '../page/compose.ts';
import { useAnswer } from '../SignedIn.tsx';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import type { Edit } from './DataFields.tsx';
import {
  addSources,
  append,
  type DataBlock,
  dataBlock,
  emptyText,
  hasAutoSources,
  insertData,
  isAutoSources,
} from './data-blocks.ts';
import { type Insertion, InsertMenu } from './InsertMenu.tsx';

const DATA = ['kpi', 'chart'] as const;
const WRITTEN = ['title', 'subtitle', 'body'] as const;

/** Data or a form of chart that did not come, and that another try may bring: these would fail the same way. */
const LASTING: readonly string[] = [texts.data.unknownIndicator, texts.data.typedTable];
export const mayWork = ({ kind, detail }: BlockProblem) =>
  kind === 'error' ? !LASTING.includes(detail) : kind === 'chart' && detail === 'not-loaded';
/** A figure on the page without its source. One that is not there yet has nothing to cite. */
export const isUncited = ({ kind, detail }: BlockProblem) => kind === 'missing-source' && detail !== '';

// On demand: the lists and the fields weigh more than the page, which is shown first.
const loadPanel = () => import('./BlockPanel.tsx');
// With every form of chart, or the panel would change once shown. When a file does not come, the panel says so.
const loadChartPanel = async () => {
  const forms = prepareCharts(chartKindSchema.options).catch(() => {});
  const panel = await loadPanel();
  await forms;
  return panel;
};
const loadPagePanel = () => import('../panel/PagePanel.tsx');
function OnDemand<T>({
  load,
  notLoaded,
  retry,
  children,
}: {
  load: () => Promise<T>;
  notLoaded: string;
  retry: () => void;
  children: (loaded: T) => ReactNode;
}) {
  const loaded = useAnswer(load);
  if (loaded === 'waiting') return <p role="status">{texts.loading}</p>;
  if (!loaded.failed) return children(loaded.value);
  return (
    <>
      <p role="alert">{notLoaded}</p>
      <Button onPress={retry}>{texts.blocks.retry}</Button>
    </>
  );
}

/** Beside the page, never over it: what to insert, the settings of the selected block, and what is wrong. */
export function SidePanel({
  store,
  settings: { indicators, timeZone },
  versions,
  results,
  problems,
  onRetry,
  announce,
  children,
}: {
  store: EditorStore;
  settings: Pick<AppSettings, 'indicators' | 'timeZone'>;
  versions: ReadonlyMap<string, VersionState>;
  results: ReadonlyMap<string, BlockData>;
  problems: readonly BlockProblem[];
  onRetry: () => void;
  announce: (text: string) => void;
  // The warnings, before the buttons that solve them.
  children: ReactNode;
}): ReactNode {
  const definition = useStore(store, ({ history }) => history.definition);
  const readOnly = useStore(store, (state) => state.readOnly);
  const selected = useStore(store, ({ selection }) => selection[0]);
  const editing = useStore(store, (state) => state.editing);
  const side = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inserted = useRef(false);
  // Ready before the first block is selected, or the Tab key would find nothing after its heading. A failure is told then.
  // Without the forms of chart, which many pages never need.
  useEffect(() => void loadPanel().catch(() => {}), []);
  const [tries, setTries] = useState(0);
  // The next step after an insertion is the first field of the new block.
  useEffect(() => {
    if (!inserted.current) return;
    inserted.current = false;
    heading.current?.focus();
  });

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
  const { change, select, edit: write } = store.getState();
  const insert = useCallback(
    (type: Insertion) => {
      const id = crypto.randomUUID();
      const [indicator] = indicators;
      try {
        change(actions.insert, (draft) => {
          if (type !== 'kpi' && type !== 'chart') append(draft, emptyText(type, id));
          else if (indicator) insertData(draft, dataBlock(type, id, indicator), crypto.randomUUID());
        });
      } catch {
        // Over a limit of the definition.
        announce(texts.blocks.notInserted);
        return;
      }
      select([id]);
      const block = blockOf(store.getState().history.definition, id);
      if (!block) return;
      // The next step after a text is to write it.
      if (block.type === 'text') {
        // Until the page is there to take it: on the button, a space would insert again.
        side.current?.focus();
        write(id);
      } else inserted.current = true;
      announce(says.inserted(nameOf(block)));
    },
    [store, indicators, announce],
  );
  // Slow to render, and the same at each press of a key on the page.
  const menu = useMemo(
    () => <InsertMenu types={indicators.length > 0 ? [...DATA, ...WRITTEN] : WRITTEN} insert={insert} />,
    [indicators, insert],
  );
  const block = selected === undefined ? undefined : blockOf(definition, selected);
  const edit: Edit = useCallback(
    (recipe, field) =>
      change(
        actions.edit,
        (draft) => {
          const target = blockOf(draft, selected ?? '');
          if (target?.type === 'kpi' || target?.type === 'chart') recipe(target);
        },
        field && `block-${selected}-${field}`,
      ),
    [store, selected],
  );
  // The button goes away once it has worked: the focus must not go with it.
  const solve = (action: () => void) => () => {
    side.current?.focus();
    action();
  };
  const retry = () => {
    heading.current?.focus();
    setTries(tries + 1);
  };
  const section = (key: string, title: string, settings: ReactNode) => (
    <section key={key} className={styles.panel} aria-labelledby="block-settings">
      <h2 id="block-settings" ref={heading} tabIndex={-1} className={styles.title}>
        {title}
      </h2>
      {settings}
    </section>
  );
  const panelOf = (block: DataBlock) =>
    section(
      block.id,
      texts.blocks[block.type],
      <OnDemand
        key={tries}
        load={block.type === 'chart' ? loadChartPanel : loadPanel}
        notLoaded={texts.blocks.notLoaded}
        retry={retry}
      >
        {({ BlockPanel }) => (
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
              edit={edit}
              forms={availableCharts().length}
            />
          </>
        )}
      </OnDemand>,
    );
  const pagePanel = () =>
    section(
      'page',
      texts.page.title,
      <OnDemand key={tries} load={loadPagePanel} notLoaded={texts.page.notLoaded} retry={retry}>
        {({ PagePanel }) => <PagePanel definition={definition} change={change} />}
      </OnDemand>,
    );
  return (
    <aside ref={side} tabIndex={-1} className={styles.side} aria-label={texts.blocks.side} data-panel>
      {readOnly ? (
        <p>{says.readOnly}.</p>
      ) : (
        <>
          {menu}
          {indicators.length === 0 && <p>{texts.blocks.noIndicator}</p>}
          {pageOf(definition).blocks.length === 0 && <p>{texts.blocks.empty}</p>}
          {block?.type === 'text' && editing !== block.id && (
            <p>{isAutoSources(block) ? texts.blocks.automatic : texts.blocks.write}</p>
          )}
        </>
      )}
      {children}
      {problems.some(mayWork) && <Button onPress={solve(onRetry)}>{texts.blocks.retry}</Button>}
      {problems.some(isUncited) && !hasAutoSources(definition) && !readOnly && (
        <Button
          onPress={solve(() => change(actions.sources, (draft) => addSources(draft, crypto.randomUUID())))}
        >
          {texts.blocks.addSources}
        </Button>
      )}
      {!readOnly && !block && pagePanel()}
      {!readOnly && (block?.type === 'kpi' || block?.type === 'chart') && panelOf(block)}
    </aside>
  );
}
