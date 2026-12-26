import type { LayerSetting, MapStyle, PolicyProblem } from '@mapstudio/core';
import type { PortalGroup } from '@mapstudio/data';
import { Button, Select, TextField } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import choices from '../blocks/choices.module.css';
import { contentsOf } from '../data/contents.ts';
import { download, fileNameOf } from '../export/file.ts';
import { focusHeading } from '../focus.ts';
import { codeOf, createRequest } from '../persistence/api.ts';
import { causeOf } from '../save/cause.tsx';
import { libraryTexts as say } from '../texts/map-library.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { texts as common } from '../texts.ts';
import {
  applyStyle,
  createStyleClient,
  exportDrawingInfo,
  isFrom,
  newerOf,
  obstacleOf,
  type Shared,
  styleFrom,
} from './library.ts';
import styles from './map-panel.module.css';
import type { MapSession } from './open.ts';
import type { MapSection } from './section.ts';

const NEW = ' ';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const MAX_GROUPS = 20;
const LONGEST = 10_000;
const reasonOf = (kind: NonNullable<ReturnType<typeof obstacleOf>>): string =>
  Object.hasOwn(say.obstacles, kind) ? say.obstacles[kind as keyof typeof say.obstacles] : say.otherObstacle;

/** `isGone`: the style was retired, and the service never takes its id again. */
type Refused = { problem: string; isGone?: boolean };

function SaveForm({
  session,
  layer,
  mine,
  onSave,
  onCancel,
}: {
  session: MapSession;
  layer: LayerSetting;
  mine: readonly MapStyle[];
  /** Tells what went wrong. Null: the form is closed. */
  onSave: (base: MapStyle | null, style: MapStyle) => Promise<Refused | null>;
  onCancel: () => void;
}) {
  // Of a new style, the same at each try: an answer that was lost must not make a second one.
  const [id, setId] = useState(() => {
    const from = layer.style?.from?.split('@')[0];
    return mine.some((one) => one.id === from) ? (from as string) : crypto.randomUUID();
  });
  // The last version, read again after a conflict.
  const base = mine.find((one) => one.id === id) ?? null;
  const [name, setName] = useState(base?.name ?? '');
  const [chosen, setChosen] = useState<readonly string[]>(base?.groups ?? []);
  const [groups, setGroups] = useState<readonly PortalGroup[] | 'failed' | null>(null);
  const [problem, setProblem] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  // The button that opened it is gone.
  useEffect(() => form.current?.querySelector<HTMLElement>('select, input')?.focus(), []);
  useEffect(() => {
    const stop = new AbortController();
    contentsOf(session)
      .readGroups(AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)]))
      .then(
        (found) => stop.signal.aborted || setGroups(found),
        () => stop.signal.aborted || setGroups('failed'),
      );
    return () => stop.abort();
  }, [session]);

  const save = async () => {
    if (isSaving) return;
    const title = name.trim();
    if (!title || title.length > 120) return setProblem(say.save.noName);
    // A group that the person has left would be refused.
    const kept = Array.isArray(groups) ? chosen.filter((id) => groups.some((one) => one.id === id)) : chosen;
    if (kept.length > MAX_GROUPS) return setProblem(say.save.tooManyGroups);
    const style = styleFrom(layer, {
      ...{ id, version: (base?.version ?? 0) + 1 },
      ...{ name: title, groups: [...kept] },
    });
    if (!style) return setProblem(say.save.unfit);
    setProblem('');
    setIsSaving(true);
    const refused = await onSave(base, style);
    if (refused === null) return;
    setProblem(refused.problem);
    if (refused.isGone) setId(crypto.randomUUID());
    setIsSaving(false);
  };
  return (
    <div className={styles.group} ref={form}>
      {mine.length > 0 && (
        <Select
          label={say.save.as}
          value={base?.id ?? NEW}
          options={[
            { value: NEW, label: say.save.asNew },
            ...mine.map(({ id, name }) => ({ value: id, label: say.save.asVersion(name) })),
          ]}
          onChange={(value) => {
            const next = mine.find((one) => one.id === value) ?? null;
            setId(next?.id ?? crypto.randomUUID());
            setName(next?.name ?? '');
            setChosen(next?.groups ?? []);
          }}
        />
      )}
      <TextField label={say.save.name} value={name} onChange={setName} />
      <fieldset className={choices.group}>
        <legend className={choices.label}>{say.save.groups}</legend>
        <p className={choices.note}>{say.save.groupsHelp}</p>
        <div className={styles.groups}>
          {groups === 'failed' && <p role="note">{say.save.groupsNotLoaded}</p>}
          {Array.isArray(groups) && groups.length === 0 && <p>{say.save.noGroups}</p>}
          {Array.isArray(groups) &&
            groups.map(({ id, title }) => (
              <label key={id} className={choices.check}>
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  onChange={({ target }) =>
                    setChosen(target.checked ? [...chosen, id] : chosen.filter((one) => one !== id))
                  }
                />
                {title || say.save.untitled}
              </label>
            ))}
        </div>
      </fieldset>
      {problem && (
        <p className={styles.alert} role="alert">
          {problem}
        </p>
      )}
      <div className={styles.fixes}>
        <Button variant="primary" onPress={() => void save()}>
          {isSaving ? say.save.saving : say.save.confirm}
        </Button>
        <Button onPress={onCancel}>{say.save.cancel}</Button>
      </div>
    </div>
  );
}

/** The styles kept for the layer that is open: to take one, to keep this one, and to export it. */
export function StyleLibrary({
  session,
  section: { layer, chosen, onChange },
  address,
  judge,
  announce,
}: {
  session: MapSession;
  section: MapSection;
  address: string;
  /** What the policies say first of a setting of this layer. */
  judge: (setting: LayerSetting) => PolicyProblem['kind'] | undefined;
  announce: (text: string) => void;
}): ReactNode {
  const { auth } = session;
  const [client] = useState(() =>
    createStyleClient(createRequest({ auth, fetch, tab: crypto.randomUUID() })),
  );
  const [items, setItems] = useState<readonly Shared[] | null>(null);
  const [problem, setProblem] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const isOpen = useRef(true);
  const reads = useRef(0);
  /** Null: not read. */
  const read = useCallback(async (): Promise<readonly Shared[] | null> => {
    const turn = ++reads.current;
    const isLast = () => isOpen.current && turn === reads.current;
    try {
      const next = await client.list(address);
      if (isLast()) setItems(next);
      return next;
    } catch (error) {
      if (isLast()) setProblem(say.notLoaded(causeOf(codeOf(error))));
      return null;
    }
  }, [client, address]);
  useEffect(() => {
    isOpen.current = true;
    void read();
    return () => {
      isOpen.current = false;
    };
  }, [read]);

  const from = layer?.style?.from ?? null;
  const apply = (style: MapStyle) => {
    setProblem('');
    if (onChange(say.step, (setting) => applyStyle(setting, style))) announce(panelTexts.applied(style.name));
  };
  const save = async (base: MapStyle | null, style: MapStyle): Promise<Refused | null> => {
    try {
      await client.save(base, style);
    } catch (error) {
      const code = codeOf(error);
      if (code !== 'conflict' && code !== 'not-found') return { problem: say.save.notSaved(causeOf(code)) };
      const kept = await read();
      if (!kept) return { problem: say.save.notSaved(causeOf('unavailable')) };
      const last = kept.find((one) => one.mine && one.style.id === style.id);
      if (!last) return { problem: say.changed, isGone: true };
      // Otherwise the answer of an earlier try was lost.
      if (!same(last.style, style)) return { problem: say.changed };
    }
    if (!isOpen.current) return null;
    announce(say.save.saved(style.name));
    focusHeading();
    setIsSaving(false);
    await read();
    return null;
  };
  const retire = async (style: MapStyle) => {
    if (!confirm(say.retireText(style.name))) return;
    setProblem('');
    try {
      await client.retire(style);
      if (!isOpen.current) return;
      announce(say.retired(style.name));
      focusHeading();
    } catch (error) {
      const code = codeOf(error);
      const isLate = code === 'conflict' || code === 'not-found';
      if (isOpen.current) setProblem(isLate ? say.changed : say.notRetired(causeOf(code)));
    }
    if (isOpen.current) await read();
  };

  const newer = newerOf(from, items ?? []);
  const newerObstacle = newer && obstacleOf(newer, chosen, judge);
  const listOf = (title: string, none: string, shown: readonly Shared[]) => (
    <>
      <h4>{title}</h4>
      {shown.length === 0 ? (
        <p>{none}</p>
      ) : (
        <ul className={choices.questions} aria-label={title}>
          {shown.map(({ style, mine, owner }) => {
            const obstacle = obstacleOf(style, chosen, judge);
            const note = obstacle ? reasonOf(obstacle) : say.version(style.version);
            return (
              <li key={style.id} className={styles.group}>
                <Choice
                  name={style.name}
                  note={mine ? note : say.by(owner, note)}
                  isRefused={obstacle !== null}
                  isChosen={isFrom(from, style)}
                  onChoose={() => apply(style)}
                />
                {mine && (
                  <div>
                    <Button aria-label={say.retireOne(style.name)} onPress={() => void retire(style)}>
                      {say.retire}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
  return (
    <div className={styles.group}>
      {problem && (
        <div className={styles.alert} role="alert">
          <p>{problem}</p>
        </div>
      )}
      {!items && problem && (
        <Button
          onPress={() => {
            focusHeading();
            setProblem('');
            void read();
          }}
        >
          {say.retry}
        </Button>
      )}
      {newer && (
        <div className={styles.alert} role="note">
          <p>{say.newer(newer.name, newer.version)}</p>
          {newerObstacle ? (
            <p>{reasonOf(newerObstacle)}</p>
          ) : (
            <Button
              onPress={() => {
                // The offer goes away with its button.
                focusHeading();
                apply(newer);
              }}
            >
              {say.takeNewer}
            </Button>
          )}
        </div>
      )}
      {!items && !problem && <p role="status">{common.loading}</p>}
      {items && (
        <>
          {listOf(
            say.mine,
            say.noneOfMine,
            items.filter(({ mine }) => mine),
          )}
          {listOf(
            say.shared,
            say.noneShared,
            items.filter(({ mine }) => !mine),
          )}
        </>
      )}
      {/* Under the lists, and not before them: they would push it away. */}
      {!items && !problem ? null : layer?.style ? (
        <>
          {items &&
            (isSaving ? (
              <SaveForm
                session={session}
                layer={layer}
                mine={items.flatMap(({ style, mine }) => (mine ? style : []))}
                onSave={save}
                onCancel={() => {
                  focusHeading();
                  setIsSaving(false);
                }}
              />
            ) : (
              <Button onPress={() => setIsSaving(true)}>{say.save.open}</Button>
            ))}
          <Button
            onPress={() =>
              download(exportDrawingInfo(layer), fileNameOf(`style ${chosen.title || chosen.key}`, 'json'))
            }
          >
            {say.export}
          </Button>
          <p className={choices.note}>{say.exportHelp}</p>
        </>
      ) : (
        <p>{say.save.noStyle}</p>
      )}
    </div>
  );
}
