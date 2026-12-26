import {
  type Bin,
  type BlockOf,
  DefinitionError,
  type LayerFacts,
  type LayerSetting,
  needsOf,
  neutralLayer,
  neutralSpec,
  policyFor,
  policyProblems,
  StyleRefusal,
  type StyleSpec,
} from '@mapstudio/core';
import type { Backdrop } from '@mapstudio/map';
import { Button, Select } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import type { EditorStore } from '../editor/store.ts';
import { focusHeading } from '../focus.ts';
import { OnDemand } from '../OnDemand.tsx';
import { mapTexts } from '../texts/map.ts';
import { panelTexts as say } from '../texts/map-panel.ts';
import { mapStyleTexts, whyNotStyled } from '../texts/map-style.ts';
import { pageThemeOf } from '../theme.ts';
import { BasemapSection } from './BasemapSection.tsx';
import { BreaksField } from './BreaksField.tsx';
import { FilterFields } from './FilterFields.tsx';
import { Fold } from './Fold.tsx';
import { LabelsSection } from './LabelsSection.tsx';
import { LayersSection } from './LayersSection.tsx';
import { addressOf, changeLayer, createStyles, layersNow, limitOf, settingOf } from './layer-styles.ts';
import styles from './map-panel.module.css';
import type { MapSession, OpenMaps } from './open.ts';
import { RenderSection } from './RenderSection.tsx';
import { isLost, ratiosOf, toLimits } from './recipes.ts';
import { recoloured } from './redraw.ts';
import { createRestyle } from './restyle.ts';
import { StyleFields } from './StyleFields.tsx';
import { Suggestions } from './Suggestions.tsx';
import type { MapSection } from './section.ts';

type Maps = Pick<OpenMaps, 'live' | 'calm' | 'start' | 'fonts'>;
export type Edit = (label: string, recipe: (block: BlockOf<'map'>) => void) => void;
type Props = {
  maps: Maps;
  store: EditorStore;
  block: BlockOf<'map'>;
  session: MapSession;
  announce: (text: string) => void;
  /** One step of undo. */
  edit: Edit;
};
const NONE = ' ';
// On demand: only once the library is unfolded.
const loadLibrary = () => import('./StyleLibrary.tsx');

type Said = { webmap: string | null; facts: readonly LayerFacts[]; backdrop: Backdrop };
/** What the map says of its layers and of its background, again each time it is drawn. Null: not yet. */
function useFacts({ live }: Pick<Maps, 'live'>, id: string, webmap: string | null): Said | null {
  const [found, setFound] = useState<Said | null>(null);
  const shown = useSyncExternalStore(live.subscribe, () => live.shownOf(id));
  const { isLive, lacks } = shown;
  useEffect(() => {
    if (!isLive) return;
    let isOpen = true;
    live
      .withMap(id, async (map, version) => {
        const data = live.dataOf(id);
        // When the web map that the page asks for does not come, the one before is still there.
        return data?.webmap === webmap && data.version === version
          ? { webmap, facts: map.layers(), backdrop: map.backdrop() }
          : null;
      })
      .then(
        (next) =>
          isOpen &&
          next &&
          setFound((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next)),
        // The map says it on the page.
        () => {},
      );
    return () => {
      isOpen = false;
    };
  }, [live, id, webmap, isLive, lacks]);
  return found && found.webmap === webmap ? found : null;
}

/** The styles of a selected map. What it asks for is given up once it closes. */
export function MapPanel(props: Props): ReactNode {
  const { maps, block, session, edit, announce } = props;
  const said = useFacts(maps, block.id, block.webmap);
  const facts = useMemo(() => said && layersNow(said.facts, { layers: block.layers }), [said, block.layers]);
  const { problem } = useSyncExternalStore(maps.live.subscribe, () => maps.live.shownOf(block.id));
  const [key, setKey] = useState('');
  // Even when the map cannot be drawn: this choice may be why.
  const basemap = <BasemapSection {...{ session, block, edit }} backdrop={said?.backdrop ?? null} />;
  if (!facts)
    return (
      <div className={styles.panel}>
        {basemap}
        <p>{problem ? say.noMap : mapTexts.loading}</p>
      </div>
    );
  // Only what has rows, and a shape.
  const known = facts.filter((layer) => layer.geometry !== null && addressOf(layer) !== null).toReversed();
  // At first the one that the person sees over the others.
  const chosen =
    known.find((layer) => layer.key === key) ?? known.find(({ visible }) => visible !== false) ?? known[0];
  return (
    <div className={styles.panel}>
      {basemap}
      <LayersSection
        {...{ session, block, facts, edit, announce }}
        hasReference={said?.backdrop.hasReference ?? false}
        onAdd={setKey}
        placeOf={() => maps.live.homeOf(block.id)}
      />
      {chosen ? (
        <>
          <Select
            label={say.layer}
            value={chosen.key}
            options={known.map(({ key, title }) => ({ value: key, label: title || key }))}
            onChange={setKey}
          />
          <LayerPanel key={chosen.key} {...props} {...{ facts, chosen }} />
        </>
      ) : (
        <p>{say.noLayer}</p>
      )}
    </div>
  );
}

function LayerPanel({
  maps,
  store,
  block,
  session,
  announce,
  edit,
  facts,
  chosen,
}: Props & { facts: readonly LayerFacts[]; chosen: LayerFacts }): ReactNode {
  const { id } = block;
  const { key } = chosen;
  const { settings } = session;
  const { indicators, policies, protectedLayers } = settings;
  const { freeColors, labelFonts } = settings.maps;
  const layer = settingOf(block, chosen);
  const style = layer?.style ?? null;
  // The same object until the skin of the page changes.
  const { theme } = pageThemeOf(store.getState().history.definition);
  const refusal = (layer: LayerFacts, setting: LayerSetting = neutralLayer(layer.key, addressOf(layer))) =>
    policyProblems({ setting, facts: layer }, policies, {
      ...{ freeColors, labelFonts, protectedLayers },
    })[0]?.kind;

  const last = useRef(facts);
  last.current = facts;
  // For the life of this panel: what it knows of the values goes with it.
  const [restyle] = useState(() => {
    const { live, calm, start } = maps;
    return createRestyle({
      ...{ live, calm },
      statisticsOf: async (...given) => (await start()).statisticsOf(...given),
      forgetStatistics: () =>
        void start().then(
          (sdk) => sdk.forgetStatistics(),
          () => {},
        ),
      mayRead: (layer) => refusal(layer) === undefined,
      theme: () => pageThemeOf(store.getState().history.definition).theme,
      styles: createStyles(store, () => last.current),
    });
  });
  const waiting = useSyncExternalStore(restyle.subscribe, () => restyle.waitingOf(id, key));
  // What is being computed for the person. Whatever they do next gives it up, here or on the page.
  const current = useRef(new AbortController());
  const isClosed = useRef(false);
  useEffect(() => {
    isClosed.current = false;
    const stop = store.subscribe(({ history }, before) => {
      if (history !== before.history) current.current.abort();
    });
    return () => {
      stop();
      isClosed.current = true;
      current.current.abort();
    };
  }, [store]);
  /** `isLast`: the person has asked for nothing else in this panel. */
  const begin = () => {
    const mine = new AbortController();
    const before = current.current;
    current.current = mine;
    setError('');
    setDropped(false);
    return {
      signal: mine.signal,
      isLast: () => !isClosed.current && current.current === mine,
      // Once the next one has read what was waiting.
      giveUp: () => before.abort(),
    };
  };

  const spec = waiting?.spec ?? style?.spec ?? null;
  const [picked, setField] = useState<string | null | undefined>();
  const field = picked === undefined ? (spec?.field ?? null) : picked;
  const [error, setError] = useState('');
  const [isDropped, setDropped] = useState(false);
  // Read again once the data are.
  const [readings, setReadings] = useState(0);
  // Fields that turned out to have values under zero.
  const [negative, setNegative] = useState<readonly string[]>([]);
  const context = useMemo(
    () => ({
      ...{ theme, freeColors, policies, protectedLayers },
      isRatio: ratiosOf(chosen.url, indicators),
      negative: field !== null && negative.includes(field),
    }),
    [theme, freeColors, policies, protectedLayers, chosen.url, indicators, field, negative],
  );
  const fail = (error: unknown) => {
    if (!(error instanceof DefinitionError)) return setError(whyNotStyled(error));
    setError(limitOf(error));
  };
  const choose = (change: (spec: StyleSpec) => void, name = '') => {
    const { signal, isLast, giveUp } = begin();
    const done = restyle.restyle(id, key, change, signal);
    giveUp();
    done.then(
      (isDone) => {
        if (!isLast()) return;
        if (!isDone) setDropped(true);
        else if (name) announce(say.applied(name));
      },
      (error) => {
        if (!isLast()) return;
        fail(error);
        if (error instanceof StyleRefusal && error.reason === 'negative' && field !== null)
          setNegative((before) => [...before, field]);
      },
    );
  };
  /** For what is not a style: the one that was being computed is lost, and it is said. */
  const giveUpStyle = () => {
    const isWaiting = restyle.waitingOf(id, key) !== null;
    begin().giveUp();
    setDropped(isWaiting);
  };
  const onChange: MapSection['onChange'] = (label, recipe) => {
    giveUpStyle();
    try {
      edit(label, (block) =>
        changeLayer(block, facts, key, (setting) => {
          const before = JSON.stringify(setting.style);
          recipe(setting);
          // Another style takes its place: nothing is lost.
          if (JSON.stringify(setting.style) !== before) setDropped(false);
        }),
      );
      return true;
    } catch (error) {
      // Over a limit of the definition.
      fail(error);
      return false;
    }
  };
  const toOriginal = () => {
    setField(undefined);
    onChange(say.steps.original, (setting) => {
      setting.style = null;
    });
    // Even when it was there already.
    setDropped(false);
  };
  const refresh = () => {
    const { signal, isLast, giveUp } = begin();
    giveUp();
    const isEdited = style?.edited === true;
    // Its name changes with what it does.
    if (isEdited) focusHeading();
    restyle.refresh(id, key, signal, isEdited).then(
      (isNew) => {
        if (!isLast()) return;
        if (!isNew && signal.aborted) return setDropped(true);
        setReadings((count) => count + 1);
        announce(isNew ? say.settings.refreshed : say.settings.same);
      },
      (error) => isLast() && fail(error),
    );
  };

  const { renderer } = style ?? {};
  const hasOldColors = useMemo(() => style !== null && recoloured(style, theme) !== null, [style, theme]);
  const isClassed = spec?.type === 'classes' && renderer?.type === 'classBreaks';
  const { bins, hasFailed } = useBins(maps, {
    ...{ id, key, mayRead: (layer) => refusal(layer) === undefined },
    wanted: isClassed && style?.spec ? { field: style.spec.field, normalise: style.spec.normalise } : null,
    // Other rows.
    rows: JSON.stringify([layer?.filters ?? [], readings]),
  });

  // None until the classes are drawn: another type may be drawn as one class. Null: nothing to set.
  const drawn = isClassed ? renderer.classBreakInfos.slice(0, -1).map((one) => one.classMaxValue) : [];
  const limits = spec?.type === 'classes' && (waiting || drawn.length > 0) ? drawn : null;

  const refused = refusal(chosen);
  if (refused)
    return <p role="note">{refused === 'protected' ? say.refused.protected : say.refused.other}</p>;
  const policy = policyFor(chosen.url ?? '', policies);
  const isLimited =
    policy !== null &&
    (!policy.expert ||
      !!(policy.types ?? policy.palettes ?? policy.size ?? policy.labelFields ?? policy.filterFields));
  const { fields } = chosen;
  const fieldsShown = fields.filter(({ kind }) => kind === 'number' || kind === 'text');
  const nameOf = (name: string) => fields.find((one) => one.name === name)?.alias || name;
  // The drawing of the web map may read one that is gone, too.
  const lost = style?.spec ? isLost(style.spec, fields) : chosen.problem === 'missing' && fields.length > 0;
  const mayRead: MapSection['mayRead'] = (layer) => refusal(layer) === undefined;
  const valuesOf: MapSection['valuesOf'] = async (field, signal) => {
    const { live, start } = maps;
    const [sdk, map] = await Promise.all([start(), live.withMap(id, async (map) => map)]);
    const wanted = { ...needsOf(neutralSpec('categories')), field };
    const found = await sdk.statisticsOf(map, { key, mayRead }, wanted, signal);
    return found.kind === 'values'
      ? found.values.toSorted((a, b) => b.count - a.count).map(({ value }) => value)
      : [];
  };
  const section: MapSection = {
    ...{ block, layer, facts, chosen, policy, settings, theme, maps, valuesOf, mayRead, onChange },
    judge: (changes) => refusal(chosen, { ...neutralLayer(key, addressOf(chosen)), ...changes }),
  };
  const original = (
    <Choice
      name={say.original}
      note={say.originalNote}
      isRefused={false}
      isChosen={style === null}
      onChoose={toOriginal}
    />
  );
  return (
    <>
      {isLimited && <p>{say.policy}</p>}
      {lost && (
        <div className={styles.alert} role="alert">
          <p>{say.lost}</p>
          <div className={styles.fixes}>
            {style && (
              <Button
                onPress={() => {
                  focusHeading();
                  toOriginal();
                }}
              >
                {say.original}
              </Button>
            )}
            <Button onPress={() => document.querySelector<HTMLElement>('[data-style-field] select')?.focus()}>
              {say.otherField}
            </Button>
          </div>
        </div>
      )}
      <div data-style-field>
        <Select
          label={say.field}
          value={fieldsShown.some(({ name }) => name === field) ? (field as string) : NONE}
          options={[
            { value: NONE, label: say.noField },
            ...fieldsShown.map(({ name, alias }) => ({ value: name, label: alias || name })),
          ]}
          onChange={(name) => {
            giveUpStyle();
            setField(name === NONE ? null : name);
          }}
        />
      </div>
      <h3>{say.suggestions.title}</h3>
      {/* As high whatever comes in it, and whenever: the lists under it must not move while one is open. */}
      <div className={styles.suggested}>
        <div>
          {original}
          <Suggestions
            layer={chosen}
            field={field !== null && fieldsShown.some(({ name }) => name === field) ? field : null}
            context={context}
            spec={spec}
            onChoose={(offer, name) =>
              choose((spec) => void Object.assign(spec, structuredClone(offer)), name)
            }
          />
        </div>
        {/* Always there, or what comes in it may not be told. */}
        <div role="status">
          {waiting?.isLong ? <p>{mapStyleTexts.computing}</p> : isDropped && <p>{say.dropped}</p>}
        </div>
        {error && (
          <p className={styles.alert} role="alert">
            {error}
          </p>
        )}
      </div>
      <Select
        label={say.legend.place}
        value={block.decor.legend}
        options={(['below', 'right', 'none'] as const).map((place) => ({
          value: place,
          label: say.legend.places[place],
        }))}
        onChange={(place) =>
          edit(say.steps.legend, (block) => {
            block.decor.legend = place;
          })
        }
      />
      {spec && renderer && !lost && (
        <>
          <h3>{say.settings.title}</h3>
          <p>{say.settings.on(say.types[spec.type], spec.field && nameOf(spec.field))}</p>
          {style?.edited && (
            <p className={styles.alert} role="note">
              {say.settings.edited}
            </p>
          )}
          {spec.type !== 'single' && spec.breaks === 'recompute' && (
            <Button onPress={refresh}>
              {style?.edited ? say.settings.refreshErase : say.settings.refresh}
            </Button>
          )}
          <StyleFields
            {...{ spec, renderer, chosen, field, policy, theme, context, hasOldColors }}
            onChange={choose}
          >
            {limits && (
              <>
                <h3>{say.breaks.title}</h3>
                <BreaksField
                  {...{ bins, hasFailed, limits, renderer, theme }}
                  count={spec.classes - 1}
                  preview={(limits) => {
                    try {
                      return restyle.preview(
                        id,
                        key,
                        (spec) => void Object.assign(spec, toLimits(spec, limits)),
                      );
                    } catch {
                      return null;
                    }
                  }}
                  onCommit={(limits) => choose((spec) => void Object.assign(spec, toLimits(spec, limits)))}
                />
              </>
            )}
          </StyleFields>
        </>
      )}
      <Select
        label={say.legend.place}
        value={block.decor.legend}
        options={(['below', 'right', 'none'] as const).map((place) => ({
          value: place,
          label: say.legend.places[place],
        }))}
        onChange={(place) =>
          edit(say.steps.legend, (block) => {
            block.decor.legend = place;
          })
        }
      />
      <details>
        <summary>{say.advanced.title}</summary>
        <div className={styles.group}>
          {(section.chosen.isFiltered !== false || !!section.layer?.filters.length) && (
            <details>
              <summary>{say.advanced.layers}</summary>
              <FilterFields {...section} />
            </details>
          )}
          <RenderSection {...section} />
          <LabelsSection {...section} />
        </div>
      </details>
      {/* The last one: what it reads comes later. */}
      <Fold
        title={say.library.title}
        // Unfolded from the start when the layer has a style of the library: a new version of it may be told.
        isOpen={style?.from != null}
      >
        <OnDemand load={loadLibrary} notLoaded={say.library.notLoaded}>
          {({ StyleLibrary }) => (
            <StyleLibrary
              {...{ session, section, announce }}
              address={addressOf(chosen) as string}
              judge={(setting) => refusal(chosen, setting)}
            />
          )}
        </OnDemand>
      </Fold>
    </>
  );
}

type Asked = {
  id: string;
  key: string;
  mayRead: (layer: LayerFacts) => boolean;
  /** Null: nothing to count. */
  wanted: Pick<StyleSpec, 'field' | 'normalise'> | null;
  rows: string;
};
/** How many features have each value. None until they are there. */
function useBins({ live, start }: Pick<Maps, 'live' | 'start'>, { id, key, mayRead, wanted, rows }: Asked) {
  const [found, setFound] = useState<{ asked: string; bins: Bin[] | null } | null>(null);
  const may = useRef(mayRead);
  may.current = mayRead;
  const asked = JSON.stringify([wanted, rows]);
  useEffect(() => {
    const [wanted] = JSON.parse(asked) as [Asked['wanted']];
    if (!wanted?.field) return;
    const stop = new AbortController();
    const ask = async () => {
      // Only taken in its turn, as for the statistics.
      const [sdk, map] = await Promise.all([start(), live.withMap(id, async (map) => map)]);
      stop.signal.throwIfAborted();
      return sdk.binsOf(map, { key, mayRead: (layer) => may.current(layer) }, wanted, stop.signal);
    };
    ask().then(
      (bins) => stop.signal.aborted || setFound({ asked, bins }),
      () => stop.signal.aborted || setFound({ asked, bins: null }),
    );
    return () => stop.abort();
  }, [live, start, id, key, asked]);
  const isNow = found?.asked === asked;
  return { bins: (isNow && found.bins) || [], hasFailed: isNow && found.bins === null };
}
