import type { Entity, Zoning } from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { ComboBox, Select } from '@mapstudio/ui';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { OnDemand } from '../OnDemand.tsx';
import { texts } from '../texts.ts';

const say = texts.entities;
// No identifier has a space.
const NO_ZONING = 'no zoning';
const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

type Rows = Awaited<ReturnType<DataClient['entities']>>;
function Entities({
  zoning,
  rows,
  code,
  onChange,
}: {
  zoning: Zoning;
  rows: Rows;
  code: string | null;
  onChange: (code: string) => void;
}) {
  const options = useMemo(
    () => rows.flatMap(({ code, name }) => (code ? { value: code, label: name } : [])),
    [rows],
  );
  const left = rows.length - options.length;
  const note = left > 0 && <p>{say.withoutCode(left)}</p>;
  if (options.length === 0) return note || <p>{say.empty}</p>;
  return (
    <>
      <ComboBox label={capital(zoning.singular)} value={code} {...{ options, onChange }} {...say.list} />
      {code !== null && !rows.some((row) => row.code === code) && <p>{say.goneEntity(code)}</p>}
      {note}
    </>
  );
}

/** In two steps: a zoning, then one of its entities. Loaded on demand: see `EntityFields`. */
export function EntityPicker({
  zonings,
  entities,
  value,
  onChange,
}: {
  // Those to offer.
  zonings: readonly Zoning[];
  // `session.data.entities`: the same function for the life of the component.
  entities: DataClient['entities'];
  value: Entity | null;
  onChange: (entity: Entity | null) => void;
}): ReactNode {
  // Chosen here, before its entity. Forgotten once the value changes, by an undo for example.
  const [chosen, setChosen] = useState({ level: value?.level ?? NO_ZONING, value });
  const level = chosen.value === value ? chosen.level : (value?.level ?? NO_ZONING);
  const zoning = zonings.find(({ id }) => id === level);
  const isGone = !zoning && level !== NO_ZONING;
  // Read once for the session, for whoever asks next: nothing to stop.
  const load = useCallback(
    async () => (zoning ? await entities(zoning, new AbortController().signal) : []),
    [entities, zoning],
  );
  return (
    <>
      <Select
        label={say.zoning}
        value={level}
        options={[
          { value: NO_ZONING, label: say.noZoning },
          ...(isGone ? [{ value: level, label: say.unknownZoning, isDisabled: true }] : []),
          ...zonings.map(({ id, singular }) => ({ value: id, label: capital(singular) })),
        ]}
        onChange={(next) => {
          setChosen({ level: next, value });
          if (next === NO_ZONING && value) onChange(null);
        }}
      />
      {isGone && <p>{say.goneZoning}</p>}
      {zoning && (
        <OnDemand key={zoning.id} load={load} notLoaded={say.unread}>
          {(rows) => (
            <Entities
              {...{ zoning, rows }}
              code={value?.level === zoning.id ? value.code : null}
              onChange={(code) => onChange({ level: zoning.id, code })}
            />
          )}
        </OnDemand>
      )}
    </>
  );
}
