import {
  type DefinitionRecord,
  type Finding,
  fromModel,
  keptTexts,
  type ModelAsk,
  type ModelScope,
  type ModelSummary,
  modelOf,
} from '@mapstudio/core';
import { createPortalClient, type PortalGroup } from '@mapstudio/data';
import { Banner, Button, Dialog, Select, TextField } from '@mapstudio/ui';
import { lazy, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import { nameOf } from '../editor/announce.ts';
import { ApiFailure, codeOf, createRequest, mayBeCreated } from '../persistence/api.ts';
import { createModels } from '../persistence/models.ts';
import { store } from '../persistence/versions.ts';
import { causeOf } from '../save/cause.tsx';
import { groupsOf } from '../share/groups.ts';
import { modelTexts as say } from '../texts/models.ts';
import styles from './models.module.css';

// Not loaded: said as a page that could not be drawn.
const Check = lazy(() =>
  import('./Check.tsx').catch((): { default: typeof import('./Check.tsx').default } => ({
    default: function NotLoaded({ onChecked }) {
      useEffect(() => onChecked(null), [onChecked]);
      return null;
    },
  })),
);

// Those of the service.
const [LONGEST_NAME, LONGEST_DESCRIPTION] = [120, 500];
const ASKS: readonly ModelAsk[] = ['entity', 'period', 'layers'];
const NEW = 'new';
/** `personal`, `organisation`, or the identifier of a group. */
const scopeOf = ({ scope, group }: Pick<ModelSummary, 'scope' | 'group'>): string => group ?? scope;

type Read = {
  record: DefinitionRecord;
  data: DataSession;
  /** Those that this person may change. */
  models: readonly ModelSummary[];
  entity: string | null;
};
async function entityIn({ definition }: DefinitionRecord, { data, settings }: DataSession) {
  const { entity } = definition.parameters;
  const zoning = settings.zonings.find(({ id }) => id === entity?.level);
  if (!entity || !zoning) return null;
  const rows = await data.entities(zoning, new AbortController().signal);
  return rows.find(({ code }) => code === entity.code)?.name ?? null;
}

/** The page that is edited becomes a model, once what stays in it was shown. */
export default function SaveModel({ id, session, saving, onClose }: ActionProps): ReactNode {
  const { auth, rights } = session;
  const [client] = useState(() => createModels(createRequest({ auth, fetch, tab: saving.tab })));
  const [read, setRead] = useState<Read | null>(null);
  const [groups, setGroups] = useState<readonly PortalGroup[] | null | 'waiting'>('waiting');
  const [target, setTarget] = useState(NEW);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [asks, setAsks] = useState<ReadonlySet<ModelAsk>>(new Set(['entity', 'period']));
  const [scope, setScope] = useState('personal');
  const [failure, setFailure] = useState('');
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  /** Of the model whose scope is still to be changed. */
  const [half, setHalf] = useState<{ id: string; version: number } | null>(null);
  const [done, setDone] = useState('');
  /** Of these asks. Null: not known yet. */
  const [checked, setChecked] = useState<{ blocking: Finding[] | null } | null>(null);
  // Reads the page again after a failure, or a change made elsewhere.
  const [turn, setTurn] = useState(0);
  // A second press before the next render would save twice.
  const busy = useRef(false);

  useEffect(() => {
    let isMounted = true;
    const load = async () => {
      try {
        // The service makes the model from what it holds.
        await store(saving);
      } catch {
        if (isMounted) setFailure(say.notSaved);
        return;
      }
      try {
        const [record, data, models] = await Promise.all([
          ...([saving.read(), session.openData(), client.list()] as const),
        ]);
        const entity = await entityIn(record, data);
        if (!isMounted) return;
        setRead({ record, data, entity, models: models.filter(({ canEdit }) => canEdit) });
        const { title } = record.definition;
        // What the person typed stays.
        setName((typed) => typed || (title.mode === 'locked' ? title.text.slice(0, LONGEST_NAME) : ''));
      } catch {
        if (isMounted) setFailure(say.notOpened);
      }
    };
    void load();
    return () => {
      isMounted = false;
    };
  }, [saving, session, client, turn]);

  const data = read?.data;
  useEffect(() => {
    if (!data) return;
    let isMounted = true;
    const { portalUrl, settings } = data;
    const trustedUrls = [portalUrl, ...settings.trustedUrls];
    groupsOf(createPortalClient({ tokens: auth, portalUrl, trustedUrls })).then(
      (groups) => isMounted && setGroups(groups),
    );
    return () => {
      isMounted = false;
    };
  }, [data, auth]);

  const own = read?.models.find((one) => one.id === target) ?? null;
  // Its next version goes to everyone at once.
  const isForAll = own?.scope === 'organisation';
  const isToCheck = isForAll || scope === 'organisation';
  const model = useMemo(() => read && modelOf(read.record.definition, [...asks]), [read, asks]);
  const kept = useMemo(() => (read && model ? keptTexts(model, read.entity) : []), [read, model]);
  /** An address is not one of them: see `noCode`. */
  const dropped = useMemo(() => {
    const known = new Set(kept.map(({ text }) => text));
    return read ? keptTexts(read.record.definition, null).filter(({ text }) => !known.has(text)) : [];
  }, [read, kept]);
  /** As the author would make it now: what overflows does so with real figures. */
  const sample = useMemo(() => {
    if (!read || !model) return null;
    const { entity, period } = read.record.definition.parameters;
    return fromModel(model, { entity, period, layers: {} });
  }, [read, model]);
  const [onChecked] = useState(() => (blocking: Finding[] | null) => setChecked({ blocking }));

  const choose = (id: string) => {
    setTarget(id);
    setChecked(null);
    const one = read?.models.find((model) => model.id === id);
    setScope(one ? scopeOf(one) : 'personal');
    if (!one) return;
    setName(one.name);
    setDescription(one.description);
    setAsks(new Set(one.asks));
  };
  const toggle = (ask: ModelAsk) => {
    setAsks((before) => before.symmetricDifference(new Set([ask])));
    setChecked(null);
  };

  const scopeFor = (version: number): ModelScope => {
    if (scope === 'personal') return { scope };
    return scope === 'organisation' ? { scope, version } : { scope: 'group', group: scope };
  };
  const share = async (made: { id: string; version: number }) => {
    try {
      await client.setScope(made.id, scopeFor(made.version));
      setHalf(null);
      setDone(say.saved(name.trim(), made.version));
    } catch (error) {
      setHalf(made);
      setFailure(say.onlySaved(causeOf(codeOf(error))));
    }
  };
  const save = async () => {
    if (!read) return;
    const { definition, revision } = read.record;
    const isMoved = own !== null && !isForAll && scope !== scopeOf(own);
    // The new version is never shown to those who are about to lose it.
    if (isMoved && scope !== 'organisation')
      try {
        await client.setScope(own.id, scopeFor(own.version));
        setRead({
          ...read,
          models: read.models.map((one) =>
            one === own
              ? {
                  ...one,
                  scope: scope === 'personal' ? 'personal' : 'group',
                  group: scope === 'personal' ? null : scope,
                }
              : one,
          ),
        });
      } catch (error) {
        return setFailure(say.notShared(causeOf(codeOf(error))));
      }
    try {
      const body = { definition: id, revision, name: name.trim(), description: description.trim() };
      const made = await client.save({ ...body, asks: ASKS.filter((ask) => asks.has(ask)) }, own?.id);
      if (own ? isMoved && scope === 'organisation' : scope !== 'personal') return await share(made);
      setDone(say.saved(name.trim(), made.version));
    } catch (error) {
      const { code, block } = error instanceof ApiFailure ? error : { code: null, block: null };
      const image = definition.pages.flatMap(({ blocks }) => blocks).find((one) => one.id === block);
      if (code === 'conflict') {
        setNote(say.pageChanged);
        setRead(null);
        setChecked(null);
        setTurn((count) => count + 1);
      } else if (image) setFailure(say.hiddenImage(nameOf(image)));
      else if (mayBeCreated(error)) setFailure(say.perhaps);
      else setFailure(say.notDone(causeOf(code)));
    }
  };
  const once = async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setIsSaving(true);
    setFailure('');
    setNote('');
    await work();
    busy.current = false;
    setIsSaving(false);
  };
  const again = () => {
    setFailure('');
    setTurn((count) => count + 1);
  };

  const words = name.trim();
  const errors = {
    name: words ? (words.length > LONGEST_NAME ? say.longName(LONGEST_NAME) : null) : say.noName,
    description: description.trim().length > LONGEST_DESCRIPTION ? say.longName(LONGEST_DESCRIPTION) : null,
  };
  const blocking = isToCheck ? (checked?.blocking ?? []) : [];
  const blocks = read?.record.definition.pages.flatMap((page) => page.blocks) ?? [];
  const pointOf = ({ block, rule }: Finding) => {
    const one = blocks.find(({ id }) => id === block);
    const what = say.rules[rule];
    return `${one ? nameOf(one) : say.wholePage}${what ? ` (${what})` : ''}`;
  };
  const refusal = !isToCheck
    ? null
    : blocking.length > 0
      ? say.blocking([...new Set(blocking.map(pointOf))])
      : checked?.blocking === null
        ? say.notJudged
        : null;
  const isJudging = isToCheck && checked === null;
  const isReady = read !== null && !errors.name && !errors.description && !refusal && !isJudging && !isSaving;

  const known = Array.isArray(groups) ? groups : [];
  const scopes = [
    { value: 'personal', label: say.me },
    ...known.map(({ id, title }) => ({ value: id, label: say.group(title) })),
    ...(own?.group && !known.some(({ id }) => id === own.group)
      ? [{ value: own.group, label: say.sameGroup }]
      : []),
    ...(rights.includes('settings') ? [{ value: 'organisation', label: say.organisation }] : []),
  ];
  return (
    <Dialog
      title={say.title}
      isOpen
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{say.close}</Button>
          {!done &&
            (half ? (
              <Button variant="primary" isDisabled={isSaving} onPress={() => void once(() => share(half))}>
                {say.retry}
              </Button>
            ) : read ? (
              <Button variant="primary" isDisabled={!isReady} onPress={() => void once(save)}>
                {say.save}
              </Button>
            ) : (
              failure && (
                <Button variant="primary" onPress={again}>
                  {say.retry}
                </Button>
              )
            ))}
        </>
      }
    >
      <div className={styles.panel}>
        <p>{say.help}</p>
        {read && !half && !done && (
          <>
            {read.models.length > 0 && (
              <Select
                label={say.model}
                value={target}
                options={[
                  { value: NEW, label: say.newOne },
                  ...read.models.map(({ id, name }) => ({ value: id, label: name })),
                ]}
                onChange={choose}
              />
            )}
            <TextField label={say.name} value={name} onChange={setName} error={errors.name} />
            <TextField
              label={say.description}
              value={description}
              onChange={setDescription}
              error={errors.description}
            />
            <fieldset className={styles.asks}>
              <legend>{say.asks}</legend>
              {ASKS.map((ask) => (
                <label key={ask}>
                  <input type="checkbox" checked={asks.has(ask)} onChange={() => toggle(ask)} />
                  {say.ask[ask]}
                </label>
              ))}
              <p className={styles.note}>{say.askHint}</p>
            </fieldset>
            <section className={styles.section}>
              <h3 id="model-kept">{say.kept}</h3>
              <p className={styles.note}>{kept.length > 0 ? say.keptHint : say.nothingKept}</p>
              {kept.length > 0 && (
                // It scrolls, and nothing in it takes the focus.
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls it.
                <ul className={styles.kept} aria-labelledby="model-kept" tabIndex={0}>
                  {kept.map(({ text, alert }) => (
                    <li key={text}>
                      « {text} » {alert && <strong>{say.alert[alert]}</strong>}
                    </li>
                  ))}
                </ul>
              )}
              {dropped.length > 0 && (
                <>
                  <h3 id="model-dropped">{say.dropped}</h3>
                  <p className={styles.note}>{say.droppedHint}</p>
                  {/* biome-ignore lint/a11y/noNoninteractiveTabindex: as above. */}
                  <ul className={styles.kept} aria-labelledby="model-dropped" tabIndex={0}>
                    {dropped.map(({ text }) => (
                      <li key={text}>« {text} »</li>
                    ))}
                  </ul>
                </>
              )}
              {blocks.some(({ type }) => type === 'qr') && <p>{say.noCode}</p>}
            </section>
            {isForAll ? (
              <p>{say.forAll}</p>
            ) : (
              <Select
                label={say.scope}
                value={scope}
                options={scopes}
                onChange={setScope}
                description={groups === null ? say.noGroups : ''}
              />
            )}
            {isToCheck && sample && (
              <Suspense>
                <Check
                  key={[...asks].sort().join()}
                  {...{ id, onChecked }}
                  data={read.data}
                  definition={sample}
                />
              </Suspense>
            )}
          </>
        )}
        <p role="status">
          {done ||
            note ||
            (isSaving && say.saving) ||
            (!read && !failure && say.reading) ||
            (isJudging && say.judging)}
        </p>
        {(failure || (!done && refusal)) && <Banner tone="error">{failure || refusal}</Banner>}
      </div>
    </Dialog>
  );
}
