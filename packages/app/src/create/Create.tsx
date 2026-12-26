import type { Entity, Zoning } from '@mapstudio/core';
import { asksFor, variantsOf } from '@mapstudio/core';
import { createTrust, type DataClient } from '@mapstudio/data';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import type { DataSession } from '../data/open.ts';
import { OnDemand } from '../OnDemand.tsx';
import { Unavailable, useAnswer } from '../SignedIn.tsx';
import type { Session } from '../session.ts';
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

const loadModel = () => import('../models/UseModel.tsx');
// Beside the subjects: without it, they still lead to a page.
const ModelList = lazy(() => import('../models/ModelList.tsx').catch(() => ({ default: () => null })));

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
  const isPlaced = flow.period !== null || entity !== null;
  const choice = useMemo(
    () => subject && { subject, entity, period: PERIODS[flow.period ?? firstPeriod(subject, settings)] },
    [subject, entity, flow.period, settings],
  );
  // The forms first: a map asks for more groups than bars.
  const pages = useMemo(
    () =>
      isLoaded && choice && isKnown
        ? variantsOf({ ...choice, format: 'a4-portrait' }, catalogueOf(settings)).map(dataOf)
        : [],
    [isLoaded, choice, isKnown, settings],
  );
  // Without waiting for the forms: they change neither the indicators nor their layers.
  useEffect(() => {
    if (choice) loadLayers(session, asksFor(choice, catalogueOf(settings)));
  }, [choice, session, settings]);

  const go = (changes: Partial<Flow>, replace = false) =>
    navigate(addressOf({ ...flow, back: null, ...changes }), { replace });
  function shown(): ReactNode {
    if (step === 'subject' || !subject || !choice) return <SubjectStep offered={settings} flow={flow} />;
    if (step === 'place')
      return (
        <PlaceStep
          {...{ settings, flow, subject, entities, isKnown }}
          onChange={(changes) => go({ ...changes, back: 'place' }, true)}
          onNext={(period) => go({ period, back: format && 'format' })}
        />
      );
    if (step === 'format' || !format) return <FormatStep flow={flow} />;
    if (isWaiting) return <p role="status">{texts.loading}</p>;
    return (
      <OnDemand load={loadVariants} notLoaded={say.notLoaded}>
        {({ VariantStep }) => (
          <VariantStep
            // Nothing of another choice stays on the screen.
            key={search}
            {...{ session, entityName: name, back: addressOf({ ...flow, back: 'place' }) }}
            choice={{ ...choice, format }}
          />
        )}
      </OnDemand>
    );
  }
  return (
    <main className={styles.screen}>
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
