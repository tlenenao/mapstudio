import type { Action, Definition, Entity, Fact } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BlockData } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import { useVersions, type VersionState } from '../data/useBlockData.ts';
import type { EditorStore } from '../editor/store.ts';
import type { ComposeInput, Composition } from '../page/compose.ts';
import { panel as say } from '../texts/assistant.ts';
import { texts } from '../texts.ts';
import type { ListTools } from './apply.ts';
import styles from './assistant.module.css';
import type { OpenedMaps } from './map-pictures.ts';
import { named } from './names.ts';
import { Preview, useProposal } from './Preview.tsx';
import { isApplied, isOutdated, stepsOf } from './preview.ts';

export type Ready = {
  definition: Definition;
  results: ReadonlyMap<string, BlockData>;
  versions: ReadonlyMap<string, VersionState>;
};

/** What the page would become, and the choice of the person. Nothing changes before « Appliquer ». */
export function Proposal({
  session,
  store,
  base,
  actions,
  tools,
  definitionId,
  metadata,
  entityName,
  stage,
  isWhole,
  readOnly,
  opened,
  factsOf,
  isLed,
  onReady,
  onApplied,
  onCancel,
}: {
  session: DataSession;
  store: EditorStore;
  // The page of the editor. When it changes, the actions are done again on it.
  base: { definition: Definition; results: ReadonlyMap<string, BlockData> };
  actions: readonly Action[];
  tools: Omit<ListTools, 'settle'>;
  definitionId: string | undefined;
  metadata: ComposeInput['metadata'];
  entityName: (entity: Entity) => string | undefined;
  /** Where the page is shown. */
  stage: HTMLElement;
  /** False: the assistant has not finished, and goes on from the page that is `onReady`. */
  isWhole: boolean;
  readOnly: boolean;
  opened: OpenedMaps | null;
  factsOf: (ready: Ready) => Promise<readonly Fact[]>;
  /** Asked from the palette: « Appliquer » takes the focus from the field as soon as it can be pressed. */
  isLed: boolean;
  onReady: ((ready: Ready) => void) | undefined;
  onApplied: (count: number) => void;
  onCancel: () => void;
}): ReactNode {
  const [off, setOff] = useState<ReadonlySet<number> | null>(null);
  const isOff = useCallback((index: number) => off?.has(index) ?? false, [off]);
  const proposed = useProposal(session, base, actions, isOff, tools, opened);
  const { definition, steps, results, marks, changes, isReady } = proposed;
  // With all of them: one that is left out keeps its name.
  const names = useMemo(
    () =>
      stepsOf(actions, base.definition, { ...tools, settle: ({ definition }) => definition }).steps.map(
        (step) => ('label' in step ? step.label : say.impossible(step.index + 1)),
      ),
    [actions, base.definition, tools],
  );
  const versions = useVersions(session, definition);
  useEffect(() => {
    if (isReady) onReady?.({ definition, results, versions });
  }, [isReady, onReady, definition, results, versions]);

  // A text keeps its figures: they must be those of the page that is proposed, whatever was changed or left out.
  const holdsFacts = steps.some((step) => isApplied(step) && (step.facts?.length ?? 0) > 0);
  const [found, setFound] = useState<{
    of: Definition;
    results: Ready['results'];
    facts: readonly Fact[];
  } | null>(null);
  useEffect(() => {
    if (!isReady || !holdsFacts) return;
    let isLate = false;
    factsOf({ definition, results, versions })
      .catch(() => [])
      .then((facts) => isLate || setFound({ of: definition, results, facts }));
    return () => {
      isLate = true;
    };
  }, [isReady, holdsFacts, definition, results, versions]);
  const checked = found?.of === definition && found.results === results ? found.facts : null;
  const isWrong = holdsFacts && checked !== null && isOutdated(steps, checked);

  // Only what has been drawn can be applied.
  const [drawn, setDrawn] = useState<Definition | null>(null);
  const onDrawn = useCallback((composition: Composition) => setDrawn(composition.definition), []);
  const isSeen = isReady && drawn === definition && !isWrong && (!holdsFacts || checked !== null);
  const press = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (isLed && isWhole && isSeen && document.activeElement?.matches('input:not([type="checkbox"])'))
      press.current?.focus();
  }, [isLed, isWhole, isSeen]);

  const applied = steps.filter(isApplied);
  const apply = () => {
    const { history, change } = store.getState();
    // Changed at this very moment: the preview is about to show what the actions do now.
    if (history.definition !== base.definition) return;
    // One step to undo for each.
    for (const { label, recipe } of applied) change(label, recipe, undefined, { kind: 'assistant' });
    onApplied(applied.length);
  };
  return (
    <section aria-label={say.proposal} className={styles.proposal}>
      {createPortal(
        <Preview {...{ session, proposed, definitionId, metadata, entityName, opened }} onReady={onDrawn} />,
        stage,
      )}
      <ol className={styles.list}>
        {names.map((name, i) => {
          const step = steps[i];
          const refused = step && 'refused' in step && step.refused !== 'off' && step;
          return (
            <li key={i}>
              {off ? (
                <label className={styles.check}>
                  <input
                    type="checkbox"
                    checked={!off.has(i)}
                    onChange={() => setOff(off.symmetricDifference(new Set([i])))}
                  />
                  {name}
                </label>
              ) : (
                name
              )}
              {refused && (
                <div className={styles.note}>
                  {refused.refused === 'map'
                    ? refused.why
                    : 'label' in refused
                      ? texts.data.refusals[refused.refused]
                      : say.refused}
                </div>
              )}
              {step &&
                isApplied(step) &&
                step.notes?.map((note) => (
                  <div key={note} className={styles.note}>
                    {note}
                  </div>
                ))}
            </li>
          );
        })}
      </ol>
      {marks.removed.length > 0 && (
        <div>
          {say.removed(marks.removed.length)}
          <ul className={styles.list}>
            {marks.removed.map((block) => (
              <li key={block.id}>{named(block, tools)}</li>
            ))}
          </ul>
        </div>
      )}
      {changes.length > 0 && (
        <div>
          {say.changes}
          <ul className={styles.list}>
            {changes.map(({ block, name, value }) => (
              <li key={block}>
                {say.change(name, value?.before ?? say.protected, value?.after ?? say.protected)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {isWrong && <p>{say.outdated}</p>}
      {readOnly && <p>{say.readOnly}</p>}
      {applied.length === 0 && <p>{off && off.size === actions.length ? say.noneChosen : say.nothing}</p>}
      <div className={styles.buttons}>
        {isWhole && !readOnly && (
          <Button ref={press} variant="primary" isDisabled={!isSeen || applied.length === 0} onPress={apply}>
            {say.apply}
          </Button>
        )}
        {isWhole && actions.length > 1 && (
          <Button onPress={() => setOff(off ? null : new Set())}>{off ? say.allAtOnce : say.oneByOne}</Button>
        )}
        <Button onPress={onCancel}>{say.cancel}</Button>
      </div>
    </section>
  );
}
