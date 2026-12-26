import {
  type Action,
  availableCharts,
  chartKindSchema,
  contextOf,
  type Definition,
  type Entity,
  type Fact,
  type MapStyle,
  pageOf,
  prepareCharts,
  TEMPLATES,
} from '@mapstudio/core';
import { Banner, Button, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import blocks from '../blocks/blocks.module.css';
import { type BlockData, isData } from '../data/bindings.ts';
import type { DataSession } from '../data/open.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { alone } from '../editor/pages.ts';
import type { EditorStore } from '../editor/store.ts';
import type { PageMaps } from '../map/useMaps.ts';
import type { ComposeInput } from '../page/compose.ts';
import { createRequest } from '../persistence/api.ts';
import { panel as say } from '../texts/assistant.ts';
import { skinsOffered } from '../theme.ts';
import { APPLIED, applierOf, type ListTools, stableIds, toolsAt } from './apply.ts';
import styles from './assistant.module.css';
import { createAsk } from './client.ts';
import type { OpenedMaps } from './map-pictures.ts';
import { Proposal, type Ready } from './Proposal.tsx';
import { createLook, hasChanged, hasFailed, isLoading, NOT_YET, type Shown, stepsOf } from './preview.ts';
import { suggestionsFor } from './suggest.ts';
import { createConversation, type Keys, type Talk } from './turns.ts';
import { useFacts } from './useFacts.ts';
import { answered, citedIn, entitiesNamed, spoken } from './words.ts';

// The limit of the service.
const MAX_REQUEST = 1000;
// The lists of entities are read once for the session. A slow one serves the next request.
const ENTITIES_MS = 2000;
const PAGE_ENTITY = 'page';
const NO_FACT: ReadonlyMap<string, Fact> = new Map();
/** Of the page with maps only: null for the others, or when it does not come. */
const loadKit = () => import('./open-maps.ts').catch(() => null);
const tooLate = () => new Promise<[]>((resolve) => setTimeout(() => resolve([]), ENTITIES_MS));

/**
 * Of one request: the page it is about, the identifiers of its new blocks, the names of the entities and the styles
 * it may speak of.
 */
type Asked = {
  id: string;
  // By its identifier: another one may be shown meanwhile, or take its place.
  page: string;
  idOf: ListTools['idOf'];
  names: Map<string, string>;
  styles: Map<string, MapStyle>;
  // Of the last look: it came before the data of the page, or some had failed. Written before the answer to it, which draws the panel again.
  lack: 'early' | 'failed' | null;
};
const newAsked = (page: string): Asked => ({
  ...{ id: crypto.randomUUID(), page },
  idOf: stableIds(() => crypto.randomUUID()),
  names: new Map(),
  styles: new Map(),
  lack: null,
});
/** From 0. Under zero: it was removed. */
const rankOf = ({ pages }: Definition, id: string) => pages.findIndex((page) => page.id === id);
const keyOf = ({ level, code }: Entity) => JSON.stringify([level, code]);
/** The page after the first actions, which the next turn looks at. */
type Begun = { actions: readonly Action[]; keys: Keys; onReady: (ready: Ready) => void };

/** The only way to show words of the model: what nobody checked says so. */
const Words = ({ isProven, children }: { isProven: boolean; children: ReactNode }) => (
  <>
    {children}
    {!isProven && <p className={styles.note}>{say.unproven}</p>}
  </>
);

/** Beside the page, instead of its settings: a request, then what the assistant proposes. */
export function Assistant({
  session,
  store,
  results,
  versions,
  definitionId,
  metadata,
  entityName,
  maps,
  seen,
  place,
  request,
  onClose,
  children,
}: {
  session: DataSession;
  store: EditorStore;
  results: ReadonlyMap<string, BlockData>;
  versions: ReadonlyMap<string, VersionState>;
  /** Where it is stored, for its images. */
  definitionId: string | undefined;
  metadata: ComposeInput['metadata'];
  /** Of the entity of the page. */
  entityName: string | undefined;
  /** The maps of the page, once they are open. */
  maps: PageMaps | null;
  seen: OpenedMaps['seen'];
  place: OpenedMaps['place'];
  /** Sent at once, unless it is empty. The same object for the same request. */
  request: { text: string };
  onClose: () => void;
  /** What the settings said of the page. */
  children?: ReactNode;
}): ReactNode {
  const { auth, data } = session;
  // Those that everyone finds in the panel of the page. The names of their own skins stay with the person.
  const settings = useMemo(
    () => ({ ...session.settings, skins: skinsOffered(session.settings.skins) }),
    [session.settings],
  );
  const definition = useStore(store, ({ history }) => history.definition);
  const selection = useStore(store, (state) => state.selection);
  const page = useStore(store, (state) => state.page);
  const shownPage = () => {
    const { history, page } = store.getState();
    return pageOf(history.definition, page).id;
  };
  const readOnly = useStore(store, (state) => state.readOnly);
  const [words, setWords] = useState(request.text);
  const [error, setError] = useState('');
  const [talk, setTalk] = useState<Talk | null>(null);
  const [asked, setAsked] = useState(() => newAsked(shownPage()));
  const [begun, setBegun] = useState<Begun | null>(null);
  const [applied, setApplied] = useState('');
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const side = useRef<HTMLElement>(null);
  const [api] = useState(() => createRequest({ auth, fetch, tab: crypto.randomUUID() }));
  const [kit, setKit] = useState<OpenedMaps['kit'] | null>(null);
  const hasMaps = maps !== null;
  useEffect(() => {
    if (hasMaps) loadKit().then(setKit);
  }, [hasMaps]);
  // Asked once for each layer.
  const library = useRef<ReturnType<OpenedMaps['kit']['createStyleClient']> | null>(null);
  const [conversation] = useState(() =>
    createConversation({
      ask: createAsk(api),
      onChange: setTalk,
    }),
  );
  const [reading] = useState(() => new AbortController());

  const clear = (next: Talk | null = null) => {
    conversation.stop();
    setBegun(null);
    setApplied('');
    setError('');
    setTalk(next);
  };
  useEffect(() => {
    // Nothing of a person stays for the next one.
    const leave = auth.subscribe(() => auth.getState().status === 'signed-out' && clear());
    return () => {
      leave();
      conversation.stop();
    };
  }, [auth, conversation]);

  /** Those of the page of the request: the only one that the assistant is told. */
  const factsOf = async (
    { definition, results, versions }: Ready,
    id = asked.page,
  ): Promise<readonly Fact[]> => {
    const rank = rankOf(definition, id);
    if (rank < 0) return [];
    const mine = alone(definition, rank);
    if (isLoading(mine, results)) return NOT_YET;
    const { autoTexts } = await import('../page/auto-text.ts');
    const drawn = pageOf(mine, 0).blocks.filter(isData);
    return autoTexts(mine, drawn, results, { versions, subjects: settings.subjects }).facts;
  };
  const lookAt = async (ready: Ready, id: string): Promise<Shown> => ({
    ...{ definition: ready.definition, facts: await factsOf(ready, id) },
    hasFailed: hasFailed(alone(ready.definition, rankOf(ready.definition, id)), ready.results),
  });
  const findEntities = async (request: string) => {
    const late = tooLate();
    const lists = settings.zonings.map(async (zoning) => {
      const rows = await data.entities(zoning, reading.signal).catch(() => []);
      return rows.map(({ code, name }) => ({ level: zoning.id, code, name }));
    });
    return entitiesNamed(
      request,
      (await Promise.all(lists.map((list) => Promise.race([list, late])))).flat(),
    );
  };
  // While the person writes: the first request finds them there. What fails is asked for again with it.
  useEffect(() => {
    void findEntities('');
    void loadForms();
  }, []);
  const send = (text: string) => {
    const request = text.trim();
    if (!request) return;
    clear();
    if (request.length > MAX_REQUEST) return setError(say.tooLong(MAX_REQUEST));
    // Of this request only: an identifier that was applied cannot serve again.
    const mine = newAsked(shownPage());
    setAsked(mine);
    let entities: (Entity & { name: string })[] = [];
    let styles: Awaited<ReturnType<OpenedMaps['kit']['stylesFor']>> = [];
    // Asked from the palette, it may come after the request.
    let mapKit = kit;
    const asksStyles = async () => {
      if (hasMaps) mapKit ??= await loadKit();
      if (!mapKit) return [];
      library.current ??= mapKit.createStyleClient(api);
      const { blocks } = pageOf(definition, rankOf(definition, mine.page));
      const isHere = ([block]: [string, unknown]) => blocks.some(({ id }) => id === block);
      return mapKit.stylesFor(library.current, new Map([...seen].filter(isHere)), tooLate());
    };
    const first = async (definition: Definition): Promise<Shown> => {
      [entities, styles] = await Promise.all([findEntities(request), asksStyles(), loadForms()]);
      for (const { style } of styles) if (mapKit) mine.styles.set(mapKit.refOf(style), style);
      for (const one of entities) mine.names.set(keyOf(one), one.name);
      return lookAt({ definition, results, versions }, mine.page);
    };
    const look = createLook({
      change: (actions, keys) => {
        const { definition } = store.getState().history;
        if (actions.length === 0) return { definition, shown: first(definition) };
        const tools = {
          ...{ ...keys, page: rankOf(definition, mine.page), settings, versions, idOf: mine.idOf },
          maps: mapKit ? { seen, settings, styles: mine.styles, appliers: mapKit.MAP_APPLIERS } : undefined,
        };
        const made = stepsOf(actions, definition, { ...tools, settle: ({ definition }) => definition });
        const shown = new Promise<Ready>((onReady) => setBegun({ actions, keys, onReady }));
        return {
          definition: made.definition,
          shown: shown.then((ready) => lookAt(ready, mine.page)),
        };
      },
      contextOf: ({ definition, facts, hasFailed }) => {
        mine.lack = facts === NOT_YET ? 'early' : hasFailed ? 'failed' : null;
        return contextOf({
          ...{ definition, facts, request, settings, entities },
          selection: store.getState().selection,
          page: rankOf(definition, mine.page),
          can: APPLIED,
          templates: TEMPLATES,
          kinds: availableCharts(),
          ...(mapKit && seen.size > 0 && { maps: mapKit.mapsInput(seen, settings, styles) }),
        });
      },
    });
    void conversation.tell(request, look);
  };
  useEffect(() => {
    if (!request.text) return;
    setWords(request.text);
    send(request.text);
    // From the palette, the panel may be open already.
    focusField();
    // Once for each request that comes from elsewhere, whatever changes meanwhile.
  }, [request]);

  const keysOfPage = useMemo((): Keys => {
    const { entity } = definition.parameters;
    return { entities: new Map(entity ? [[PAGE_ENTITY, entity]] : []), facts: new Map() };
  }, [definition]);
  const isFailed = talk?.status === 'fallback' && talk.reason !== 'address';
  const suggestions = useMemo(() => {
    if (!isFailed || readOnly) return [];
    const tools = { ...keysOfPage, page, settings, versions, idOf: stableIds(() => crypto.randomUUID()) };
    return suggestionsFor({
      ...{ definition, page, selection, results, settings, versions },
      canApply: (action) =>
        'recipe' in
        applierOf(action, definition, toolsAt(0, { ...tools, settle: ({ definition }) => definition })),
      entityKey: definition.parameters.entity && PAGE_ENTITY,
    });
  }, [isFailed, readOnly, definition, page, selection, results, settings, versions, keysOfPage]);
  const suggest = (actions: readonly Action[]) => {
    setAsked(newAsked(shownPage()));
    clear({
      ...{ status: 'proposed', say: '', keys: keysOfPage, actions },
      ...{ isIncomplete: false, question: null, choices: [] },
    });
  };

  const isThinking = talk?.status === 'thinking';
  const proposal = talk?.status === 'proposed' ? talk : isThinking ? begun : null;
  const isShown = proposal !== null;
  const keys = proposal?.keys;
  const base = useMemo(() => ({ definition, results }), [definition, results]);
  const rank = rankOf(definition, asked.page);
  const tools = useMemo(
    () =>
      keys && {
        ...{ ...keys, page: rank, settings, versions, idOf: asked.idOf },
        maps: kit ? { seen, settings, styles: asked.styles, appliers: kit.MAP_APPLIERS } : undefined,
      },
    [keys, rank, settings, versions, asked, seen, kit],
  );
  const opened = useMemo(() => (maps && kit ? { maps, seen, place, kit } : null), [maps, seen, place, kit]);
  const isGone = isThinking && rank < 0;
  useEffect(() => {
    if (isGone) clear();
  }, [isGone]);
  useLayoutEffect(() => {
    // Another page may have been shown while the model was writing.
    if (isShown && rank >= 0) store.getState().setPage(rank);
    // Such as an image that was being sent.
    if (!store.getState().setHeld(isShown)) setError(say.notKept);
  }, [store, isShown]);
  useLayoutEffect(() => () => void store.getState().setHeld(false), [store]);
  const focusField = () => side.current?.querySelector('input')?.focus();
  useEffect(focusField, []);
  // Never lost with a button that goes away, nor left on the page that cannot be used.
  useEffect(() => {
    const here = document.activeElement;
    if (here === document.body || (isShown && !side.current?.contains(here))) focusField();
  }, [talk, isShown]);

  const facts = talk && 'keys' in talk ? talk.keys.facts : NO_FACT;
  const written = (talk && 'say' in talk && talk.say) || '';
  const asks = (talk && 'question' in talk && talk.question) || '';
  const read = talk?.status === 'answered' ? answered : spoken;
  const said = written ? read(written, facts, asked.lack) : null;
  const question = asks ? spoken(asks, facts) : null;
  // A figure stays that of the page when it was told: beside another one, it says so.
  const cited = useMemo(() => citedIn(`${written}\n${asks}`, facts), [written, asks, facts]);
  const isCited = cited.length > 0 && !isShown;
  const isArriving = isCited && rank >= 0 && isLoading(alone(definition, rank), results);
  const current = useFacts({ definition, results, versions }, factsOf, isCited && !isArriving);
  const stale = isArriving ? say.arriving : isCited && current && hasChanged(cited, current) && say.changed;
  return (
    <>
      <div ref={setStage} className={styles.stage} />
      <aside
        ref={side}
        tabIndex={-1}
        className={blocks.side}
        aria-label={say.title}
        data-panel
        data-tour="assistant"
        // On its way down: the fields and the buttons keep it for them.
        onKeyDownCapture={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing || !(isThinking || isShown)) return;
          clear();
          focusField();
        }}
      >
        <h2 className={blocks.title}>{say.title}</h2>
        <Banner tone="info">
          {say.about} {session.settings.assistant?.provider === 'simulated' && say.simulated}
        </Banner>
        {children}
        <form
          className={styles.proposal}
          onSubmit={(event) => {
            event.preventDefault();
            send(words);
          }}
        >
          <TextField label={say.request} value={words} onChange={setWords} error={error} />
          <div className={styles.buttons}>
            <Button onPress={() => send(words)}>{say.send}</Button>
            {isThinking && <Button onPress={() => clear()}>{say.stop}</Button>}
            <Button onPress={onClose}>{say.close}</Button>
          </div>
        </form>
        {/* Not announced: only the whole sentence is. */}
        {isThinking && said && (
          <div className={styles.words}>
            {/* Until its end, a sentence of ours may still become another one. */}
            <Words isProven={false}>
              <p>{said.text}</p>
            </Words>
          </div>
        )}
        {/* Always there: a region added with its words may not be announced. */}
        <div role="status" className={styles.words}>
          {applied}
          {isThinking && say.thinking}
          {!isThinking && said && (
            <Words isProven={said.isProven}>
              <p>{said.text}</p>
            </Words>
          )}
          {talk?.status === 'proposed' && talk.isIncomplete && <p>{say.incomplete}</p>}
          {question && (
            <Words isProven={question.isProven}>
              <p>
                {talk?.status === 'proposed' && say.asksNext} {question.text}
              </p>
            </Words>
          )}
          {stale && <p>{stale}</p>}
          {talk?.status === 'fallback' && (
            <p>
              {say.failures[talk.reason]} {suggestions.length > 0 && say.instead}
            </p>
          )}
        </div>
        {talk?.status === 'asked' && (
          <section aria-label={say.choices} className={styles.words}>
            <Words isProven={false}>
              <div className={styles.buttons}>
                {talk.choices.map((choice, i) => (
                  <Button
                    key={i}
                    onPress={() => {
                      setWords(choice);
                      send(choice);
                    }}
                  >
                    {choice}
                  </Button>
                ))}
              </div>
            </Words>
          </section>
        )}
        {suggestions.length > 0 && (
          <div className={styles.buttons}>
            {suggestions.map(({ label, actions }) => (
              <Button key={label} onPress={() => suggest(actions)}>
                {label}
              </Button>
            ))}
          </div>
        )}
        {/* Once its page is there, with its maps. */}
        {proposal && tools && stage && page === rank && (
          <Proposal
            key={asked.id}
            {...{
              session,
              store,
              base,
              tools,
              definitionId,
              metadata,
              stage,
              readOnly,
              opened,
              factsOf,
              cited,
            }}
            actions={proposal.actions}
            entityName={(entity) => asked.names.get(keyOf(entity)) ?? entityName ?? entity.code}
            isWhole={!isThinking}
            isLed={request.text !== '' && words === request.text}
            onReady={isThinking ? begun?.onReady : undefined}
            onApplied={(count) => {
              const next = talk?.status === 'proposed' && talk.question !== null ? talk : null;
              clear(
                next && {
                  ...{ status: 'asked', say: '', keys: next.keys },
                  ...{ question: next.question as string, choices: next.choices },
                },
              );
              setWords('');
              setApplied(say.applied(count));
            }}
            onCancel={() => {
              clear();
              focusField();
            }}
          />
        )}
      </aside>
    </>
  );
}
// Before the first look: the assistant only offers the forms that can be drawn. Without them, the others stay.
const loadForms = () => prepareCharts(chartKindSchema.options).catch(() => {});
