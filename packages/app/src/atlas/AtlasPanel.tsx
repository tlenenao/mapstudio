import { type AtlasOutput, type AtlasPrint, hasMap, type JobPlan, pageOf } from '@mapstudio/core';
import { Banner, Button, Dialog, Select } from '@mapstudio/ui';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import Launch from '../jobs/Launch.tsx';
import { createRequest } from '../persistence/api.ts';
import { createJobsClient } from '../persistence/jobs.ts';
import { texts } from '../texts/atlas.ts';
import styles from './atlas.module.css';
import { Entities, Fixed, Framing } from './Entities.tsx';
import { judged, type Order, refusalOf } from './settings.ts';
import { useModel } from './useModel.ts';

// The service refuses beyond its own limit, and `judged` says so.
const RULES = { refusalOf, notSaved: texts.notSaved, most: Number.POSITIVE_INFINITY };

/** The page that is edited is the model: four settings, all chosen already, then the agreement. */
export default function AtlasPanel({ session, saving, onClose }: ActionProps): ReactNode {
  const [client] = useState(() =>
    createJobsClient(createRequest({ auth: session.auth, fetch, tab: saving.tab })),
  );
  const model = useModel({ session, saving }, RULES);
  const { read, zoning, level, entities, chosen, fixed, isChecked, failure, setFailure, again } = model;
  const [order, setOrder] = useState<Order>('name');
  const [output, setOutput] = useState<AtlasOutput>('pdf');
  // Of each map of the page. Null: they are being read.
  const [prints, setPrints] = useState<AtlasPrint[] | null>(null);
  const [plan, setPlan] = useState<JobPlan | null>(null);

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
  }, [read, setFailure]);

  const { pages, refusal } = useMemo(
    () =>
      read && !read.refusal
        ? judged(read.record.definition, read.data.settings, zoning, chosen)
        : { pages: 0, refusal: null },
    [read, zoning, chosen],
  );

  const create = useMemo(() => plan && (() => client.create(plan)), [client, plan]);
  const back = useCallback(() => setPlan(null), []);
  if (create) return <Launch client={client} create={create} onStarted={onClose} onClose={back} />;

  const next = () => {
    if (!read || !prints) return;
    const { id: definition, revision } = read.record;
    const codes = chosen.map(({ code }) => code);
    setPlan({
      ...{ kind: 'atlas', definition, revision, level, order, codes },
      ...(prints.length > 0 && { prints }),
      ...(output !== 'pdf' && { output }),
    });
  };
  const isReady = entities !== null && prints !== null && !failure;
  const lasting = read?.refusal ?? null;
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
            <Entities model={model} />
            <Select
              label={texts.order}
              value={order}
              options={[
                { value: 'name', label: texts.orders.name },
                { value: 'code', label: texts.orders.code },
              ]}
              onChange={setOrder}
            />
            <Select
              label={texts.output}
              value={output}
              options={[
                { value: 'pdf', label: texts.outputs.pdf },
                { value: 'zip', label: texts.outputs.zip },
              ]}
              onChange={setOutput}
            />
            <p>{texts.about[output]}</p>
            {read && <Framing pages={[pageOf(read.record.definition, 0)]} />}
            <Fixed model={model} />
            <p role="status">
              {isReady
                ? (refusal ??
                  (output === 'zip' ? texts.files(chosen.length) : texts.chosen(chosen.length, pages)))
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
