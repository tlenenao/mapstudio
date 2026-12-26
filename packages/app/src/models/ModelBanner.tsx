import {
  type Answers,
  type Change,
  type Definition,
  type FollowModel,
  fromModel,
  type ModelOrigin,
  type ModelRecord,
  updatedFrom,
} from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { EditorStore } from '../editor/store.ts';
import { keepFocus } from '../focus.ts';
import { ApiFailure, codeOf, createRequest } from '../persistence/api.ts';
import { createAssets } from '../persistence/assets.ts';
import { createModels } from '../persistence/models.ts';
import type { Saving } from '../persistence/useSync.ts';
import { store } from '../persistence/versions.ts';
import { causeOf } from '../save/cause.tsx';
import type { Session } from '../session.ts';
import { newerModelTexts as say } from '../texts/newer-model.ts';
import styles from './models.module.css';

type Origin = NonNullable<ModelOrigin['model']>;
const imagesIn = ({ pages }: Definition) =>
  pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) => (block.type === 'image' && block.asset !== null ? [block] : [])),
  );
/** What the page answers now, where the model asks. The rest is that of the model, as when the page was made. */
function answersOf({ asks, definition }: ModelRecord, current: Definition, { answers }: Origin): Answers {
  const { entity, period } = current.parameters;
  const { parameters } = definition;
  return {
    entity: asks.includes('entity') ? entity : parameters.entity,
    period: asks.includes('period') ? period : parameters.period,
    layers: answers.layers,
  };
}

/** Above the page, once its model has a newer version. Silent otherwise, and when nobody answers. */
export default function ModelBanner({
  id,
  auth,
  saving,
  editor,
}: {
  id: string;
  auth: Session['auth'];
  saving: Saving;
  editor: EditorStore;
}): ReactNode {
  const [{ models, assets }] = useState(() => {
    const request = createRequest({ auth, fetch, tab: saving.tab });
    return { models: createModels(request), assets: createAssets(request) };
  });
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [state, setState] = useState<'asked' | 'working' | 'left'>('asked');
  const [failure, setFailure] = useState('');
  /** The new version, and the step that brought it: null when the page was already so. */
  const [applied, setApplied] = useState<(FollowModel & { step: Change | null }) | null>(null);
  /** The page has it, unless the person undid it. */
  const isApplied = useStore(
    editor,
    ({ history }) => applied !== null && (!applied.step || history.past.includes(applied.step)),
  );
  const isHeld = useStore(editor, (one) => one.isHeld);
  /** The version that the service was last told, and the end of what tells it: one after the other. */
  const told = useRef<number | null>(null);
  const telling = useRef(Promise.resolve());
  const banner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let isMounted = true;
    models.origin(id).then(
      (origin) => isMounted && setOrigin(origin),
      () => {},
    );
    return () => {
      isMounted = false;
    };
  }, [models, id]);
  useEffect(() => {
    if (state !== 'asked' || told.current === null || !applied || !origin) return;
    // Undone, or done again.
    const now = isApplied ? applied : origin;
    if (told.current === now.version) return;
    told.current = now.version;
    // ponytail: not told again after a failure. The next opening is then silent about this version: to keep it if felt.
    telling.current = store(saving)
      .then(() => models.follow(id, now))
      .catch(() => {});
  }, [state, applied, isApplied, origin, saving, models, id]);
  // What was said is about a page that is no longer there.
  useEffect(() => {
    if (!isApplied) setFailure('');
  }, [isApplied]);
  if (!origin?.base || origin.version >= origin.latest || state === 'left') return null;

  /** The images that the page does not have yet, as images of this person. */
  async function withImages(next: Definition, current: Definition, model: string): Promise<Definition> {
    const mine = new Set(imagesIn(current).map(({ asset }) => asset));
    const copies = new Map<string, string>();
    for (const { asset } of imagesIn(next))
      if (asset && !mine.has(asset) && !copies.has(asset))
        copies.set(asset, (await assets.add(await assets.readOfModel(asset, model))).id);
    const pages = next.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) =>
        block.type === 'image' && block.asset !== null
          ? { ...block, asset: copies.get(block.asset) ?? block.asset }
          : block,
      ),
    }));
    return { ...next, pages };
  }
  async function apply(from: Origin, base: Definition): Promise<NonNullable<typeof applied>> {
    const record = await models.read(from.id);
    const pageNow = () => editor.getState().history.definition;
    const nextOf = (current: Definition) =>
      updatedFrom(
        current,
        fromModel(record.definition, answersOf(record, current, from)),
        fromModel(base, from.answers),
      );
    const next = await withImages(nextOf(pageNow()), pageNow(), from.id);
    const copied = new Map(imagesIn(next).map((block) => [block.id, block.asset]));
    // Again: the person may have gone on meanwhile.
    const current = pageNow();
    const last = nextOf(current);
    for (const block of imagesIn(last)) block.asset = copied.get(block.id) ?? block.asset;
    const { past } = editor.getState().history;
    editor.getState().change(say.step, (draft) => Object.assign(draft, last));
    const step = editor.getState().history.past.at(-1);
    const { version } = record;
    const answers = answersOf(record, current, from);
    return { version, taken: version, answers, step: step && step !== past.at(-1) ? step : null };
  }
  const update = async (base: Definition) => {
    setState('working');
    setFailure('');
    try {
      const now = isApplied && applied ? applied : await apply(origin, base);
      setApplied(now);
      await store(saving);
      await telling.current;
      // Before the answer, which may be lost.
      told.current = now.version;
      await models.follow(id, now);
    } catch (error) {
      // Otherwise, what the page would become does not fit: the store refused it.
      setFailure(error instanceof ApiFailure ? say.notUpdated(causeOf(error.code)) : say.tooBig);
    }
    setState('asked');
    keepFocus(banner);
  };
  const ignore = async () => {
    setState('working');
    setFailure('');
    try {
      await models.follow(id, { ...origin, version: origin.latest });
      setState('left');
      keepFocus({ current: document.querySelector('h1') });
    } catch (error) {
      setState('asked');
      setFailure(say.notIgnored(causeOf(codeOf(error))));
      keepFocus(banner);
    }
  };
  const { base } = origin;
  const isWorking = state === 'working';
  const isDone = isApplied && !isWorking && !failure;
  const actions = (
    <div className={styles.choices}>
      <Button variant="primary" isDisabled={isWorking || isHeld} onPress={() => void update(base)}>
        {say.update}
      </Button>
      <Button isDisabled={isWorking || isHeld} onPress={() => void ignore()}>
        {say.ignore}
      </Button>
    </div>
  );
  return (
    <div ref={banner} tabIndex={-1}>
      <Banner tone={failure ? 'error' : 'info'} action={isDone ? null : actions}>
        {failure ||
          (isWorking ? say.updating : isDone ? say.updated : `${say.newer(origin.name)} ${say.newerHint}`)}
      </Banner>
    </div>
  );
}
