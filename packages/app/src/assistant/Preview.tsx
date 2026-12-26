import { type Action, convert, type Definition, type Entity, FORMATS, type Variant } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { BlockData } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import { todayIn } from '../data/today.ts';
import { useBlockData, useVersions } from '../data/useBlockData.ts';
import { type ComposeInput, type Composer, type Composition, createComposer } from '../page/compose.ts';
import { PageView, placeStyle } from '../page/PageView.tsx';
import { useObjects } from '../page/useComposition.ts';
import { createMeasurer } from '../text/freeze.ts';
import { preview as say } from '../texts/assistant.ts';
import { pageThemeOf, ranked } from '../theme.ts';
import type { ListTools } from './apply.ts';
import styles from './assistant.module.css';
import type { Answer, Question } from './map-actions.ts';
import { type OpenedMaps, usePictures, usePlaceOf } from './map-pictures.ts';
import {
  changesOf,
  type FigureChange,
  isLoading,
  type Marks,
  marksOf,
  missingOf,
  type Steps,
  settledOf,
  stepsOf,
} from './preview.ts';

export type Proposed = Steps & {
  marks: Marks;
  changes: readonly FigureChange[];
  results: ReadonlyMap<string, BlockData>;
  /** The names of the blocks that lack all or some of their data. */
  missing: readonly string[];
  /** Every data has come or failed, and the forms of a new page are chosen. */
  isReady: boolean;
};
/** The page that these actions make, with its data. The store of the editor does not move, and nothing is sent. */
export function useProposal(
  session: DataSession,
  base: { definition: Definition; results: ReadonlyMap<string, BlockData> },
  // As the others, the same one as long as nothing changes.
  actions: readonly Action[],
  isOff: (index: number) => boolean,
  tools: Omit<ListTools, 'settle'>,
  opened: OpenedMaps | null = null,
): Proposed {
  // By its first block, the form of each page that is composed.
  const [forms, setForms] = useState<ReadonlyMap<string, Definition>>(new Map());
  // What the styles of the maps ask of their layers.
  const [answers, setAnswers] = useState<ReadonlyMap<string, Answer>>(new Map());
  const { made, waiting, question } = useMemo(() => {
    const waiting: Variant[] = [];
    const settle = (variant: Variant) => {
      const form = forms.get(keyOf(variant));
      if (!form) waiting.push(variant);
      return form ?? variant.definition;
    };
    let question: string | null = null;
    const answerTo = (asked: Question) => {
      const key = JSON.stringify(asked);
      const answer = answers.get(key) ?? null;
      if (!answer) question ??= key;
      return answer;
    };
    const maps = tools.maps && { ...tools.maps, answerTo };
    return {
      made: stepsOf(actions, base.definition, { ...tools, settle, maps }, isOff),
      ...{ waiting, question: question as string | null },
    };
  }, [actions, base.definition, tools, isOff, forms, answers]);
  // One at a time, and given up with the proposal.
  useEffect(() => {
    if (question === null || !opened) return;
    const stop = new AbortController();
    opened.kit.answerOf(opened, session.settings, JSON.parse(question), stop.signal).then((answer) => {
      if (!stop.signal.aborted) setAnswers((all) => new Map([...all, [question, answer]]));
    });
    return () => stop.abort();
  }, [question, opened, session.settings]);
  // The forms are chosen on the page as it is composed: the next actions may remove some of its blocks.
  const [composed] = waiting;
  const definition = composed?.definition ?? made.definition;
  const results = useBlockData(session, definition);
  const isWaiting = isLoading(definition, results);
  useEffect(() => {
    if (isWaiting || !composed) return;
    setForms((all) => new Map([...all, [keyOf(composed), settledOf(composed, results)]]));
  }, [isWaiting, composed, results]);
  return useMemo(
    () => ({
      ...made,
      marks: marksOf(base.definition, made),
      changes: changesOf(base.definition, made, { before: base.results, after: results }, tools),
      missing: missingOf(made.definition, results, tools),
      results,
      isReady: !isWaiting && !composed && question === null,
    }),
    [made, base, results, tools, isWaiting, composed, question],
  );
}
const keyOf = ({ definition }: Variant) => definition.pages[0]?.blocks[0]?.id ?? '';

/** In the place of the page of the editor. It cannot be changed, only looked at. */
export function Preview({
  session,
  proposed: { definition, results, marks, missing, isReady },
  page: rank,
  definitionId,
  metadata,
  entityName,
  onReady,
  opened = null,
}: {
  session: DataSession;
  /** From 0, the page shown by the editor. */
  page: number;
  proposed: Proposed;
  definitionId?: string | undefined;
  metadata: ComposeInput['metadata'];
  entityName: (entity: Entity) => string | undefined;
  /** The same one for the life of the preview. Each page once whole, with its data and the maps that change. */
  onReady?: (composition: Composition) => void;
  /** Without them, a map is only a frame. The same object until something changes. */
  opened?: OpenedMaps | null;
}): ReactNode {
  const { settings } = session;
  const versions = useVersions(session, definition);
  const objects = useObjects({ auth: session.auth, definition: definitionId });
  const host = useRef<HTMLDivElement>(null);
  const [composer, setComposer] = useState<Composer | null>(null);
  const [composition, setComposition] = useState<Composition | null>(null);
  // The last one whose blocks are all there.
  const [settled, setSettled] = useState<Composition | null>(null);
  const [failed, setFailed] = useState(false);
  const [isLarge, setLarge] = useState(false);
  useEffect(() => {
    let isShown = true;
    createMeasurer(host.current as HTMLDivElement, null).then(
      (measurer) =>
        isShown && setComposer(createComposer(measurer, (next) => isShown && setComposition(next))),
      () => isShown && setFailed(true),
    );
    return () => {
      isShown = false;
    };
  }, []);
  const { entity } = definition.parameters;
  const name = entity ? entityName(entity) : undefined;
  const place = usePlaceOf(opened, session, entity);
  const seen = opened?.seen;
  useEffect(() => {
    // The forms of a new page would change under the eyes.
    if (!composer || !isReady) return;
    let isLast = true;
    composer.request({
      ...{ definition, metadata, timeZone: settings.timeZone },
      ...{ theme: pageThemeOf(definition).theme, results: ranked(definition, results), objects },
      ...{ maps: seen, place, today: todayIn(settings.timeZone).toString() },
      about: { ...settings, versions, entityName: name, isBehind: false },
    });
    composer.settled().then(
      (composition) => {
        if (!isLast) return;
        setFailed(false);
        setSettled(composition);
      },
      () => isLast && setFailed(true),
    );
    return () => {
      isLast = false;
    };
  }, [composer, isReady, definition, results, objects, metadata, settings, versions, name, seen, place]);
  const shown = isReady && settled?.definition === definition ? settled : null;
  const { pictureOf, isDone } = usePictures(opened, shown, marks.shown, rank, settings.projection);
  const whole = isDone ? shown : null;
  useEffect(() => {
    if (whole) onReady?.(whole);
  }, [whole, onReady]);

  const page = composition?.document.pages[rank];
  const { width, height } = FORMATS[page?.format ?? definition.parameters.format];
  const isBehind = !whole;
  return (
    <section aria-label={say.title} aria-busy={isBehind && !failed} className={styles.preview}>
      <div className={styles.room} data-large={isLarge || undefined} tabIndex={isLarge ? 0 : undefined}>
        <div
          className={styles.sheet}
          style={{ '--ratio': width / height, '--width': `${convert(width, 'mm', 'px')}px` } as CSSProperties}
        >
          {composition && page && (
            <div inert className={styles.page} data-behind={isBehind || undefined}>
              <PageView
                page={page}
                document={composition.document}
                edges="trim"
                renderMap={({ id, alt }) => {
                  const picture = pictureOf(id);
                  return picture && <img className={styles.picture} src={picture} alt={alt ?? ''} />;
                }}
                overlay={page.blocks.map((block) => {
                  const mark = marks.shown.get(block.id);
                  const isMap = block.content.kind === 'map' && !pictureOf(block.id);
                  if (!mark && !isMap) return null;
                  return (
                    <div
                      key={block.id}
                      data-mark={mark}
                      className={`${styles.mark} ${mark ? styles.touched : ''}`}
                      style={placeStyle(block)}
                    >
                      {mark && <span>{say.marks[mark]}</span>}
                      {isMap && <span>{say.map}</span>}
                    </div>
                  );
                })}
              />
            </div>
          )}
        </div>
      </div>
      <div className={styles.zoom}>
        <Button onPress={() => setLarge(!isLarge)}>{isLarge ? say.whole : say.large}</Button>
      </div>
      {/* The page itself is not read: these words say what it shows. Always there: a region added with its words may not be announced. */}
      <p role="status" className={failed || isBehind ? styles.state : styles.unseen}>
        {failed ? say.failed : isBehind ? say.loading : say.ready(missing)}
      </p>
      <div ref={host} className={styles.host} aria-hidden="true" />
    </section>
  );
}
