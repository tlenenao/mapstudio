import {
  type Answers,
  type Entity,
  formatRange,
  fromModel,
  type Indicator,
  type ModelRecord,
  type Period,
  resolvePeriod,
} from '@mapstudio/core';
import { Banner, Button, Select } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { zoningsOf } from '../atlas/settings.ts';
import styles from '../create/create.module.css';
import { PERIODS } from '../create/flow.ts';
import type { DataSession } from '../data/open.ts';
import { todayIn } from '../data/today.ts';
import { protectedIn, useVersions } from '../data/useBlockData.ts';
import { nameOf } from '../editor/announce.ts';
import { OnDemand } from '../OnDemand.tsx';
import { codeOf, createRequest, mayBeCreated } from '../persistence/api.ts';
import { createModels, type Models } from '../persistence/models.ts';
import { useAnswer } from '../SignedIn.tsx';
import { problemOf } from '../save/cause.tsx';
import { createTexts } from '../texts/create.ts';
import { libraryTexts } from '../texts/library.ts';
import { modelTexts as say } from '../texts/models.ts';
import { sentence, texts } from '../texts.ts';
import { type Place, placesIn, refusedIn } from './reach.ts';

const loadPicker = () => import('../data/EntityPicker.tsx');
const focus = (heading: HTMLElement | null) => heading?.focus();
const { month, quarter, year } = texts.blocks.periods;
const PERIOD_NAMES = { month, quarter, year, '12-months': say.lastMonths };
const WITHDRAWN = 'none';
const refOf = ({ id, version }: Indicator) => `${id}@${version}`;
const key = (one: Period | Entity | null) => JSON.stringify(one);

/** What the person chose themselves, on a reading that another version replaces. */
type Chosen = Partial<Answers>;

function Form({
  models,
  model: { id, version, name, description, asks, definition },
  session,
  chosen: before,
  onChanged,
}: {
  models: Models;
  model: ModelRecord;
  session: DataSession;
  /** Read again: another version was published since the first reading. */
  chosen: Chosen | null;
  onChanged: (chosen: Chosen) => void;
}): ReactNode {
  const { settings } = session;
  const [, navigate] = useLocation();
  const usual = definition.parameters;
  const [entity, setEntity] = useState<Entity | null>(() => {
    const isOffered =
      asks.includes('entity') &&
      zoningsOf(definition, settings).some(({ id }) => id === before?.entity?.level);
    return (isOffered && before?.entity) || usual.entity;
  });
  const [period, setPeriod] = useState<Period>((asks.includes('period') && before?.period) || usual.period);
  const [chosen, setChosen] = useState<Answers['layers']>(before?.layers ?? {});
  const [places, setPlaces] = useState<readonly Place[] | null>(null);
  const [message, setMessage] = useState<{ text: string; action?: ReactNode } | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  // Before the next render as well: a second press would create a second infographic.
  const busy = useRef(false);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const versions = useVersions(session, definition);
  const known = useMemo(() => {
    const all = [...versions];
    if (all.some(([, one]) => one.status === 'loading')) return null;
    return new Map(all.flatMap(([ref, one]) => (one.status === 'ready' ? [[ref, one.indicator]] : [])));
  }, [versions]);
  useEffect(() => {
    if (!known) return;
    let isLast = true;
    const isAsked = asks.includes('layers');
    refusedIn(session, definition, known).then(
      (refused) => isLast && setPlaces(placesIn(definition, settings, { known, refused, isAsked })),
    );
    return () => {
      isLast = false;
    };
  }, [known, session, settings, definition, asks]);

  const answers = useMemo((): Answers => {
    const layers = (places ?? []).flatMap(({ ref, candidates, isMissing }): [string, string | null][] => {
      const usual = isMissing ? (candidates[0] ?? null) : ref;
      const own = chosen[ref];
      const isOffered = own === null ? isMissing : own === ref ? !isMissing : candidates.includes(own ?? '');
      const taken = Object.hasOwn(chosen, ref) && isOffered ? (own ?? null) : usual;
      return taken === ref ? [] : [[ref, taken]];
    });
    return { entity, period, layers: Object.fromEntries(layers) };
  }, [places, chosen, entity, period]);
  const page = useMemo(() => fromModel(definition, answers), [definition, answers]);
  const indicatorOf = useCallback(
    (ref: string) => known?.get(ref) ?? settings.indicators.find((one) => refOf(one) === ref),
    [known, settings],
  );
  const hidden = useMemo(() => {
    const blocks = protectedIn(page, indicatorOf, settings);
    return page.pages.flatMap((one) =>
      one.blocks.flatMap((block) => (blocks.has(block.id) ? [nameOf(block)] : [])),
    );
  }, [page, indicatorOf, settings]);

  const zonings = asks.includes('entity') ? zoningsOf(page, settings) : [];
  const periods = (Object.keys(PERIODS) as (keyof typeof PERIODS)[]).map((id) => ({
    ...{ value: key(PERIODS[id]), label: PERIOD_NAMES[id] },
  }));
  if (!periods.some(({ value }) => value === key(usual.period)))
    periods.unshift({ value: key(usual.period), label: say.ofModel });
  const nameOfRef = (ref: string) => indicatorOf(ref)?.name ?? say.unknown;
  const blocksOf = ({ blocks }: Place) =>
    definition.pages.flatMap((one) =>
      one.blocks.flatMap((block) => (blocks.includes(block.id) ? [nameOf(block)] : [])),
    );

  const create = async () => {
    if (busy.current) return;
    busy.current = true;
    setIsCreating(true);
    setMessage(null);
    try {
      const made = await models.use(id, { version, answers });
      if (isShown.current) navigate(`/e/${made}`);
    } catch (error) {
      const code = codeOf(error);
      if (code === 'conflict')
        return onChanged({
          ...(key(entity) !== key(usual.entity) && { entity }),
          ...(key(period) !== key(usual.period) && { period }),
          layers: chosen,
        });
      const seeIt = <Link href="/">{createTexts.toLibrary}</Link>;
      if (mayBeCreated(error)) setMessage({ text: createTexts.perhapsCreated, action: seeIt });
      else if (code === 'not-found') setMessage({ text: say.gone });
      else if (code === 'style-refused' || code === 'map-refused') setMessage({ text: say.refusedMap });
      else setMessage(problemOf(error, libraryTexts.notCreated));
    }
    busy.current = false;
    setIsCreating(false);
  };

  const isMissing = places?.some((place) => place.isMissing) ?? false;
  const isEmpty = places?.length === 0 && zonings.length === 0 && !asks.includes('period');
  return (
    <>
      <div>
        <h1 ref={focus} tabIndex={-1}>
          {name}
        </h1>
        {description && <p className={styles.hint}>{description}</p>}
        {places && <p className={styles.hint}>{isEmpty ? say.nothing : say.ready}</p>}
      </div>
      {before && <Banner tone="info">{say.changed}</Banner>}
      {!isEmpty && (
        <div className={styles.place}>
          {zonings.length > 0 && (
            <section className={styles.panel}>
              <h2 tabIndex={-1}>{say.where}</h2>
              <OnDemand load={loadPicker} notLoaded={texts.entities.notLoaded}>
                {({ EntityPicker }) => (
                  <EntityPicker
                    {...{ zonings, entities: session.data.entities, value: entity, onChange: setEntity }}
                  />
                )}
              </OnDemand>
              {!entity && <p className={styles.note}>{say.everywhere}</p>}
            </section>
          )}
          {asks.includes('period') && (
            <section className={styles.panel}>
              <h2>{say.when}</h2>
              <Select
                label={say.period}
                value={key(period)}
                options={periods}
                onChange={(value) => setPeriod(JSON.parse(value))}
              />
              <p className={styles.note}>
                {sentence(formatRange(resolvePeriod(period, todayIn(settings.timeZone).toString())))}
              </p>
            </section>
          )}
          {places && places.length > 0 && (
            <section className={styles.panel}>
              <h2>{say.data}</h2>
              {isMissing && <Banner tone="warning">{say.missing}</Banner>}
              {places.map((place) => {
                const { ref, candidates, isMissing } = place;
                const label = isMissing ? say.insteadOf : say.dataOf;
                const options = [...(isMissing ? [] : [ref]), ...candidates].map((value) => ({
                  value,
                  label: nameOfRef(value),
                }));
                if (isMissing) options.push({ value: WITHDRAWN, label: say.withdraw });
                const taken = Object.hasOwn(answers.layers, ref) ? answers.layers[ref] : ref;
                return (
                  <Select
                    key={ref}
                    label={label(nameOfRef(ref))}
                    value={taken ?? WITHDRAWN}
                    options={options}
                    onChange={(value) =>
                      setChosen((before) => ({ ...before, [ref]: value === WITHDRAWN ? null : value }))
                    }
                    description={say.concerns(blocksOf(place))}
                  />
                );
              })}
            </section>
          )}
        </div>
      )}
      {places && hidden.length > 0 && <Banner tone="warning">{say.protected(hidden)}</Banner>}
      <p role="status" className={styles.note}>
        {isCreating ? say.creating : places ? '' : say.checking}
      </p>
      {message && (
        <Banner tone="error" action={message.action}>
          {message.text}
        </Banner>
      )}
      <div>
        <Button variant="primary" isDisabled={!places || isCreating} onPress={() => void create()}>
          {say.create}
        </Button>
      </div>
    </>
  );
}

function Reading({
  onAgain,
  ...props
}: { id: string; onAgain: () => void } & Pick<
  Parameters<typeof Form>[0],
  'models' | 'session' | 'chosen' | 'onChanged'
>): ReactNode {
  const { id, models } = props;
  const read = useCallback(() => models.read(id), [models, id]);
  const answer = useAnswer(read);
  if (answer === 'waiting') return <p role="status">{texts.loading}</p>;
  if (!answer.failed) return <Form model={answer.value} {...props} />;
  const { error } = answer;
  const again = <Button onPress={onAgain}>{say.retry}</Button>;
  const { text, action } = ['not-found', 'invalid'].includes(codeOf(error))
    ? { text: say.gone, action: null }
    : problemOf(error, say.notRead, again);
  return (
    <>
      <h1 ref={focus} tabIndex={-1}>
        {say.start}
      </h1>
      <Banner tone="error" action={action}>
        {text}
      </Banner>
      <p>
        <Link href="/new">{say.otherStart}</Link>
      </p>
    </>
  );
}

/** From a model to an infographic open in the editor: only what the model asks, all of it filled already. */
export default function UseModel({ id, session }: { id: string; session: DataSession }): ReactNode {
  const [models] = useState(() =>
    createModels(createRequest({ auth: session.auth, fetch, tab: crypto.randomUUID() })),
  );
  const [turn, setTurn] = useState<{ count: number; chosen: Chosen | null }>({ count: 0, chosen: null });
  return (
    <>
      <header className={styles.header}>
        <Link href="/">{say.library}</Link>
      </header>
      <Reading
        key={turn.count}
        {...{ id, models, session, chosen: turn.chosen }}
        onAgain={() => setTurn(({ count, chosen }) => ({ count: count + 1, chosen }))}
        onChanged={(chosen) => setTurn(({ count }) => ({ count: count + 1, chosen }))}
      />
    </>
  );
}
