import { type Skin, type SvgNode, skinSchema, themeOf } from '@mapstudio/core';
import { Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { EntryForm, type FormProps } from '../admin/EntryForm.tsx';
import type { Draft } from '../admin/fields.ts';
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
const CORRECTED = ['accent', 'good', 'bad'] as const;

/** Under each question: the page in small, and the colours that the page corrects, beside those that were asked for. */
function notesOf(draft: Draft): Record<string, ReactNode> {
  const read = skinSchema.safeParse({ ...draft, version: 1, id: 'preview', name: 'Aperçu', logo: undefined });
  const theme = read.success ? themeOf('preview@1', [read.data]) : null;
  if (!read.success || !theme) return { base: <p>{say.incomplete}</p> };
  const { colors } = read.data.charter;
  return {
    base: (
      <div className={styles.preview}>
        <Thumbnail theme={theme} />
      </div>
    ),
    ...Object.fromEntries(
      CORRECTED.filter((name) => theme.colors[name] !== colors[name]).map((name) => [
        `charter.colors.${name}`,
        <p key={name}>
          <Swatch from={colors[name]} to={theme.colors[name]} /> {say.adjusted}
        </p>,
      ]),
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
    assets.read(value, stop.signal).then(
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
