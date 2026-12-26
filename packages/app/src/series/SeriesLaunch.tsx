import {
  type DefinitionRecord,
  framedMaps,
  hasMap,
  type JobPlan,
  MAX_SERIES_ENTITIES,
} from '@mapstudio/core';
import { Banner, Button, Dialog } from '@mapstudio/ui';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import styles from '../atlas/atlas.module.css';
import { Entities, Fixed, Framing } from '../atlas/Entities.tsx';
import { isProtected, type Offered, zoningsOf } from '../atlas/settings.ts';
import { useModel } from '../atlas/useModel.ts';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import Launch from '../jobs/Launch.tsx';
import { createRequest } from '../persistence/api.ts';
import { createJobsClient } from '../persistence/jobs.ts';
import { seriesTexts } from '../texts/series.ts';

const say = seriesTexts.launch;

/** What no choice of entities would change. The service checks it all again, with the thresholds of that moment. */
export function refusalOf({ access, definition }: DefinitionRecord, offered: Offered): string | null {
  if (access !== 'own') return say.notOwn;
  // The small counts that one page hides could be found again with the others.
  if (isProtected(definition, offered)) return say.protected;
  return zoningsOf(definition, offered).length === 0 ? say.noZoning : null;
}
const RULES = { refusalOf, notSaved: say.notSaved, most: MAX_SERIES_ENTITIES };
const LIMIT = {
  most: MAX_SERIES_ENTITIES,
  text: say.tooMany(MAX_SERIES_ENTITIES),
  count: (chosen: number) => say.count(chosen, MAX_SERIES_ENTITIES),
};

/** The infographic that is edited is the model: the entities, then the agreement. The person stays in the editor. */
export default function SeriesLaunch({ session, saving, onClose }: ActionProps): ReactNode {
  const [client] = useState(() =>
    createJobsClient(createRequest({ auth: session.auth, fetch, tab: saving.tab })),
  );
  const model = useModel({ session, saving }, RULES);
  const { read, zoning, level, entities, chosen, fixed, isChecked, failure, again } = model;
  const [plan, setPlan] = useState<JobPlan | null>(null);
  const create = useMemo(() => plan && (() => client.create(plan)), [client, plan]);
  const back = useCallback(() => setPlan(null), []);
  if (create) return <Launch client={client} create={create} onStarted={onClose} onClose={back} />;

  const definition = read?.record.definition;
  const isFramed = definition?.pages.some(({ blocks }) => framedMaps(blocks).framed.length > 0);
  // Its maps would all show the same place.
  const noOutlines = isFramed && zoning && !zoning.hasShapes ? say.noOutlines(zoning.plural) : null;
  const refusal = noOutlines ?? (chosen.length === 0 ? say.nothing : null);
  const next = () => {
    if (!read) return;
    const { id, revision } = read.record;
    const codes = chosen.map(({ code }) => code);
    setPlan({ kind: 'series', definition: id, revision, level, codes });
  };
  const lasting = read?.refusal ?? null;
  const isToCheck = fixed.length > 0 && !isChecked;
  return (
    <Dialog
      title={say.title}
      isOpen
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{say.close}</Button>
          {failure ? (
            <Button variant="primary" onPress={again}>
              {say.again}
            </Button>
          ) : (
            !lasting && (
              <Button variant="primary" isDisabled={!entities || !!refusal || isToCheck} onPress={next}>
                {say.next}
              </Button>
            )
          )}
        </>
      }
    >
      <div className={styles.panel}>
        <p>{say.help}</p>
        {(failure || lasting) && <Banner tone="error">{failure || lasting}</Banner>}
        {!failure && !lasting && (
          <>
            <Entities model={model} limit={LIMIT} />
            {definition && <Framing pages={definition.pages} />}
            {definition && hasMap(definition) && <p>{say.maps}</p>}
            <Fixed model={model} />
            <p role="status">{entities ? (refusal ?? say.chosen(chosen.length)) : say.working}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
