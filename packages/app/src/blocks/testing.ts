import type { Definition, Indicator, Zoning } from '@mapstudio/core';
import { isValidElement, type ReactNode } from 'react';
import { type DataBlock, isData } from '../data/bindings.ts';
import type { VersionState } from '../data/useBlockData.ts';
import { blockOf } from '../editor/announce.ts';
import { DataFields } from './DataFields.tsx';

type Field = {
  label: string;
  options?: readonly { value: string; isDisabled?: boolean }[];
  onChange: (value: unknown) => void;
};
// Those without a state of their own: they can be called without a page.
const PARTS: readonly string[] = ['GroupFields', 'PeriodFields'];

/** Those of a panel. One that groups others, « Between » for example, goes by its own name. */
function fieldsIn(node: ReactNode): Field[] {
  if (Array.isArray(node)) return node.flatMap(fieldsIn);
  if (!isValidElement(node)) return [];
  const { type } = node;
  const props = node.props as Partial<Field> & { children?: ReactNode };
  const name = typeof type === 'function' ? type.name : '';
  if (PARTS.includes(name)) return fieldsIn((type as (props: object) => ReactNode)(props));
  const own = props.onChange ? [{ label: name, ...props } as Field] : [];
  return [...own, ...fieldsIn(props.children)];
}

export type Panels = {
  indicators: readonly Indicator[];
  versions: ReadonlyMap<string, VersionState>;
  zonings: readonly Zoning[];
};
const fieldsOf = (block: DataBlock, panels: Panels, edit: (recipe: (block: DataBlock) => void) => void) =>
  fieldsIn(
    DataFields({
      ...{ data: block.data, grouped: block.type !== 'kpi', timeZone: 'UTC', pageEntity: null, edit },
      ...panels,
      entities: () => {
        throw new Error('not read');
      },
    }),
  );
const dataIn = (definition: Definition, id: string): DataBlock => {
  const block = blockOf(definition, id);
  if (!isData(block)) throw new Error(`no data in ${id}`);
  return block;
};
/** Whether a list of the panel offers this value. False too when the panel does not show the list. */
export function panelOffers(
  definition: Definition,
  id: string,
  label: string,
  value: string,
  panels: Panels,
) {
  const field = fieldsOf(dataIn(definition, id), panels, () => {}).find((one) => one.label === label);
  return field?.options?.some((one) => one.value === value && !one.isDisabled) ?? false;
}
/** Chooses in the real panel of a block, as a person does. */
export function chooseInPanel(draft: Definition, id: string, label: string, value: unknown, panels: Panels) {
  const block = dataIn(draft, id);
  const field = fieldsOf(block, panels, (recipe) => recipe(block)).find((one) => one.label === label);
  if (!field) throw new Error(`no field ${label}`);
  field.onChange(value);
}
