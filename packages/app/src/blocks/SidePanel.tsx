import { type AppSettings, pageOf } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef } from 'react';
import { useStore } from 'zustand';
import { blockOf, nameOf } from '../editor/announce.ts';
import type { EditorStore } from '../editor/store.ts';
import type { BlockData, BlockProblem } from '../page/compose.ts';
import { texts } from '../texts.ts';
import styles from './blocks.module.css';
import { ChartPanel } from './ChartPanel.tsx';
import type { Edit } from './DataFields.tsx';
import { addSources, type DataBlock, dataBlock, insertData } from './data-blocks.ts';
import { InsertMenu } from './InsertMenu.tsx';
import { KpiPanel } from './KpiPanel.tsx';

/** Beside the page, never over it: what to insert, the settings of the selected block, and what is wrong. */
export function SidePanel({
  store,
  settings: { indicators },
  results,
  problems,
  onRetry,
  announce,
  children,
}: {
  store: EditorStore;
  settings: Pick<AppSettings, 'indicators'>;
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
  const side = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inserted = useRef(false);
  // The next step after an insertion is the first field of the new block.
  useEffect(() => {
    if (!inserted.current) return;
    inserted.current = false;
    heading.current?.focus();
  });

  const { actions, announce: says } = texts.editor;
  const { change, select } = store.getState();
  const insert = (type: DataBlock['type']) => {
    const [indicator] = indicators;
    if (!indicator) return;
    const block = dataBlock(type, crypto.randomUUID(), indicator);
    change(actions.insert, (draft) => insertData(draft, block, crypto.randomUUID()));
    select([block.id]);
    inserted.current = true;
    announce(says.inserted(nameOf(block)));
  };
  const block = selected === undefined ? undefined : blockOf(definition, selected);
  const edit: Edit = (recipe, field) =>
    change(
      actions.edit,
      (draft) => {
        const target = blockOf(draft, selected ?? '');
        if (target?.type === 'kpi' || target?.type === 'chart') recipe(target);
      },
      field && `block-${selected}-${field}`,
    );
  const has = (kind: BlockProblem['kind']) => problems.some((problem) => problem.kind === kind);
  // The button goes away once it has worked: the focus must not go with it.
  const solve = (action: () => void) => () => {
    side.current?.focus();
    action();
  };
  const panelOf = (block: DataBlock) => {
    const shared = { data: results.get(block.id) ?? null, indicators, edit };
    return (
      <section key={block.id} className={styles.panel} aria-labelledby="block-settings">
        <h2 id="block-settings" ref={heading} tabIndex={-1} className={styles.title}>
          {texts.blocks[block.type]}
        </h2>
        {block.type === 'kpi' ? (
          <KpiPanel block={block} {...shared} />
        ) : (
          <ChartPanel block={block} {...shared} />
        )}
      </section>
    );
  };
  return (
    <aside ref={side} tabIndex={-1} className={styles.side} aria-label={texts.blocks.side} data-panel>
      {readOnly ? (
        <p>{says.readOnly}.</p>
      ) : (
        <>
          <InsertMenu hasIndicators={indicators.length > 0} insert={insert} />
          {pageOf(definition).blocks.length === 0 && indicators.length > 0 && <p>{texts.blocks.empty}</p>}
        </>
      )}
      {children}
      {has('error') && <Button onPress={solve(onRetry)}>{texts.blocks.retry}</Button>}
      {has('missing-source') && !readOnly && (
        <Button
          onPress={solve(() => change(actions.sources, (draft) => addSources(draft, crypto.randomUUID())))}
        >
          {texts.blocks.addSources}
        </Button>
      )}
      {!readOnly && (block?.type === 'kpi' || block?.type === 'chart') && panelOf(block)}
    </aside>
  );
}
