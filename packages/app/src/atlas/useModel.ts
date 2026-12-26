import { type Definition, type DefinitionRecord, fixedTexts, type Zoning } from '@mapstudio/core';
import { useEffect, useMemo, useState } from 'react';
import type { DataSession } from '../data/open.ts';
import type { ActionProps } from '../editor/ActionsMenu.tsx';
import { store } from '../persistence/versions.ts';
import { texts } from '../texts/atlas.ts';
import { type Entity, type Offered, zoningsOf } from './settings.ts';

type Read = { record: DefinitionRecord; data: DataSession; refusal: string | null; own: string | null };
type Listed = { level: string; entities: readonly Entity[]; withoutCode: number };
const NONE: ReadonlySet<string> = new Set();

async function nameIn({ parameters: { entity } }: Definition, { data, settings }: DataSession) {
  const zoning = settings.zonings.find(({ id }) => id === entity?.level);
  if (!entity || !zoning) return null;
  // Shared with the list of the panel.
  const rows = await data.entities(zoning, new AbortController().signal);
  return rows.find(({ code }) => code === entity.code)?.name ?? null;
}

/**
 * What is edited, as the model of a long job: saved, read again as the service has it, then the entities of a zoning.
 * `refusalOf` stays the same function. `most`: beyond it, none is chosen at first.
 */
export function useModel(
  { session, saving }: Pick<ActionProps, 'session' | 'saving'>,
  {
    refusalOf,
    notSaved,
    most,
  }: {
    refusalOf: (record: DefinitionRecord, offered: Offered) => string | null;
    notSaved: string;
    most: number;
  },
) {
  const [read, setRead] = useState<Read | null>(null);
  const [level, setLevel] = useState('');
  const [listed, setListed] = useState<Listed | null>(null);
  const [codes, setCodes] = useState(NONE);
  const [failure, setFailure] = useState('');
  // That the texts which do not change were read again.
  const [isChecked, setChecked] = useState(false);
  // Asks again after a failure.
  const [turn, setTurn] = useState(0);

  // `turn` reads again.
  useEffect(() => {
    let isMounted = true;
    const load = async () => {
      try {
        // The service repeats what it holds.
        await store(saving);
      } catch {
        if (isMounted) setFailure(notSaved);
        return;
      }
      try {
        const [record, data] = await Promise.all([saving.read(), session.openData()]);
        const refusal = refusalOf(record, data.settings);
        const own = refusal ? null : await nameIn(record.definition, data);
        if (!isMounted) return;
        setRead({ record, data, refusal, own });
        setLevel(zoningsOf(record.definition, data.settings)[0]?.id ?? '');
      } catch {
        if (isMounted) setFailure(texts.notRead);
      }
    };
    void load();
    return () => {
      isMounted = false;
    };
  }, [saving, session, refusalOf, notSaved, turn]);

  const zonings = useMemo(() => (read ? zoningsOf(read.record.definition, read.data.settings) : []), [read]);
  useEffect(() => {
    const zoning = zonings.find(({ id }) => id === level);
    if (!read || read.refusal || !zoning) return;
    const stop = new AbortController();
    read.data.data.entities(zoning, stop.signal).then(
      (rows) => {
        if (stop.signal.aborted) return;
        const entities = rows.flatMap(({ code, name }) => (code ? [{ code, name }] : []));
        setListed({ level, entities, withoutCode: rows.length - entities.length });
        setCodes(entities.length <= most ? new Set(entities.map(({ code }) => code)) : NONE);
        setChecked(false);
      },
      () => {
        if (!stop.signal.aborted) setFailure(texts.notRead);
      },
    );
    return () => stop.abort();
  }, [read, zonings, level, most, turn]);

  const entities = listed?.level === level ? listed.entities : null;
  const chosen = useMemo(() => entities?.filter(({ code }) => codes.has(code)) ?? [], [entities, codes]);
  // Of all of them, chosen or not: the list does not change with each box.
  const fixed = useMemo(() => {
    if (!read || !entities) return [];
    const names = entities.map(({ name }) => name);
    return fixedTexts(read.record.definition, read.own === null ? names : [...names, read.own]);
  }, [read, entities]);
  const again = () => {
    setFailure('');
    setTurn((count) => count + 1);
  };
  const zoning: Zoning | undefined = zonings.find(({ id }) => id === level);
  return {
    ...{ read, zonings, zoning, level, setLevel, entities, withoutCode: listed?.withoutCode ?? 0 },
    ...{ codes, setCodes, chosen, fixed, isChecked, setChecked, failure, setFailure, again },
  };
}
export type Model = ReturnType<typeof useModel>;
