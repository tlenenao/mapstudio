import type { CatalogueKind } from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from 'react';
import { keepFocus } from '../focus.ts';
import { ApiFailure, codeOf, mayBeCreated } from '../persistence/api.ts';
import type { Session } from '../session.ts';
import { texts } from '../texts/admin.ts';
import styles from './admin.module.css';
import type { Base, Catalogue, Entry } from './api.ts';
import type { EditedEntry, Sent } from './draft.ts';
import {
  changedFields,
  check,
  type Draft,
  type Errors,
  type FormSchema,
  type Labels,
  own,
} from './fields.ts';
import { type Message, Notice, problemOf, reloading, useNotice } from './Notice.tsx';
import { focusFirstError, SchemaForm } from './SchemaForm.tsx';

const say = texts.form;

/** Of the form of each tab. */
export type FormProps = {
  session: Session;
  api: Catalogue;
  edited: EditedEntry;
  /** Taken back after a reload. */
  isRestored: boolean;
  onEdit: (edited: EditedEntry) => void;
  /** Nobody leaves meanwhile. */
  isSending: boolean;
  onSending: (isSending: boolean) => void;
  onPublished: (message: Message) => void;
  onClose: () => void;
};
type Props<T> = FormProps & {
  schema: FormSchema<T>;
  labels: Labels;
  /** To make before a publication, or to pass over explicitly. Rejects with an `Error` whose message is shown. */
  trial?: (content: T, signal: AbortSignal) => Promise<string>;
  /** After the questions. */
  children?: ReactNode;
} & Pick<ComponentProps<typeof SchemaForm>, 'choices' | 'notes'>;

const SHOWN_VERSIONS = 100;
const HIDDEN = ['version', 'icon', 'logo'];

const isSame = (one: object | null, other: object) => one !== null && changedFields(one, other).length === 0;
/** An identifier is not enough: someone else may have taken it. */
const isOurs = ({ version, content }: Pick<Entry, 'version' | 'content'>, sent: Sent) =>
  version === sent.version && isSame(content, sent);

/** The versions of an entry, each compared with the one before. */
function History({
  api,
  kind,
  base,
  labelsOf,
  onRevert,
}: {
  api: Catalogue;
  kind: CatalogueKind;
  base: NonNullable<Base>;
  labelsOf: (changed: readonly string[]) => string[];
  onRevert: (content: Draft, version: number) => void;
}) {
  const [version, setVersion] = useState(base.version);
  const [read, setRead] = useState<{ version: number; content: Draft | null; text: string } | null>(null);
  useEffect(() => {
    let isCurrent = true;
    const contentOf = (each: number) => api.read(kind, base.id, each).then(({ content }) => content);
    const load = async () => {
      const content = await contentOf(version).catch(() => null);
      const before =
        content && version > 1
          ? await contentOf(version - 1).catch((error) => (codeOf(error) === 'not-found' ? null : 'unread'))
          : null;
      if (!isCurrent) return;
      const text = !content
        ? texts.history.notRead
        : before === 'unread'
          ? texts.history.notCompared
          : before
            ? texts.history.changed(version - 1, labelsOf(changedFields(before, content)))
            : // The first version of a file may be any one.
              texts.history.first;
      setRead({ version, content, text });
    };
    void load();
    return () => {
      isCurrent = false;
    };
  }, [api, kind, base.id, version]);
  const { content = null, text = '' } = read?.version === version ? read : {};
  // ponytail: the last hundred. The others stay readable through the service.
  const versions = Array.from({ length: Math.min(base.version, SHOWN_VERSIONS) }, (_, i) => base.version - i);
  return (
    <section className={styles.group} aria-label={texts.history.title}>
      <h3>{texts.history.title}</h3>
      <div className={styles.field}>
        <label htmlFor="history">{texts.history.version}</label>
        <select id="history" value={version} onChange={({ target }) => setVersion(Number(target.value))}>
          {versions.map((each) => (
            <option key={each}>{each}</option>
          ))}
        </select>
      </div>
      <p role="status">{text || texts.history.reading}</p>
      {content && (
        <div>
          <Button onPress={() => onRevert(content, version)}>{texts.history.revert(version)}</Button>
        </div>
      )}
    </section>
  );
}

type Trial = { status: 'running' | 'passed' | 'failed'; text: string };

export function EntryForm<T extends { id: string; name?: string }>({
  api,
  edited,
  isRestored,
  onEdit,
  isSending,
  onSending,
  onPublished,
  onClose,
  schema,
  labels,
  trial,
  choices,
  notes,
  children,
}: Props<T>): ReactNode {
  const { kind, base, draft, aside, unsure } = edited;
  const next = (base?.version ?? 0) + 1;
  const [errors, setErrors] = useState<Errors>({});
  // Counts the refusals: the focus goes to the first one, even if it is the same.
  const [refusals, setRefusals] = useState({ count: 0, text: '' });
  const [message, tell] = useNotice(isRestored ? { text: say.restored, tone: 'info' } : null);
  const [conflict, setConflict] = useState<Entry | null>(null);
  const [previous, setPrevious] = useState<object | null>(null);
  const [tried, setTried] = useState<Trial | null>(null);
  // Changes with the whole content: a control may remember an answer of the former one.
  const [turn, setTurn] = useState(0);
  // That of the arrival: a title does not follow each letter.
  const [heading] = useState(() => {
    if (!base) return texts.sorts[kind as keyof typeof texts.sorts].creating;
    // Only its identifier: a version that nobody could read.
    const name = own(draft, 'name') ?? (Object.keys(draft).length > 1 ? base.id : undefined);
    return name === undefined ? say.repairing(base.id) : say.editing(String(name) || base.id);
  });
  const trying = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const isShown = useRef(true);
  const title = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const starter = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLDivElement>(null);

  useEffect(() => {
    isShown.current = true;
    title.current?.focus();
    if (isRestored && base)
      api.list(kind).then(
        (entries) => {
          const last = entries.find((entry) => entry.id === base.id)?.version ?? 0;
          if (last <= base.version || !isShown.current || busy.current) return;
          tell({ text: say.restoredLate(base.version, last), tone: 'info' });
        },
        // Said again by the publication.
        () => {},
      );
    return () => {
      isShown.current = false;
      trying.current?.abort();
    };
  }, []);
  // The version that the next one replaces.
  const [id, version] = [base?.id, base?.version];
  useEffect(() => {
    let isCurrent = true;
    setPrevious(null);
    if (id !== undefined && version !== undefined)
      api.read(kind, id, version).then(
        ({ content }) => isCurrent && setPrevious(content),
        () => {},
      );
    return () => {
      isCurrent = false;
    };
  }, [api, kind, id, version]);
  // At each refusal, not when a correction changes the errors.
  useEffect(() => {
    if (refusals.count === 0) return;
    const shown = new Set(Object.keys(labels).filter((path) => !HIDDEN.includes(path)));
    const elsewhere = Object.entries(errors).find(([path]) => !shown.has(path.split('/')[1] ?? ''));
    tell({ text: elsewhere?.[1] ?? refusals.text, tone: 'error' });
    if (!focusFirstError(form.current)) title.current?.focus();
  }, [refusals]);

  const labelsOf = (changed: readonly string[]) => changed.map((name) => labels[name]?.label ?? name);
  const contentOf = (from: Draft) => check(schema, { icon: null, ...from, version: next }, labels);
  const refuse = (found: Errors, text: string = say.incomplete) => {
    setErrors(found);
    setRefusals(({ count }) => ({ count: count + 1, text }));
  };
  const forgetTrial = () => {
    trying.current?.abort();
    trying.current = null;
    setTried(null);
  };
  const change = (typed: Draft) => {
    // The trial was that of another content.
    forgetTrial();
    // Only what was already asked for: a form that is being filled in has no error yet.
    if (Object.keys(errors).length > 0) setErrors(contentOf(typed).errors ?? {});
    onEdit({ ...edited, draft: typed, isTyped: true, isDirty: true });
  };
  /** Another whole content. What the person typed is put aside. */
  const replace = (content: Draft, from: Base, text: string) => {
    forgetTrial();
    setErrors({});
    setConflict(null);
    setTurn(turn + 1);
    onEdit({
      ...edited,
      base: from,
      draft: content,
      // A version that was only read is still in the history.
      aside: edited.isTyped ? [...aside, draft] : aside,
      isTyped: false,
      isDirty: true,
      unsure: null,
    });
    tell({ text, tone: 'info' });
    keepFocus(title);
  };
  /** One after the other, in a circle: nothing is dropped. */
  const takeBack = () => {
    const mine = aside.at(-1);
    if (!mine) return;
    forgetTrial();
    setErrors({});
    setTurn(turn + 1);
    onEdit({ ...edited, draft: mine, aside: [draft, ...aside.slice(0, -1)], isTyped: true, isDirty: true });
    tell({ text: say.takenBack, tone: 'info' });
    keepFocus(title);
  };

  const run = async () => {
    if (!trial || busy.current || tried?.status === 'running') return;
    const { content, errors: found } = contentOf(draft);
    if (found) return refuse(found, texts.trial.notStarted);
    setErrors({});
    tell(null);
    const controller = new AbortController();
    trying.current = controller;
    setTried({ status: 'running', text: texts.trial.running });
    const answer = await trial(content, controller.signal).then(
      (text): Trial => ({ status: 'passed', text }),
      (error: Error): Trial => ({ status: 'failed', text: texts.trial.failed(error.message) }),
    );
    if (controller.signal.aborted) return;
    setTried(answer);
    // Not if the person went elsewhere meanwhile: the result is also announced.
    requestAnimationFrame(() => {
      const { activeElement } = document;
      if (activeElement === document.body || starter.current?.contains(activeElement))
        result.current?.focus();
    });
  };

  const publish = async () => {
    if (busy.current) return;
    const { content, errors: found } = contentOf(draft);
    if (found) return refuse(found);
    busy.current = true;
    onSending(true);
    setErrors({});
    tell({ text: say.publishing, tone: 'info' });
    try {
      // Not read yet, or not readable: without it nothing is compared, and the publication still works.
      const before =
        previous ?? (base && (await api.read(kind, base.id, base.version).catch(() => null))?.content);
      const changed = before && changedFields(before, content);
      // The screen may be gone: what is typed is then kept, and the next publication sees that it is done.
      const done = ({ version, retired }: { version: number; retired: boolean }) =>
        isShown.current &&
        onPublished({
          text: say.published(
            content.name ?? content.id,
            version,
            changed ? labelsOf(changed) : null,
            retired,
          ),
          tone: 'info',
          ...(retired ? {} : { action: reloading }),
        });
      // The first try may have arrived: another one would be a second entry, or a second version.
      const first =
        unsure &&
        (await api.read(kind, unsure.id, unsure.version).catch((error) => {
          if (codeOf(error) === 'not-found') return null;
          throw error;
        }));
      if (first && isOurs(first, unsure)) {
        const last = (await api.list(kind)).find((entry) => entry.id === unsure.id) ?? first;
        if (last.version === next && isSame(last.content, content)) return done(last);
        tell(null);
        return setConflict(last);
      }
      if (base && changed?.length === 0) return tell({ text: say.unchanged(base.version), tone: 'info' });
      if (!isShown.current) return;
      // Kept before it leaves: a reload must not forget it either.
      const sent = { ...edited, isDirty: true, unsure: { ...content, version: next } };
      onEdit(sent);
      try {
        return done(await api.publish(kind, base, content));
      } catch (error) {
        if (isShown.current && !mayBeCreated(error)) onEdit({ ...sent, unsure });
        if (codeOf(error) !== 'conflict') throw error;
        const last = (await api.list(kind)).find((entry) => entry.id === content.id);
        if (last?.version === next && isSame(last.content, content)) return done(last);
        if (!base) return refuse({ '/id': texts.errors.taken });
        if (!last) throw error;
        tell(null);
        setConflict(last);
      }
    } catch (error) {
      const path = error instanceof ApiFailure ? error.path : null;
      if (path?.startsWith('/content/'))
        return refuse({ [path.slice('/content'.length)]: texts.errors.refused });
      const isSure = ['invalid', 'not-found', 'too-large'].includes(codeOf(error));
      tell({ text: isSure ? say.refused : problemOf(error, say.notPublished), tone: 'error' });
    } finally {
      busy.current = false;
      onSending(false);
    }
  };

  // The form keeps a number as it is typed.
  const thresholdOf = (from: object | null) =>
    Number(String(own(from, 'disclosureThreshold') ?? '').replaceAll(/\s/g, '')) || 0;
  const [typed, published] = [thresholdOf(draft), thresholdOf(previous)];
  const isRaised = previous !== null && typed > published;
  const mayPublish = !trial || (tried && tried.status !== 'running');
  return (
    <>
      <h2 ref={title} tabIndex={-1}>
        {heading}
      </h2>
      <Notice message={message} />
      {/* While it is sent, a letter typed would be in neither version. */}
      <div ref={form} inert={isSending} className={styles.panel}>
        {aside.length > 0 && (
          <div>
            <Button onPress={takeBack}>{say.takeBack}</Button>
          </div>
        )}
        <SchemaForm
          // Not the key of the history beside it.
          key={`form ${turn}`}
          schema={schema}
          value={draft}
          labels={labels}
          errors={errors}
          onChange={change}
          hidden={HIDDEN}
          // Also the one that the application chose.
          locked={base || edited.key === `${kind}:${draft.id}` ? ['id'] : []}
          {...(choices ? { choices } : {})}
          {...(notes ? { notes } : {})}
        />
        <p role="status">{isRaised && say.raisedThreshold}</p>
        {children}
        {base && (
          <History
            key={base.version}
            api={api}
            kind={kind}
            base={base}
            labelsOf={labelsOf}
            onRevert={(content, version) => replace(content, base, texts.history.reverted(version))}
          />
        )}
        {conflict && (
          <Banner
            tone="error"
            action={
              <>
                {conflict.content && (
                  <Button
                    onPress={() =>
                      conflict.content &&
                      replace(
                        conflict.content as Draft,
                        { id: conflict.id, version: conflict.version },
                        say.wasReread(conflict.version),
                      )
                    }
                  >
                    {say.reread}
                  </Button>
                )}
                <Button
                  onPress={() => {
                    setConflict(null);
                    onEdit({
                      ...edited,
                      base: { id: conflict.id, version: conflict.version },
                      draft: { ...draft, id: conflict.id },
                      isDirty: true,
                      unsure: null,
                    });
                    tell({ text: say.wasKept(conflict.version), tone: 'info' });
                    keepFocus(title);
                  }}
                >
                  {say.keep}
                </Button>
              </>
            }
          >
            {(unsure && isOurs(conflict, unsure) ? say.conflictOfOurs : say.conflict)(conflict.version)}{' '}
            {conflict.content &&
              say.differences(labelsOf(changedFields(conflict.content, contentOf(draft).content ?? draft)))}
          </Banner>
        )}
      </div>
      {trial && (
        <div ref={result} role="status" tabIndex={-1} className={styles.help}>
          {tried ? tried.text : texts.trial.why}
        </div>
      )}
      <div className={styles.actions}>
        {mayPublish && (
          <Button variant="primary" onPress={() => void publish()}>
            {tried?.status === 'failed' ? texts.trial.publishAnyway : say.publish(next)}
          </Button>
        )}
        {trial && (
          <div ref={starter}>
            <Button variant={mayPublish ? 'plain' : 'primary'} onPress={() => void run()}>
              {tried ? texts.trial.again : texts.trial.start}
            </Button>
          </div>
        )}
        <Button onPress={() => !busy.current && onClose()}>{say.close}</Button>
      </div>
    </>
  );
}
