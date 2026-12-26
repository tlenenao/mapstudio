import {
  type Correction,
  correctionsOf,
  lookAlikes,
  luminance,
  type Skin,
  type SvgNode,
  skinSchema,
  themeOf,
} from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { EntryForm, type FormProps } from '../admin/EntryForm.tsx';
import { check, type Draft } from '../admin/fields.ts';
import { imageRefusalOf, readImage } from '../blocks/image-file.ts';
import { FileEntry } from '../FileEntry.tsx';
import { Drawing } from '../page/Drawing.tsx';
import { Thumbnail } from '../panel/Thumbnail.tsx';
import { createRequest } from '../persistence/api.ts';
import { createAssets } from '../persistence/assets.ts';
import { skinLabels } from '../texts/skin-labels.ts';
import { themeTexts } from '../texts/themes.ts';
import { Swatch } from './Swatch.tsx';
import styles from './themes.module.css';

const say = themeTexts.form;

/** Under each question: the page in small, and the colours that the page corrects, beside those that were asked for. */
function notesOf(draft: Draft): Record<string, ReactNode> {
  const { logo: _, ...answers } = draft;
  // As it would be published: a list that is being typed is still a text.
  const { content: skin } = check(skinSchema, { ...answers, version: 1, id: 'preview', name: 'Aperçu' }, {});
  const theme = skin && themeOf('preview@1', [skin]);
  if (!skin || !theme) return { base: <p>{say.incomplete}</p> };
  const corrections = correctionsOf(skin);
  const listOf = (tokens: readonly string[], label: (correction: Correction) => string) => {
    const shown = corrections.filter(({ token }) => tokens.includes(token));
    return (
      shown.length > 0 && (
        <ul className={styles.notes}>
          {shown.map((one) => (
            <li key={one.token + one.rank}>
              {label(one)} <Swatch from={one.from} to={one.to} />{' '}
              {one.token !== 'series' &&
                (luminance(one.to) > luminance(one.from) ? say.lighter : say.adjusted)}
            </li>
          ))}
        </ul>
      )
    );
  };
  const alike = lookAlikes(theme);
  const list = listOf(['series'], ({ rank }) => say.one(rank));
  return {
    base: (
      <div className={styles.preview}>
        <Thumbnail theme={theme} />
      </div>
    ),
    ...Object.fromEntries(
      corrections.flatMap(({ token, from, to }) =>
        token === 'primary' || token === 'accent' || token === 'good' || token === 'bad'
          ? [
              [
                `charter.colors.${token}`,
                <p key={token}>
                  <Swatch from={from} to={to} /> {token === 'primary' ? say.areas : say.adjusted}
                </p>,
              ],
            ]
          : [],
      ),
    ),
    'charter.colors.neutrals': listOf(['surface', 'line', 'muted'], ({ token, rank }) =>
      say.grey(say.greys[token as keyof typeof say.greys], rank),
    ),
    'charter.series': (
      <>
        {skin.base !== 'institutional' && <p>{say.noSeries}</p>}
        {list && <p>{say.series}</p>}
        {list}
        {alike.length > 0 && <p>{say.alike(alike)}</p>}
      </>
    ),
  };
}

/** An image of the service, which everyone who is signed in may then see. */
function Logo({
  auth,
  value,
  onChange,
}: Pick<FormProps['session'], 'auth'> & {
  value: string | undefined;
  onChange: (id: string | undefined) => void;
}): ReactNode {
  const assets = useMemo(
    () => createAssets(createRequest({ auth, fetch, tab: crypto.randomUUID() })),
    [auth],
  );
  const [shown, setShown] = useState<{ id: string; image: string | SvgNode } | null>(null);
  const [isBusy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  // The answer may come after another letter was typed in the form.
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => {
    if (!value) return;
    const stop = new AbortController();
    let url = '';
    assets.read(value).then(
      (image) => {
        if (stop.signal.aborted) return;
        if (image instanceof Blob) url = URL.createObjectURL(image);
        setShown({ id: value, image: image instanceof Blob ? url : image });
      },
      (error) => !stop.signal.aborted && setFailure(imageRefusalOf(error)),
    );
    return () => {
      stop.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [assets, value]);
  const send = async (file: File) => {
    setBusy(true);
    setFailure('');
    setMessage(say.logoSending);
    try {
      const { asset, note } = await readImage(file);
      latest.current((await assets.add(asset)).id);
      setMessage([note, say.logoSent].filter(Boolean).join(' '));
    } catch (error) {
      setMessage('');
      setFailure(imageRefusalOf(error));
    }
    setBusy(false);
  };
  const image = value && shown?.id === value ? shown.image : null;
  return (
    <section className={styles.stack} aria-label={say.logo}>
      <h3 className={styles.title}>{say.logo}</h3>
      {!value && <p>{say.noLogo}</p>}
      {image && (
        <div className={styles.logo}>
          {typeof image === 'string' ? (
            <img src={image} alt={say.logoAlt} />
          ) : (
            <Drawing node={image} alt={say.logoAlt} />
          )}
        </div>
      )}
      <FileEntry
        label={value ? say.replaceLogo : say.chooseLogo}
        hint={say.logoHint}
        accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg"
        isBusy={isBusy}
        onFile={(file) => void send(file)}
      />
      {/* Always there: a region added with its text may not be announced. */}
      <p role="status">{message}</p>
      <p role="alert" className={styles.error}>
        {failure}
      </p>
      {value && (
        <div>
          <Button
            onPress={() => {
              setMessage('');
              onChange(undefined);
            }}
          >
            {say.removeLogo}
          </Button>
        </div>
      )}
    </section>
  );
}

/** A skin that everyone may choose: its colours, its fonts, its logo. */
export default function SkinForm(props: FormProps): ReactNode {
  const { edited, onEdit, session } = props;
  const { draft } = edited;
  const logo = draft.logo as Skin['logo'];
  return (
    <EntryForm {...props} schema={skinSchema} labels={skinLabels} notes={notesOf(draft)}>
      <Logo
        auth={session.auth}
        value={logo}
        onChange={(id) => onEdit({ ...edited, draft: { ...draft, logo: id }, isTyped: true, isDirty: true })}
      />
    </EntryForm>
  );
}
