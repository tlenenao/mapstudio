import type { Entity, Zoning } from '@mapstudio/core';
import { asksFor, variantsOf } from '@mapstudio/core';
import { createTrust, type DataClient } from '@mapstudio/data';
import { Button } from '@mapstudio/ui';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { DataSession } from '../data/open.ts';
import { OnDemand } from '../OnDemand.tsx';
import { HelpButton } from '../onboarding/HelpButton.tsx';
import { Unavailable, useAnswer } from '../SignedIn.tsx';
import { firstSkinOf, type Session } from '../session.ts';
import { createTexts as say } from '../texts/create.ts';
import { texts } from '../texts.ts';
import styles from './create.module.css';
import { FormatStep } from './FormatStep.tsx';
import {
  addressOf,
  catalogueOf,
  type Flow,
  firstPeriod,
  leftOut,
  PERIODS,
  readFlow,
  STEPS,
  stepOf,
  subjectsOf,
} from './flow.ts';
import { PlaceStep } from './PlaceStep.tsx';
import { dataOf, loadLayers, loadVariants, Preload } from './preload.ts';
import { SubjectStep } from './SubjectStep.tsx';
import type { Checked } from './webmap.ts';

const loadModel = () => import('../models/UseModel.tsx');
// Beside the subjects: without it, they still lead to a page.
const ModelList = lazy(() => import('../models/ModelList.tsx').catch(() => ({ default: () => null })));

/** How long the pages wait for the map, before they come without it. */
const PATIENCE_MS = 5000;
// The keyboard and the screen readers follow from one step to the next.
const focus = (heading: HTMLElement | null) => heading?.focus();

type Rows = Awaited<ReturnType<DataClient['entities']>>;
/** The lists of entities, and the name of this one: nothing of the address is asked for before it is found there. */
function useEntityName(data: DataClient, zonings: readonly Zoning[], entity: Entity | null) {
  const [lists, setLists] = useState<ReadonlyMap<string, Rows | 'unread'>>(new Map());
  const entities = useCallback<DataClient['entities']>(
    async (zoning, signal) => {
      const keep = (rows: Rows | 'unread') => setLists((lists) => new Map(lists).set(zoning.id, rows));
      try {
        const rows = await data.entities(zoning, signal);
        keep(rows);
        return rows;
      } catch (error) {
        keep('unread');
        throw error;
      }
    },
    [data],
  );
  const zoning = zonings.find(({ id }) => id === entity?.level);
  useEffect(() => {
    // The client keeps the list: whoever asks next has the same.
    if (zoning) entities(zoning, new AbortController().signal).catch(() => {});
  }, [zoning, entities]);
  const rows = entity && lists.get(entity.level);
  const name = typeof rows === 'object' ? rows?.find(({ code }) => code === entity?.code)?.name : undefined;
  return { entities, name, isWaiting: entity !== null && rows === undefined };
}

/** What the Portal says of the web map chosen. Null: none, or not known yet. The function asks again. */
function useWebmap(session: DataSession, webmap: string | null): [Checked | null, () => void] {
  const [known, setKnown] = useState<{ webmap: string; checked: Checked } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (webmap === null) return;
    const stop = new AbortController();
    import('./webmap.ts')
      .then(({ checkWebmap, clientOf }) =>
        checkWebmap(clientOf(session), webmap, session.settings, stop.signal),
      )
      .catch((): Checked => ({ refused: 'unread' }))
      .then((checked) => stop.signal.aborted || setKnown({ webmap, checked }));
    return () => stop.abort();
  }, [session, webmap, tries]);
  const again = () => {
    setKnown(null);
    setTries((count) => count + 1);
  };
  return [known && known.webmap === webmap ? known.checked : null, again];
}

function Steps({ session }: { session: DataSession }): ReactNode {
  const { settings, data, portalUrl } = session;
  const search = useSearch();
  const [, navigate] = useLocation();
  const flow = useMemo(
    () => readFlow(search, settings, createTrust([portalUrl, ...settings.trustedUrls])),
    [search, settings, portalUrl],
  );
  const { subject, entity, format } = flow;
  const { entities, name, isWaiting } = useEntityName(data, settings.zonings, entity);
  const isKnown = entity === null || name !== undefined;
  const last = subject && !isKnown && !isWaiting ? 'place' : stepOf({ ...flow, back: null });
  const asked = stepOf(flow);
  const step = STEPS.indexOf(asked) > STEPS.indexOf(last) ? last : asked;

  const [isLoaded, setLoaded] = useState(false);
  useEffect(() => {
    // The last step says it if this fails, and tries again.
    if (subject)
      loadVariants().then(
        () => setLoaded(true),
        () => {},
      );
  }, [subject]);
  const [checked, checkAgain] = useWebmap(session, flow.webmap);
  // The choices whose pages came without their map. They stay so until the person asks: one may be being chosen.
  const [late, setLate] = useState<string | null>(null);
  const isLate = late === search;
  const isAwaited = step === 'variant' && flow.webmap !== null && !checked;
  useEffect(() => {
    if (!isAwaited) return;
    const timer = setTimeout(() => setLate(search), PATIENCE_MS);
    return () => clearTimeout(timer);
  }, [isAwaited, search]);
  const webmap = checked && 'title' in checked && !isLate ? flow.webmap : null;
  const isPlaced = flow.period !== null || entity !== null;
  const choice = useMemo(
    () =>
      subject && {
        ...{ subject, entity, webmap },
        period: PERIODS[flow.period ?? firstPeriod(subject, settings)],
      },
    [subject, entity, webmap, flow.period, settings],
  );
  // The forms first: a map asks for more groups than bars.
  const pages = useMemo(
    () =>
      isLoaded && choice && isKnown
        ? variantsOf({ ...choice, format: 'a4-portrait' }, catalogueOf(settings, webmap)).map(dataOf)
        : [],
    [isLoaded, choice, isKnown, webmap, settings],
  );
  // Without waiting for the forms: they change neither the indicators nor their layers.
  useEffect(() => {
    if (choice) loadLayers(session, asksFor(choice, catalogueOf(settings, webmap)));
  }, [choice, webmap, session, settings]);

  const go = (changes: Partial<Flow>, replace = false) =>
    navigate(addressOf({ ...flow, back: null, ...changes }), { replace });
  function shown(): ReactNode {
    if (step === 'subject' || !subject || !choice)
      return (
        <SubjectStep
          {...{ session, flow }}
          offered={settings}
          onMap={(webmap) => {
            // The same one, chosen again: its address does not change.
            if (webmap === flow.webmap) checkAgain();
            go({ webmap, back: 'subject' }, true);
          }}
        />
      );
    if (step === 'place')
      return (
        <PlaceStep
          {...{ settings, flow, subject, entities, isKnown }}
          onChange={(changes) => go({ ...changes, back: 'place' }, true)}
          onNext={(period) => go({ period, back: format && 'format' })}
        />
      );
    if (step === 'format' || !format) return <FormatStep flow={flow} />;
    if (isWaiting || (isAwaited && !isLate)) return <p role="status">{texts.loading}</p>;
    return (
      <OnDemand load={loadVariants} notLoaded={say.notLoaded}>
        {({ VariantStep }) => (
          <VariantStep
            // Nothing of another choice stays on the screen.
            key={`${search} ${webmap}`}
            // Of the settings read since: a charter may have been published.
            firstSkin={firstSkinOf(settings.skins)}
            {...{ session, entityName: name, back: addressOf({ ...flow, back: 'place' }) }}
            choice={{ ...choice, format }}
          />
        )}
      </OnDemand>
    );
  }
  return (
    <main className={styles.screen} data-tour="way">
      <header className={styles.header}>
        <Link href="/">{say.library}</Link>
        <nav aria-label={say.way}>
          <ol className={styles.way}>
            {STEPS.map((one) => (
              <li key={one} aria-current={one === step ? 'step' : undefined}>
                {one !== step && STEPS.indexOf(one) <= STEPS.indexOf(last) ? (
                  <Link href={addressOf({ ...flow, back: one === last ? null : one })}>{say.short[one]}</Link>
                ) : (
                  say.short[one]
                )}
              </li>
            ))}
          </ol>
        </nav>
        <HelpButton auth={session.auth} />
      </header>
      {subjectsOf(settings).length === 0 ? (
        <>
          <h1 ref={focus} tabIndex={-1}>
            {say.titles.subject}
          </h1>
          <p>{say.noSubject}</p>
          <p>
            <Link href="/">{say.toLibrary}</Link>
          </p>
        </>
      ) : (
        <>
          <div>
            <h1 key={step} ref={focus} tabIndex={-1}>
              {say.titles[step]}
            </h1>
            <p className={styles.hint}>{say.hints[step]}</p>
            {leftOut(search, flow).map((what) => (
              <p key={what}>{say.leftOut[what]}</p>
            ))}
            {flow.webmap !== null && (
              <p role="status">
                {!checked
                  ? isLate
                    ? say.map.late
                    : say.map.checking
                  : 'title' in checked
                    ? say.map.chosen(checked.title)
                    : say.map.refused[checked.refused]}
              </p>
            )}
            {(checked ? 'refused' in checked && checked.refused === 'unread' : isLate) && (
              <Button
                onPress={() => {
                  // The pages that are there stay.
                  if (step === 'variant') setLate(search);
                  checkAgain();
                  focus(document.querySelector('main h1'));
                }}
              >
                {say.retry}
              </Button>
            )}
            {isLate && checked && 'title' in checked && (
              <Button
                onPress={() => {
                  setLate(null);
                  // The button goes away.
                  focus(document.querySelector('main h1'));
                }}
              >
                {say.map.take}
              </Button>
            )}
            {flow.isFilterLeft && <p>{say.filterLeft(entity && { name: name ?? null })}</p>}
          </div>
          {shown()}
        </>
      )}
      {(step === 'subject' || !subject) && (
        <Suspense>
          <ModelList auth={session.auth} />
        </Suspense>
      )}
      {isPlaced &&
        pages.map((page) => <Preload key={page.template.ref} session={session} definition={page} />)}
    </main>
  );
}

/** From a subject, or a model, to an infographic open in the editor. The address holds every answer. */
export default function Create({ session }: { session: Session }): ReactNode {
  const data = useAnswer(session.openData);
  const model = new URLSearchParams(useSearch()).get('model');
  if (data !== 'waiting' && data.failed) return <Unavailable error={data.error} />;
  if (data !== 'waiting' && model === null) return <Steps session={data.value} />;
  if (data !== 'waiting')
    return (
      <main className={styles.screen}>
        <OnDemand load={loadModel} notLoaded={say.notLoaded}>
          {({ default: UseModel }) => <UseModel key={model} id={model ?? ''} session={data.value} />}
        </OnDemand>
      </main>
    );
  return (
    <main>
      <p role="status">{texts.loading}</p>
    </main>
  );
}
