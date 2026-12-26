import {
  checkPage,
  type DataResult,
  type Definition,
  type Finding,
  prepareBlocks,
  templateIn,
} from '@mapstudio/core';
import { type ReactNode, useEffect, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { useBlockData, useVersions } from '../data/useBlockData.ts';
import { createEditorStore } from '../editor/store.ts';
import { useComposition } from '../page/useComposition.ts';
import styles from './models.module.css';

/**
 * Draws every page out of sight, and tells what would stop it. `definition`: the same one for its life. A map is only its
 * frame here, as in `versions/PagePreview.tsx`.
 */
export default function Check({
  id,
  definition,
  data,
  onChecked,
}: {
  /** The infographic that shows its images. */
  id: string;
  definition: Definition;
  data: DataSession;
  /** Null: it could not be drawn. Must stay the same function. */
  onChecked: (blocking: Finding[] | null) => void;
}): ReactNode {
  const [now] = useState(() => new Date().toISOString());
  const [store] = useState(() => {
    prepareBlocks(definition.pages.flatMap(({ blocks }) => blocks)).catch(() => {});
    // Never changed: nothing is saved from here.
    return createEditorStore(definition, {
      ...{ now: () => now, newId: () => '', author: { kind: 'person', name: '' }, onChange: () => {} },
    });
  });
  const [metadata] = useState({ author: '', date: now, revision: 1 });
  const results = useBlockData(data, definition);
  const isLoading = [...results.values()].some(({ status }) => status === 'loading');
  const { host, composition, failed } = useComposition({
    images: { auth: data.auth, definition: id },
    ...{ store, settings: data.settings, entities: data.data.entities, metadata, saved: null },
    ...{ versions: useVersions(data, definition), results },
  });
  useEffect(() => {
    if (failed) onChecked(null);
    // Objects that still load would only be missing, but a text takes its place with its data.
    if (!composition || isLoading || composition.isWaiting) return;
    if (composition.problems.some(({ kind }) => kind === 'loading')) return;
    const { document, layouts } = composition;
    const shown = [...results].flatMap(([block, one]): [string, DataResult][] =>
      one.status === 'ready' ? [[block, one.loaded.result]] : [],
    );
    const found = layouts.flatMap((layout, page) =>
      checkPage({
        ...{ definition: composition.definition, document, page, layout, template: templateIn(definition) },
        ...{ results: new Map(shown), images: new Map() },
      }),
    );
    onChecked(found.filter(({ level }) => level === 'blocking'));
  }, [composition, failed, isLoading, results, definition, onChecked]);
  return <div ref={host} className={styles.host} aria-hidden="true" />;
}
