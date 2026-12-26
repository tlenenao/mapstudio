import {
  charterOfTheme,
  luminance,
  type OwnSkin,
  SKINS,
  type Skin,
  skinSchema,
  type ThemeNote,
  themeOf,
} from '@mapstudio/core';
import { createPortalThemes, type PortalApp } from '@mapstudio/data';
import { Button, Dialog, TextField } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import { Thumbnail } from '../panel/Thumbnail.tsx';
import { ApiFailure, codeOf, createRequest } from '../persistence/api.ts';
import { themeTexts } from '../texts/themes.ts';
import { Swatch } from './Swatch.tsx';
import styles from './themes.module.css';

const say = themeTexts;
// Between two letters.
const PAUSE = 300;
// After this long, the Portal is silent.
const LONGEST = 10_000;
// The limit of the service.
const MOST = 20;
const day = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long' });

type Session = Pick<DataSession, 'auth' | 'portalUrl' | 'settings'>;
type Found = { items: readonly PortalApp[] } | { failed: string } | null;
type Read = NonNullable<ReturnType<typeof charterOfTheme>>;

const whyNot = (error: unknown): string => {
  const { failures } = say.choose;
  const { code } = error as { code?: string };
  return code === 'denied' ? failures.denied : code === 'token' ? failures.token : failures.other;
};

/** Of the theme and of the page, side by side. */
function Note({ note: { token, kind, from, to } }: { note: ThemeNote }): ReactNode {
  const { tokens, kinds, lighter, areas } = say.look;
  const isColor = to.startsWith('#');
  const isLighter = kind === 'adjusted' && luminance(to) > luminance(from);
  return (
    <li>
      <strong>{tokens[token]}</strong>{' '}
      {isColor ? <Swatch {...{ from, to }} /> : from ? say.look.to(from, to) : to}
      <br />
      {isLighter ? lighter : kinds[kind]}{' '}
      {kind === 'adjusted' && (token === 'primary' || token === 'accent') && areas}
    </li>
  );
}

/**
 * The theme of an application of the Portal, as a skin of this person: choose it, look at it, name it. The colours and
 * the fonts only: neither the title of the application nor its identifier reaches the service.
 */
export function ThemeImport({
  session: { auth, portalUrl, settings },
  onImported,
  onRemoved,
  onClose,
}: {
  session: Session;
  onImported: (skin: Skin) => void;
  onRemoved: (id: string) => void;
  onClose: () => void;
}): ReactNode {
  const [read, setRead] = useState<Read | null>(null);
  return (
    <Dialog isOpen title={say.title} onClose={onClose} actions={null}>
      {read ? (
        <Look
          {...{ auth, read, onImported }}
          isFull={settings.ownSkins.length >= MOST}
          onBack={() => setRead(null)}
          onClose={onClose}
        />
      ) : (
        <>
          <Choose {...{ auth, portalUrl, settings, onClose }} onRead={setRead} />
          <Own {...{ auth, settings, onRemoved }} />
        </>
      )}
    </Dialog>
  );
}

function useHeading() {
  const heading = useRef<HTMLHeadingElement>(null);
  // Of each step: the button that led there is gone.
  useEffect(() => heading.current?.focus(), []);
  return heading;
}

function Choose({
  auth,
  portalUrl,
  settings,
  onRead,
  onClose,
}: Session & { onRead: (read: Read) => void; onClose: () => void }): ReactNode {
  const heading = useHeading();
  const themes = useMemo(
    () => createPortalThemes({ tokens: auth, portalUrl, trustedUrls: [portalUrl, ...settings.trustedUrls] }),
    [auth, portalUrl, settings],
  );
  const [asked, setAsked] = useState({ text: '', tries: 0 });
  // Those of before stay until the next ones are there.
  const [found, setFound] = useState<Found>(null);
  const [isSearching, setSearching] = useState(true);
  useEffect(() => {
    const stop = new AbortController();
    setSearching(true);
    const timer = setTimeout(
      async () => {
        const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(LONGEST)]);
        const answer = await themes.listApps(asked.text, signal).then(
          (items) => ({ items }),
          (error) => ({ failed: whyNot(error) }),
        );
        if (stop.signal.aborted) return;
        setFound(answer);
        setSearching(false);
      },
      asked.text ? PAUSE : 0,
    );
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [themes, asked]);

  const [opening, setOpening] = useState('');
  const [failure, setFailure] = useState('');
  const reading = useRef<AbortController | null>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const open = async (id: string) => {
    const own = new AbortController();
    reading.current?.abort();
    reading.current = own;
    setOpening(id);
    setFailure('');
    const { failures } = say.choose;
    try {
      const { item, base } = await themes.readTheme(id, own.signal);
      if (own.signal.aborted) return;
      const theme = charterOfTheme(item, base);
      if (theme) return onRead(theme);
      const isDraft = typeof item === 'object' && item !== null && '__not_publish' in item;
      setFailure(isDraft ? failures.unpublished : failures.notTheme);
    } catch (error) {
      if (own.signal.aborted) return;
      setFailure(whyNot(error));
    }
    setOpening('');
  };
  const items = found && 'items' in found ? found.items : [];
  const words = say.choose;
  return (
    <section className={styles.stack}>
      <h3 ref={heading} tabIndex={-1} className={styles.title}>
        {words.title}
      </h3>
      <p>{words.intro}</p>
      <TextField
        label={words.search}
        value={asked.text}
        onChange={(text) => {
          setFailure('');
          setAsked({ ...asked, text });
        }}
      />
      <p role="status">
        {opening
          ? words.reading
          : isSearching
            ? words.searching
            : found && 'items' in found && words.count(items.length)}
      </p>
      {/* Always there: a region added with its text may not be announced. */}
      <p role="alert" className={styles.error}>
        {failure || (!isSearching && found && 'failed' in found ? found.failed : '')}
      </p>
      <div className={styles.row}>
        {!isSearching && found && 'failed' in found && (
          <Button onPress={() => setAsked({ ...asked, tries: asked.tries + 1 })}>{say.retry}</Button>
        )}
        <Button onPress={onClose}>{say.cancel}</Button>
      </div>
      <ul className={styles.apps}>
        {items.map(({ id, title, modified }) => (
          <li key={id}>
            <button
              type="button"
              className={styles.app}
              aria-disabled={opening !== ''}
              onClick={() => !opening && void open(id)}
            >
              <strong>{title || words.untitled}</strong>
              <span>{modified === null ? words.unknownDay : words.modified(day.format(modified))}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Look({
  auth,
  read: { charter, notes },
  isFull,
  onImported,
  onBack,
  onClose,
}: Pick<Session, 'auth'> & {
  read: Read;
  isFull: boolean;
  onImported: (skin: Skin) => void;
  onBack: () => void;
  onClose: () => void;
}): ReactNode {
  const heading = useHeading();
  const id = useId();
  const [base, setBase] = useState<Skin['base']>('institutional');
  const [name, setName] = useState('');
  const [isAsked, setAsked] = useState(false);
  const [isSaving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const form = useRef<HTMLDivElement>(null);
  const words = say.look;
  // Without a title font of its own, the theme leaves the one of the style: see `ThemeNote`.
  const isTitleFree = notes.some(({ token }) => token === 'title-font');
  const charterIn = (style: Skin) =>
    isTitleFree ? { ...charter, fonts: { ...charter.fonts, title: style.charter.fonts.title } } : charter;
  const worn = charterIn(SKINS.find((skin) => skin.base === base) as Skin);
  const isNamed = name.trim() !== '' && name.trim().length <= 100;
  const save = async () => {
    setAsked(true);
    if (isSaving) return;
    if (!isNamed) return form.current?.querySelector<HTMLElement>('input[type=text]')?.focus();
    setSaving(true);
    setFailure('');
    try {
      const request = createRequest({ auth, fetch, tab: crypto.randomUUID() });
      const body: OwnSkin = { name: name.trim(), base, charter: worn };
      const skin = skinSchema.safeParse(await (await request('POST', '/api/skins', { body })).json());
      if (!skin.success) throw new ApiFailure('unavailable');
      return onImported(skin.data);
    } catch (error) {
      const isRefused = codeOf(error) === 'quota';
      setFailure(isRefused ? (isFull ? words.failures.full : words.failures.busy) : words.failures.other);
    }
    setSaving(false);
  };
  return (
    <div ref={form} className={styles.stack}>
      <h3 ref={heading} tabIndex={-1} className={styles.title}>
        {words.title}
      </h3>
      <div role="radiogroup" aria-labelledby={id} className={styles.looks}>
        <h4 id={id} className={styles.title}>
          {words.base}
        </h4>
        {SKINS.map((skin) => {
          const theme = themeOf(`${skin.id}@${skin.version}`, [skin], charterIn(skin));
          return (
            <label key={skin.id} className={styles.look}>
              <input
                type="radio"
                name={id}
                checked={skin.base === base}
                onChange={() => setBase(skin.base)}
              />
              {theme && <Thumbnail theme={theme} />}
              {skin.name}
            </label>
          );
        })}
      </div>
      <section className={styles.stack}>
        <h4 className={styles.title}>{words.notes}</h4>
        {notes.length === 0 ? (
          <p>{words.noNote}</p>
        ) : (
          <ul className={styles.notes}>
            {notes.map((note) => (
              <Note
                key={note.token}
                note={note.token === 'title-font' ? { ...note, to: worn.fonts.title } : note}
              />
            ))}
          </ul>
        )}
      </section>
      <TextField
        label={words.name}
        description={words.nameHint}
        value={name}
        onChange={setName}
        error={isAsked && !isNamed ? words.noName : null}
      />
      <p role="status">{isSaving ? words.saving : ''}</p>
      <p role="alert" className={styles.error}>
        {failure}
      </p>
      <div className={styles.row}>
        <Button variant="primary" onPress={() => void save()}>
          {words.save}
        </Button>
        <Button onPress={onBack}>{say.back}</Button>
        <Button onPress={onClose}>{say.cancel}</Button>
      </div>
    </div>
  );
}

/** Those that this person imported: to take away, or to give to everyone. */
function Own({
  auth,
  settings: { ownSkins, rights },
  onRemoved,
}: Pick<Session, 'auth' | 'settings'> & { onRemoved: (id: string) => void }): ReactNode {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState({ text: '', isError: false });
  const busy = useRef(false);
  const words = say.own;
  if (ownSkins.length === 0 && !said.text) return null;
  const act = async (method: 'POST' | 'DELETE', skin: Skin) => {
    if (busy.current) return;
    busy.current = true;
    const isRemoval = method === 'DELETE';
    const path = `/api/skins/${skin.id}${isRemoval ? '' : '/promote'}`;
    try {
      const request = createRequest({ auth, fetch, tab: crypto.randomUUID() });
      await request(method, path, isRemoval ? {} : { body: {} });
      if (isRemoval) onRemoved(skin.id);
      setSaid({ text: (isRemoval ? words.removed : words.promoted)(skin.name), isError: false });
      // Its button is gone.
      if (isRemoval) title.current?.focus();
    } catch (error) {
      const isThere = !isRemoval && codeOf(error) === 'conflict';
      setSaid({ text: isThere ? words.already(skin.name) : words.failed, isError: !isThere });
    }
    busy.current = false;
  };
  return (
    <section aria-labelledby={id} className={styles.stack}>
      <h3 id={id} ref={title} tabIndex={-1} className={styles.title}>
        {words.title}
      </h3>
      <p>{words.count(ownSkins.length)}</p>
      <p role={said.isError ? 'alert' : 'status'}>{said.text}</p>
      <ul className={styles.own}>
        {ownSkins.map((skin) => (
          <li key={skin.id}>
            <span>{skin.name}</span>
            <Button aria-label={words.of(words.remove, skin.name)} onPress={() => void act('DELETE', skin)}>
              {words.remove}
            </Button>
            {rights.includes('settings') && (
              <Button aria-label={words.of(words.promote, skin.name)} onPress={() => void act('POST', skin)}>
                {words.promote}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
