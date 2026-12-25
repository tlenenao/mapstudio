import type { DataRequest, Entity, Indicator, SplitBy, TimeUnit, Zoning } from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import type { DataBlock } from '../data/bindings.ts';
import { chartTexts as say } from '../texts/charts.ts';
import { type EditRequest, requestEdit, type SettingsProps, Whole } from './DataFields.tsx';
import { canSplit, refOf } from './data-blocks.ts';

// No identifier has a space.
const NONE = 'no choice';
type Props = { data: DataRequest; indicator: Indicator; edit: EditRequest };

const keyOf = (by: SplitBy) => (by.kind === 'time' ? `time ${by.unit}` : `dimension ${by.dimension}`);
/** The groups cut again: one series for each value. */
function SplitField({ data, indicator, edit }: Props) {
  const { groupBy, splitBy } = data;
  const limit = splitBy?.kind === 'dimension' ? splitBy.limit : 5;
  const ways: { by: SplitBy; label: string }[] = [
    ...indicator.dimensions.map(({ id, name }) => ({
      by: { kind: 'dimension' as const, dimension: id, limit },
      label: name,
    })),
    ...(Object.entries(say.splitUnits) as [TimeUnit, string][]).map(([unit, label]) => ({
      by: { kind: 'time' as const, unit },
      label,
    })),
  ].filter(({ by }) => canSplit(indicator, groupBy, by));
  if (ways.length === 0 && !splitBy) return null;
  const now = splitBy ? keyOf(splitBy) : NONE;
  const isGone = splitBy && !ways.some(({ by }) => keyOf(by) === now);
  return (
    <>
      <Select
        label={say.splitBy}
        value={now}
        options={[
          { value: NONE, label: say.noSplit },
          ...(isGone ? [{ value: now, label: say.goneSplit, isDisabled: true }] : []),
          ...ways.map(({ by, label }) => ({ value: keyOf(by), label })),
        ]}
        onChange={(key) =>
          edit((data) => {
            data.splitBy = ways.find(({ by }) => keyOf(by) === key)?.by ?? null;
            // The client refuses the two together.
            if (data.splitBy) data.spread = false;
          })
        }
      />
      {splitBy?.kind === 'dimension' && (
        <Whole
          label={say.splitLimit}
          min={2}
          max={12}
          value={splitBy.limit}
          onChange={(limit) =>
            edit((data) => {
              if (data.splitBy?.kind === 'dimension') data.splitBy.limit = limit;
            }, 'series')
          }
        />
      )}
    </>
  );
}

/** For a rate by inhabitant, for example. From the zoning of the groups, or else from the one of the entity. */
function NormaliseField({
  data,
  indicator,
  edit,
  zonings,
  entity,
}: Props & { zonings: readonly Zoning[]; entity: Entity | null }) {
  const { groupBy, normaliseBy } = data;
  const zoning =
    groupBy.kind === 'dimension'
      ? indicator.dimensions.find(({ id }) => id === groupBy.dimension)?.zoning
      : null;
  const level = zoning ?? entity?.level;
  const adds = indicator.measure.kind === 'count' || indicator.measure.kind === 'sum';
  const offered = (adds && zonings.find(({ id }) => id === level)?.denominators) || [];
  if (offered.length === 0 && normaliseBy === null) return null;
  const isGone = normaliseBy !== null && !offered.some(({ id }) => id === normaliseBy);
  return (
    <Select
      label={say.normaliseBy}
      value={normaliseBy ?? NONE}
      options={[
        { value: NONE, label: say.asIs },
        ...(isGone ? [{ value: normaliseBy, label: say.goneNormalise, isDisabled: true }] : []),
        ...offered.map(({ id, name }) => ({ value: id, label: name })),
      ]}
      onChange={(id) =>
        edit((data) => {
          data.normaliseBy = id === NONE ? null : id;
        })
      }
    />
  );
}

/** What few requests need, beside the fields of all of them. */
export function RequestFields({
  data: binding,
  indicators,
  versions,
  zonings,
  pageEntity,
  edit: editBlock,
}: SettingsProps & { data: DataBlock['data'] }): ReactNode {
  if (binding.from === 'table') return null;
  const data = binding.request;
  const version = versions.get(data.indicator);
  const indicator =
    indicators.find((one) => refOf(one) === data.indicator) ??
    (version?.status === 'ready' ? version.indicator : undefined);
  if (!indicator) return null;
  const edit = requestEdit(editBlock);
  const entity = data.entity === undefined ? pageEntity : data.entity;
  return (
    <>
      <SplitField {...{ data, indicator, edit }} />
      <NormaliseField {...{ data, indicator, edit, zonings, entity }} />
    </>
  );
}
