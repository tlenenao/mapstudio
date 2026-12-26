import {
  type Answers,
  type Definition,
  fromModel,
  type ModelOrigin,
  type ModelRecord,
  updatedFrom,
} from '@mapstudio/core';
import { Banner, Button } from '@mapstudio/ui';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { EditorStore } from '../editor/store.ts';
import { ApiFailure, codeOf, createRequest } from '../persistence/api.ts';
import { createAssets } from '../persistence/assets.ts';
import { createModels } from '../persistence/models.ts';
import type { Saving } from '../persistence/useSync.ts';
import { store } from '../persistence/versions.ts';
import { causeOf } from '../save/cause.tsx';
import type { Session } from '../session.ts';
import { modelTexts as say } from '../texts/models.ts';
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
  const [state, setState] = useState<'asked' | 'working' | 'updated' | 'left'>('asked');
  const [failure, setFailure] = useState('');
  /** The version that the page already has: after a failure, it only remains to say it. */
  const applied = useRef<number | null>(null);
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
  if (!origin || origin.version >= origin.latest || state === 'left') return null;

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
  async function apply(from: Origin): Promise<number> {
    const record = await models.read(from.id);
    const pageNow = () => editor.getState().history.definition;
    const nextOf = (current: Definition) =>
      updatedFrom(current, fromModel(record.definition, answersOf(record, current, from)));
    const next = await withImages(nextOf(pageNow()), pageNow(), from.id);
    const copied = new Map(imagesIn(next).map((block) => [block.id, block.asset]));
    // Again: the person may have gone on meanwhile.
    const last = nextOf(pageNow());
    for (const block of imagesIn(last)) block.asset = copied.get(block.id) ?? block.asset;
    editor.getState().change(say.step, (draft) => Object.assign(draft, last));
    return record.version;
  }
  const update = async () => {
    setState('working');
    setFailure('');
    try {
      applied.current ??= await apply(origin);
      await store(saving);
      await models.follow(id, applied.current);
      setState('updated');
    } catch (error) {
      setState('asked');
      // Otherwise, what the page would become does not fit: the store refused it.
      setFailure(error instanceof ApiFailure ? say.notUpdated(causeOf(error.code)) : say.tooBig);
    }
  };
  const ignore = async () => {
    setState('working');
    setFailure('');
    try {
      await models.follow(id, origin.latest);
      setState('left');
    } catch (error) {
      setState('asked');
      setFailure(say.notIgnored(causeOf(codeOf(error))));
    }
  };
  const isWorking = state === 'working';
  const actions = (
    <div className={styles.choices}>
      <Button variant="primary" isDisabled={isWorking} onPress={() => void update()}>
        {say.update}
      </Button>
      <Button isDisabled={isWorking} onPress={() => void ignore()}>
        {say.ignore}
      </Button>
    </div>
  );
  if (state === 'updated') return <Banner tone="info">{say.updated}</Banner>;
  return (
    <Banner tone={failure ? 'error' : 'info'} action={actions}>
      {failure || (isWorking ? say.updating : `${say.newer(origin.name)} ${say.newerHint}`)}
    </Banner>
  );
}
