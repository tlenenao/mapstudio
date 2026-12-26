import {
  type AppSettings,
  type Choice,
  type ComputedBlock,
  convert,
  type Definition,
  FORMATS,
  frozenLayoutOf,
  pageOf,
  settle,
  templateOf,
  type Variant,
  variantsOf,
} from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import {
  type CSSProperties,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link, useLocation } from 'wouter';
import { type BlockData, dataBlocksOf, inputIn } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import { retryFailed, useBlockData, useVersions } from '../data/useBlockData.ts';
import { focusHeading } from '../focus.ts';
import { type PageMaps, useMaps } from '../map/useMaps.ts';
import { type ComposeInput, type Composition, compose } from '../page/compose.ts';
import type { EntityPlace, SeenMap } from '../page/maps.ts';
import { PageView } from '../page/PageView.tsx';
import { ApiFailure, createApiClient, mayBeCreated } from '../persistence/api.ts';
import { problemOf } from '../save/cause.tsx';
import { createMeasurer, type Measurer } from '../text/freeze.ts';
import { createTexts as say } from '../texts/create.ts';
import { libraryTexts } from '../texts/library.ts';
import { texts } from '../texts.ts';
import { learnSkins, pageThemeOf, ranked } from '../theme.ts';
import styles from './create.module.css';
import { catalogueOf } from './flow.ts';

type Results = ReadonlyMap<string, BlockData>;
const isWaiting = (definition: Definition, results: Results) =>
  dataBlocksOf(definition).some(({ id }) => results.get(id)?.status === 'loading');

/** The page with the best form for each of its data, once each has come or failed. Null: not yet. */
function settledOf(variant: Variant, results: Results): Definition | null {
  if (isWaiting(variant.definition, results)) return null;
  const inputs = dataBlocksOf(variant.definition).flatMap((block) => {
    const data = results.get(block.id);
    return data?.status === 'ready' ? [[block.id, inputIn(block, data.loaded)] as const] : [];
  });
  return settle(variant, new Map(inputs));
}
/** What is not there and that the first page, the only one shown, does not say: its key figure, then the data of the other pages. */
function problemIn(definition: Definition, results: Results) {
  for (const block of pageOf(definition, 0).blocks) {
    const data = results.get(block.id);
    if (block.type === 'kpi' && block.placement.mode === 'grid' && block.placement.slot === 'hero')
      if (data?.status === 'error') return { ...data, text: say.missing(data.message) };
  }
  const lost = definition.pages.flatMap(({ blocks }, i) => {
    const failed = blocks.map(({ id }) => results.get(id)).find((data) => data?.status === 'error');
    return i > 0 && failed ? [{ ...failed, page: i + 1 }] : [];
  });
  const [first] = lost;
  return first
    ? {
        text: say.missingOn(
          lost.map(({ page }) => page),
          first.message,
        ),
        // Asked again if one of them may come.
        isLasting: lost.every(({ isLasting }) => isLasting),
      }
    : null;
}

/** One page after the other, and the main thread is free between two. */
function createTurns() {
  let last: Promise<unknown> = Promise.resolve();
  return (work: () => Promise<void>) => {
    last = last.then(work).then(() => scheduler.yield());
  };
}
type Page = {
  session: DataSession;
  firstSkin: string;
  entityName: string | undefined;
  metadata: ComposeInput['metadata'];
  measurer: Measurer | null;
  // Nothing can be asked again before a new sign-in.
  isLost: boolean;
  inTurn: ReturnType<typeof createTurns>;
  // Once the pages are drawn. They share it: one map is drawn after the other. By template, then by block.
  maps: PageMaps | null;
  shownMaps: ReturnType<typeof useMaps>['shown'];
  seen: ReadonlyMap<string, SeenMap>;
  place: EntityPlace | null;
};
/** Two pages name their blocks alike. */
const keyOf = ({ template }: Variant, id: string) => `${template} ${id}`;
const Card = memo(function Card({
  variant,
  page: { session, firstSkin, entityName, metadata, measurer, isLost, inTurn, maps, shownMaps, seen, place },
  onDrawn,
  onChoose,
}: {
  variant: Variant;
  page: Page;
  onDrawn: () => void;
  onChoose: (composition: Composition) => void;
}): ReactNode {
  const { settings } = session;
  const asked = useBlockData(session, variant.definition);
  const definition = useMemo(() => {
    const settled = settledOf(variant, asked);
    return settled && { ...settled, parameters: { ...settled.parameters, theme: firstSkin } };
  }, [variant, asked, firstSkin]);
  // Another form may ask for more: a map wants its contours. What is the same is asked once.
  const results = useBlockData(session, definition ?? variant.definition);
  const versions = useVersions(session, definition ?? variant.definition);
  // Only the first page is shown here.
  const map = pageOf(variant.definition, 0).blocks.find((block) => block.type === 'map');
  const own = map && seen.get(keyOf(variant, map.id));
  const ofMaps = useMemo(
    () =>
      maps && map ? { maps: new Map(own ? [[map.id, own]] : []), place } : { maps: undefined, place: null },
    [maps, map, own, place],
  );
  const [composition, setComposition] = useState<Composition | null>(null);
  const [failed, setFailed] = useState(false);
  const isReady = definition !== null && !isWaiting(definition, results);
  useEffect(() => {
    if (!measurer || !isReady) return;
    let isLast = true;
    inTurn(async () => {
      if (!isLast) return;
      try {
        const about = { ...settings, versions, entityName, isBehind: false };
        const input = {
          ...{ definition, metadata, about, timeZone: settings.timeZone },
          ...ofMaps,
          ...{ theme: pageThemeOf(definition).theme, results: ranked(definition, results) },
        };
        const next = await compose(input, measurer, null);
        if (isLast) setComposition(next);
      } catch {
        if (isLast) setFailed(true);
      }
      if (isLast) onDrawn();
    });
    return () => {
      isLast = false;
    };
  }, [
    measurer,
    isReady,
    definition,
    results,
    versions,
    metadata,
    entityName,
    settings,
    inTurn,
    onDrawn,
    ofMaps,
  ]);

  const { format } = variant.definition.parameters;
  const { width, height } = FORMATS[format];
  const { name = '', pages } = templateOf(variant.template) ?? {};
  const problem = definition && isReady ? problemIn(definition, results) : null;
  // As in the editor: what opening it again may mend.
  const mapShown = map && shownMaps.get(keyOf(variant, map.id));
  const mapProblem =
    maps && map && mapShown && maps.mayReopen(mapShown)
      ? maps.warningsOf([map], new Map([[map.id, mapShown]])).join(' ')
      : null;
  const [drawn] = composition?.document.pages ?? [];
  const renderMap =
    maps && map && composition
      ? ({ id, rect, alt }: ComputedBlock) =>
          id === map.id ? (
            <maps.LiveMap
              {...{ live: maps.live, block: { ...map, id: keyOf(variant, id) }, rect, alt, zoom: 1 }}
              local={settings.projection}
              extent={composition.extents.get(id)}
              where={composition.wheres.get(id) ?? {}}
              background={composition.document.theme.colors.background}
              onDone={() => {}}
            />
          ) : null
      : undefined;
  return (
    <section className={`${styles.card} ${styles.variant}`}>
      <div
        className={styles.frame}
        style={{ '--ratio': width / height, '--width': `${convert(width, 'mm', 'px')}px` } as CSSProperties}
      >
        {composition && drawn ? (
          <div inert className={styles.page}>
            <PageView page={drawn} document={composition.document} edges="trim" renderMap={renderMap} />
          </div>
        ) : (
          <p>{failed ? '' : say.preparing}</p>
        )}
      </div>
      <div className={styles.about}>
        <div>
          <h2 tabIndex={-1}>{name}</h2>
          <p className={styles.note}>{pages ? texts.page.dossier : texts.page.templates[variant.angle]}</p>
        </div>
        <div className={styles.choose}>
          <Button
            variant="primary"
            aria-label={say.chooseOne(name)}
            isDisabled={!composition}
            onPress={() => composition && onChoose(composition)}
          >
            {say.choose}
          </Button>
        </div>
      </div>
      {(problem || failed) && (
        <div className={styles.problem}>
          <p>{problem ? problem.text : say.notDrawn}</p>
          {problem && !problem.isLasting && !isLost && (
            <Button
              aria-label={say.retryOne(name)}
              onPress={() => {
                focusHeading();
                void retryFailed(session);
              }}
            >
              {say.retry}
            </Button>
          )}
        </div>
      )}
      {maps && map && mapProblem && (
        <div className={styles.problem}>
          <p>{mapProblem}</p>
          {!isLost && (
            <Button
              aria-label={say.retryMap(name)}
              onPress={() => {
                focusHeading();
                void maps.live.reopen(keyOf(variant, map.id));
              }}
            >
              {say.retry}
            </Button>
          )}
        </div>
      )}
    </section>
  );
});

/** The pages to start from, each as it will open. A new one for each choice. */
export function VariantStep({
  session,
  firstSkin,
  choice,
  entityName,
  back,
}: {
  session: DataSession;
  /** That of the pages: the charter, or the first one of the application. */
  firstSkin: string;
  choice: Choice;
  entityName: string | undefined;
  /** Where to choose another place or period. */
  back: string;
}): ReactNode {
  const { auth, settings }: { auth: DataSession['auth']; settings: AppSettings } = session;
  // Before the first page made with it. Learning them again changes nothing.
  useMemo(() => firstSkin && learnSkins(settings.skins), [firstSkin, settings]);
  const [, navigate] = useLocation();
  const [api] = useState(() => createApiClient({ auth, fetch, tab: crypto.randomUUID() }));
  const [variants] = useState(() => variantsOf(choice, catalogueOf(settings, choice.webmap)));
  const [inTurn] = useState(createTurns);
  const [metadata] = useState(() => {
    const state = auth.getState();
    const author = state.status === 'signed-out' ? '' : state.username;
    return { author, date: new Date().toISOString(), revision: 1 };
  });
  const host = useRef<HTMLDivElement>(null);
  const [measurer, setMeasurer] = useState<Measurer | null>(null);
  const [message, setMessage] = useState<{ text: string; action?: ReactNode } | null>(null);
  const isLost = useSyncExternalStore(auth.subscribe, auth.getState).status === 'lost';
  const shown = isLost ? problemOf(new ApiFailure('unauthenticated'), libraryTexts.notCreated) : message;
  const [isCreating, setIsCreating] = useState(false);
  const [drawn, setDrawn] = useState(0);
  const onDrawn = useCallback(() => setDrawn((count) => count + 1), []);
  // Before the next render as well: a second press would create a second infographic.
  const busy = useRef(false);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    createMeasurer(host.current as HTMLDivElement, null).then(
      (made) => isShown.current && setMeasurer(made),
      () => isShown.current && setMessage({ text: say.notLoaded }),
    );
    return () => {
      isShown.current = false;
    };
  }, []);
  const choose = useCallback(
    async ({ definition, document, problems }: Composition) => {
      if (busy.current) return;
      busy.current = true;
      setIsCreating(true);
      setMessage(null);
      try {
        // The lines of a page that waits for some of its data are not worth keeping.
        const isWhole = !problems.some(({ kind }) => kind === 'error' || kind === 'partial');
        const { id } = await api.create(definition, isWhole ? frozenLayoutOf(document, definition) : null);
        if (isShown.current) navigate(`/e/${id}`);
      } catch (error) {
        const seeIt = <Link href="/">{say.toLibrary}</Link>;
        setMessage(
          mayBeCreated(error)
            ? { text: say.perhapsCreated, action: seeIt }
            : problemOf(error, libraryTexts.notCreated),
        );
      }
      busy.current = false;
      setIsCreating(false);
    },
    [api, navigate],
  );
  // The first page keeps its time: the maps, and all that draws them, come after the last one.
  const {
    maps,
    shown: shownMaps,
    seen,
    place,
  } = useMaps(...([session, !!choice.webmap && drawn >= variants.length, choice.entity] as const));
  const page = useMemo(
    () => ({
      session,
      firstSkin,
      entityName,
      metadata,
      measurer,
      isLost,
      inTurn,
      maps,
      shownMaps,
      seen,
      place,
    }),
    [session, firstSkin, entityName, metadata, measurer, isLost, inTurn, maps, shownMaps, seen, place],
  );
  const { width, height } = FORMATS[choice.format];
  if (variants.length === 0)
    return (
      <>
        <p>{say.nothing}</p>
        <p>
          <Link href={back}>{say.change}</Link>
        </p>
      </>
    );
  return (
    <>
      <p role="status" className={styles.note}>
        {isCreating ? say.creating : drawn < variants.length ? say.preparing : say.ready(variants.length)}
      </p>
      {shown && (
        <Banner tone="error" action={shown.action}>
          {shown.text}
        </Banner>
      )}
      <ul
        className={styles.variants}
        data-tour="variant"
        data-shape={width > 2 * height ? 'band' : width > height ? 'wide' : 'tall'}
      >
        {variants.map((variant) => (
          <li key={variant.template}>
            <Card {...{ variant, page, onDrawn }} onChoose={choose} />
          </li>
        ))}
      </ul>
      <div ref={host} className={styles.host} aria-hidden="true" />
    </>
  );
}
