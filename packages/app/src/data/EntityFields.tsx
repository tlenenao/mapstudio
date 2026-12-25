import type { Entity, Zoning } from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { Select } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { OnDemand } from '../OnDemand.tsx';
import { texts } from '../texts.ts';

const say = texts.entities;
// The list and its filter weigh more than the fields around them, and many pages are about no entity.
const loadPicker = () => import('./EntityPicker.tsx');

type Value = Entity | null | undefined;
/** What a page or a block is about: everything, one entity, or for a block what the page is about. */
export function EntityFields({
  zonings,
  entities,
  value,
  onChange,
  inPage = false,
}: {
  // Those to offer.
  zonings: readonly Zoning[];
  entities: DataClient['entities'];
  // Undefined: as the page.
  value: Value;
  onChange: (value: Value) => void;
  /** Whether « as the page » can be chosen. */
  inPage?: boolean;
}): ReactNode {
  // One is wanted, and not chosen yet. Forgotten once the value changes, by an undo for example.
  const [wanted, setWanted] = useState<{ value: Value } | null>(null);
  const isOwn = !!value || (wanted !== null && wanted.value === value);
  const none = { value: 'none', label: say.none } as const;
  const own = { value: 'own', label: say.own, isDisabled: zonings.length === 0 && !value } as const;
  return (
    <>
      <Select<'page' | 'none' | 'own'>
        label={say.field}
        value={isOwn ? 'own' : value === undefined ? 'page' : 'none'}
        options={inPage ? [{ value: 'page', label: say.asPage }, none, own] : [none, own]}
        onChange={(choice) => {
          setWanted(choice === 'own' ? { value } : null);
          if (choice === 'none' && value !== null) onChange(null);
          if (choice === 'page' && value !== undefined) onChange(undefined);
        }}
      />
      {isOwn && (
        <OnDemand load={loadPicker} notLoaded={say.notLoaded}>
          {({ EntityPicker }) => (
            <EntityPicker
              {...{ zonings, entities }}
              value={value ?? null}
              onChange={(entity) => {
                // Without its zoning, the list that has the focus stays there.
                if (!entity) setWanted({ value: null });
                onChange(entity);
              }}
            />
          )}
        </OnDemand>
      )}
    </>
  );
}
