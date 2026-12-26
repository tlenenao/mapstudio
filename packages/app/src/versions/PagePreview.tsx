import { convert, type DefinitionRecord, FORMATS, prepareBlocks } from '@mapstudio/core';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { useBlockData, useVersions } from '../data/useBlockData.ts';
import { createEditorStore } from '../editor/store.ts';
import { PageView } from '../page/PageView.tsx';
import { useComposition } from '../page/useComposition.ts';
import { texts } from '../texts/versions.ts';
import { texts as shared } from '../texts.ts';
import styles from './versions.module.css';

/**
 * The pages, one under the other, as the editor shows them, with the data of now, as wide as their place. `record`: the same one for its life.
 * ponytail: a map is only its frame, and the panel says so. With those of the editor, there would be up to six live
 * ones, for two that ADR-71 allows.
 */
export function PagePreview({
  label,
  record: { id, definition, layout, updatedAt, revision },
  data,
}: {
  label: string;
  record: DefinitionRecord;
  data: DataSession;
}): ReactNode {
  const [store] = useState(() => {
    prepareBlocks(definition.pages.flatMap(({ blocks }) => blocks)).catch(() => {});
    const now = () => updatedAt;
    // Never changed: nothing is saved from here.
    return createEditorStore(definition, {
      ...{ now, newId: () => '', author: { kind: 'person', name: '' }, onChange: () => {} },
    });
  });
  const [metadata] = useState({ author: '', date: updatedAt, revision });
  const { host, composition, failed } = useComposition({
    images: { auth: data.auth, definition: id },
    ...{ store, settings: data.settings, entities: data.data.entities, metadata, saved: layout },
    ...{ versions: useVersions(data, definition), results: useBlockData(data, definition) },
  });

  const sheet = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const format = FORMATS[definition.parameters.format];
  const [width, height] = [convert(format.width, 'mm', 'px'), convert(format.height, 'mm', 'px')];
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setScale((entry?.contentRect.width ?? 0) / width));
    observer.observe(sheet.current as HTMLDivElement);
    return () => observer.disconnect();
  }, [width]);
  return (
    <figure aria-label={label}>
      <figcaption>{label}</figcaption>
      {definition.pages.map(({ id }, i) => {
        const page = composition?.document.pages[i];
        return (
          <div
            key={id}
            // All as wide.
            ref={i === 0 ? sheet : undefined}
            className={styles.sheet}
            style={{ aspectRatio: `${width} / ${height}` }}
          >
            {page ? (
              <div className={styles.scaled} style={{ transform: `scale(${scale})` }}>
                <PageView page={page} document={composition.document} edges="trim" />
              </div>
            ) : (
              i === 0 && <p>{failed ? texts.notDrawn : shared.loading}</p>
            )}
          </div>
        );
      })}
      <div ref={host} className={styles.host} aria-hidden="true" />
    </figure>
  );
}
