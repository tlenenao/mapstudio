import {
  type AtlasPrint,
  type Block,
  type Definition,
  type DefinitionRecord,
  fixedTexts,
  framedMaps,
  hasMap,
  type JobPlan,
  pageOf,
} from '@mapstudio/core';
import { Banner, Button, Dialog, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import { nameOf } from '../editor/announce.ts';
import Launch from '../jobs/Launch.tsx';
import { createRequest } from '../persistence/api.ts';
import { createJobsClient } from '../persistence/jobs.ts';
import { store } from '../persistence/versions.ts';
import { texts } from '../texts/atlas.ts';
import { texts as common } from '../texts.ts';
import styles from './atlas.module.css';
import { type Entity, judged, type Order, refusalOf, zoningsOf } from './settings.ts';

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
// Whatever the case and the accents.
const folded = (words: string) => words.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const named = (blocks: readonly Block[]) => blocks.map((block) => `« ${nameOf(block)} »`).join(', ');

type Read = { record: DefinitionRecord; data: DataSession; refusal: string | null; own: string | null };
type Listed = { level: string; entities: readonly Entity[]; withoutCode: number };

async function nameIn({ parameters: { entity } }: Definition, { data, settings }: DataSession) {
  const zoning = settings.zonings.find(({ id }) => id === entity?.level);
  if (!entity || !zoning) return null;
  // Shared with the list of the panel.
  const rows = await data.entities(zoning, new AbortController().signal);
  return rows.find(({ code }) => code === entity.code)?.name ?? null;
}

/** The page that is edited is the model: three settings, all chosen already, then the agreement. */
export default function AtlasPanel({ session, saving, onClose }: ActionProps): ReactNode {
  const [client] = useState(() =>
    createJobsClient(createRequest({ auth: session.auth, fetch, tab: saving.tab })),
  );
  const [read, setRead] = useState<Read | null>(null);
  const [level, setLevel] = useState('');
  const [listed, setListed] = useState<Listed | null>(null);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [order, setOrder] = useState<Order>('name');
  const [search, setSearch] = useState('');
  const [failure, setFailure] = useState('');
  // Of each map of the page. Null: they are being read.
  const [prints, setPrints] = useState<AtlasPrint[] | null>(null);
  // That the texts which do not change were read again.
  const [isChecked, setChecked] = useState(false);
  const [plan, setPlan] = useState<JobPlan | null>(null);
  // Asks again after a failure.
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let isMounted = true;
    const load = async () => {
      try {
        // The service repeats what it holds.
        await store(saving);
      } catch {
        if (isMounted) setFailure(texts.notSaved);
        return;
      }
      try {
        const [record, data] = await Promise.all([saving.read(), session.openData()]);
        const refusal = refusalOf(record, data.settings);
        const own = refusal ? null : await nameIn(record.definition, data);
        if (!isMounted) return;
        setRead({ record, data, refusal, own });
        setLevel(zoningsOf(record.definition, data.settings)[0]?.id ?? '');
      } catch {
        if (isMounted) setFailure(texts.notRead);
      }
    };
    void load();
    return () => {
      isMounted = false;
    };
  }, [saving, session, turn]);

  useEffect(() => {
    setPrints(null);
    if (!read || read.refusal) return;
    const { definition } = read.record;
    if (!hasMap(definition)) return setPrints([]);
    const stop = new AbortController();
    // Heavy, with the SDK: only for a page that has a map.
    import('./maps.ts')
      .then(({ readPrints }) => readPrints(definition, read.data, stop.signal))
      .then(
        (found) => {
          if (stop.signal.aborted) return;
          if (typeof found === 'string') setFailure(found);
          else setPrints(found);
        },
        () => {
          if (!stop.signal.aborted) setFailure(texts.notRead);
        },
      );
    return () => stop.abort();
  }, [read]);

  const zonings = useMemo(() => (read ? zoningsOf(read.record.definition, read.data.settings) : []), [read]);
  useEffect(() => {
    const zoning = zonings.find(({ id }) => id === level);
    if (!read || read.refusal || !zoning) return;
    const stop = new AbortController();
    read.data.data.entities(zoning, stop.signal).then(
      (rows) => {
        if (stop.signal.aborted) return;
        const entities = rows.flatMap(({ code, name }) => (code ? [{ code, name }] : []));
        setListed({ level, entities, withoutCode: rows.length - entities.length });
        setLeft(new Set());
        setChecked(false);
      },
      () => {
        if (!stop.signal.aborted) setFailure(texts.notRead);
      },
    );
    return () => stop.abort();
  }, [read, zonings, level, turn]);

  const entities = listed?.level === level ? listed.entities : null;
  const chosen = useMemo(() => entities?.filter(({ code }) => !left.has(code)) ?? [], [entities, left]);
  // Of all of them, chosen or not: the list does not change with each box.
  const fixed = useMemo(() => {
    if (!read || !entities) return [];
    const names = entities.map(({ name }) => name);
    return fixedTexts(read.record.definition, read.own === null ? names : [...names, read.own]);
  }, [read, entities]);
  const { pages, refusal } = useMemo(
    () =>
      read && !read.refusal
        ? judged(
            read.record.definition,
            read.data.settings,
            zonings.find(({ id }) => id === level),
            chosen,
          )
        : { pages: 0, refusal: null },
    [read, zonings, level, chosen],
  );
  const shown = useMemo(() => {
    const words = folded(search.trim());
    return entities?.filter(({ code, name }) => folded(`${name} ${code}`).includes(words)) ?? [];
  }, [entities, search]);

  const back = useCallback(() => setPlan(null), []);
  if (plan) return <Launch client={client} plan={plan} onStarted={onClose} onClose={back} />;

  const next = () => {
    if (!read || !prints) return;
    const { id: definition, revision } = read.record;
    const codes = chosen.map(({ code }) => code);
    setPlan({
      ...{ kind: 'atlas', definition, revision, level, order, codes },
      ...(prints.length > 0 && { prints }),
    });
  };
  const again = () => {
    setFailure('');
    setTurn((count) => count + 1);
  };
  /** Those that are shown only: a search chooses among the others. */
  const choose = (isChosen: boolean) =>
    setLeft((before) => {
      const codes = shown.map(({ code }) => code);
      return isChosen ? before.difference(new Set(codes)) : before.union(new Set(codes));
    });
  const toggle = (code: string) => setLeft((before) => before.symmetricDifference(new Set([code])));
  const isReady = entities !== null && prints !== null && !failure;
  const lasting = read?.refusal ?? null;
  const maps = framedMaps(read ? pageOf(read.record.definition, 0).blocks : []);
  const isToCheck = fixed.length > 0 && !isChecked;
  return (
    <Dialog
      title={texts.title}
      isOpen
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{texts.close}</Button>
          {failure ? (
            <Button variant="primary" onPress={again}>
              {texts.again}
            </Button>
          ) : (
            !lasting && (
              <Button variant="primary" isDisabled={!isReady || refusal !== null || isToCheck} onPress={next}>
                {texts.next}
              </Button>
            )
          )}
        </>
      }
    >
      <div className={styles.panel}>
        <p>{texts.help}</p>
        {(failure || lasting) && <Banner tone="error">{failure || lasting}</Banner>}
        {!failure && !lasting && (
          <>
            {zonings.length > 0 && (
              <Select
                label={texts.zoning}
                value={level}
                options={zonings.map(({ id, plural }) => ({ value: id, label: capital(plural) }))}
                onChange={setLevel}
              />
            )}
            {entities && (
              <fieldset className={styles.entities}>
                <legend>{texts.entities}</legend>
                <TextField label={texts.search} value={search} onChange={setSearch} />
                <div className={styles.line}>
                  <Button onPress={() => choose(true)}>{texts.all}</Button>
                  <Button onPress={() => choose(false)}>{texts.none}</Button>
                  <span role="status">{search.trim() ? texts.found(shown.length) : ''}</span>
                </div>
                {/* A list that scrolls is reached by its boxes. */}
                <ul className={styles.list}>
                  {shown.map(({ code, name }) => (
                    <li key={code}>
                      <label>
                        <input type="checkbox" checked={!left.has(code)} onChange={() => toggle(code)} />
                        {name}
                      </label>
                    </li>
                  ))}
                </ul>
                {listed && listed.withoutCode > 0 && <p>{common.entities.withoutCode(listed.withoutCode)}</p>}
              </fieldset>
            )}
            <Select
              label={texts.order}
              value={order}
              options={[
                { value: 'name', label: texts.orders.name },
                { value: 'code', label: texts.orders.code },
              ]}
              onChange={setOrder}
            />
            {maps.framed.length > 0 && (
              <p>
                {[
                  texts.framing.all,
                  ...(maps.replaced.length > 0 ? [texts.framing.replaced(named(maps.replaced))] : []),
                  ...(maps.kept.length > 0 ? [texts.framing.kept(named(maps.kept))] : []),
                ].join(' ')}
              </p>
            )}
            {fixed.length > 0 && (
              <section className={styles.fixed} aria-labelledby="atlas-fixed">
                <Banner tone="warning">
                  <span id="atlas-fixed">{texts.fixed(fixed.length)}</span>
                </Banner>
                <ul>
                  {fixed.map((text) => (
                    <li key={text}>« {text} »</li>
                  ))}
                </ul>
                <label>
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={({ target }) => setChecked(target.checked)}
                  />
                  {fixed.length > 1 ? texts.areRight : texts.isRight}
                </label>
              </section>
            )}
            <p role="status">
              {isReady
                ? (refusal ?? texts.chosen(chosen.length, pages))
                : entities
                  ? texts.maps
                  : texts.working}
            </p>
          </>
        )}
      </div>
    </Dialog>
  );
}
